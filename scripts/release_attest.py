"""Build and verify Heritage release attestation subjects."""
import base64
from hashlib import sha256
import json
import os
from pathlib import Path
import subprocess
import sys

import image_lock
import release_oci

REPO = "qbattersby/heritage"
SIGNER_WORKFLOW = "qbattersby/heritage/.github/workflows/release-images.yml"
PROVENANCE_PREDICATE = "https://slsa.dev/provenance/v1"
SBOM_PREDICATE = "https://spdx.dev/Document/v2.3"


def subjects(lock):
    tag = lock["tag"]

    def item(identifier, path="", name="", digest="", sbom=""):
        return {"id": identifier, "path": path, "name": name, "digest": digest, "sbom": sbom}

    entries = [
        item("archive", path=f"out/heritage-{tag}.tar.gz"),
        item("image-lock", path=f"out/heritage-{tag}-images.json"),
    ]
    for part in image_lock.COMPONENTS:
        image = lock["images"][part]
        repository = image["repository"]
        entries.append(item(f"{part}-index", name=repository, digest=image["index"]))
        for platform in image_lock.PLATFORMS:
            arch = platform.split("/", 1)[1]
            entries.append(item(f"{part}-{arch}", name=repository,
                                digest=image["platforms"][platform]["manifest"]))
        for platform in image_lock.PLATFORMS:
            arch = platform.split("/", 1)[1]
            entries.append(item(f"{part}-{arch}-sbom", name=repository,
                                digest=image["platforms"][platform]["manifest"],
                                sbom=f"out/{arch}/{part}.spdx.json"))
    return entries


def spdx(path):
    try:
        document = json.loads(Path(path).read_bytes())
    except (OSError, ValueError):
        raise SystemExit(f"Invalid SPDX SBOM: {path}") from None
    if not (type(document) is dict and document.get("spdxVersion") == "SPDX-2.3"
            and type(document.get("packages")) is list and document["packages"]):
        raise SystemExit(f"Invalid SPDX SBOM: {path}")
    return document


def _sbom(lock, part, platform, path):
    """Return a locked image's SPDX SBOM, rejecting a missing or mismatched image package."""
    document = spdx(path)
    label = f"SPDX SBOM {path} for {part} {platform}"
    packages = document["packages"]
    if (document.get("SPDXID") != "SPDXRef-DOCUMENT"
            or any(type(package) is not dict or type(package.get("SPDXID")) is not str
                   or not package["SPDXID"] for package in packages)):
        raise SystemExit(f"Invalid image SBOM: {path}")
    containers = [package for package in packages
                  if package.get("primaryPackagePurpose") == "CONTAINER"]
    if len(containers) != 1:
        raise SystemExit(f"{label} does not have exactly one container package.")
    container = containers[0]
    container_id = container["SPDXID"]
    if sum(1 for package in packages if package["SPDXID"] == container_id) != 1:
        raise SystemExit(f"{label} has an ambiguous container package ID.")
    relationships = document.get("relationships")
    if type(relationships) is not list:
        raise SystemExit(f"{label} has no relationships.")
    describes = []
    for relationship in relationships:
        if (type(relationship) is not dict
                or any(type(relationship.get(field)) is not str or not relationship[field]
                       for field in ("spdxElementId", "relationshipType", "relatedSpdxElement"))):
            raise SystemExit(f"{label} has an invalid relationship.")
        if (relationship["spdxElementId"] == "SPDXRef-DOCUMENT"
                and relationship["relationshipType"] == "DESCRIBES"):
            describes.append(relationship["relatedSpdxElement"])
    if describes != [container_id]:
        raise SystemExit(f"{label} does not describe exactly its container package.")
    annotations = container.get("annotations")
    if type(annotations) is not list:
        raise SystemExit(f"{label} has no container annotations.")
    comments = []
    for annotation in annotations:
        if type(annotation) is not dict or type(annotation.get("comment")) is not str:
            raise SystemExit(f"{label} has an invalid container annotation.")
        comments.append(annotation["comment"])
    digests = lock["images"][part]["platforms"][platform]
    image_ids = [comment for comment in comments if comment.startswith("ImageID:")]
    components = [comment for comment in comments
                  if comment.startswith("Labels:org.heritage.component:")]
    sources = [comment for comment in comments
               if comment.startswith("Labels:org.heritage.source:")]
    if (len(image_ids) != 1
            or image_ids[0] not in (f"ImageID: {digests['config']}",
                                    f"ImageID: {digests['manifest']}")):
        raise SystemExit(f"{label} does not match the locked image ID.")
    if components != [f"Labels:org.heritage.component: {part}"]:
        raise SystemExit(f"{label} does not match the locked component.")
    if sources != [f"Labels:org.heritage.source: {lock['archive']['sha256']}"]:
        raise SystemExit(f"{label} does not match the locked source.")
    return document


def matrix():
    lock = release_oci.load_lock()
    entries = subjects(lock)
    for part in image_lock.COMPONENTS:
        for platform in image_lock.PLATFORMS:
            arch = platform.split("/", 1)[1]
            _sbom(lock, part, platform, f"out/{arch}/{part}.spdx.json")
    destination = os.environ.get("GITHUB_OUTPUT")
    if not destination:
        raise SystemExit("GITHUB_OUTPUT is not set.")
    with open(destination, "a", encoding="utf-8") as output:
        output.write("matrix=" + json.dumps({"include": entries}, separators=(",", ":")) + "\n")


def _statement(data):
    try:
        bundle = json.loads(data)
        envelope = bundle["dsseEnvelope"] if type(bundle) is dict else None
        if type(envelope) is not dict or type(envelope.get("payload")) is not str:
            raise ValueError
        statement = json.loads(base64.b64decode(envelope["payload"], validate=True))
        if type(statement) is not dict:
            raise ValueError
        return statement
    except Exception:
        raise SystemExit("Invalid attestation bundle.") from None


def verify(identifier, bundle_path):
    verify_subject(release_oci.load_lock(), identifier, bundle_path)


def verify_subject(lock, identifier, bundle_path):
    entry = next((item for item in subjects(lock) if item["id"] == identifier), None)
    if entry is None:
        raise SystemExit(f"Unknown subject: {identifier}")
    document = None
    if entry["sbom"]:
        matches = [(part, platform) for part in image_lock.COMPONENTS
                   for platform in image_lock.PLATFORMS
                   if lock["images"][part]["repository"] == entry["name"]
                   and lock["images"][part]["platforms"][platform]["manifest"] == entry["digest"]
                   and f"out/{platform.split('/', 1)[1]}/{part}.spdx.json" == entry["sbom"]]
        if len(matches) != 1:
            raise SystemExit(f"Ambiguous SBOM subject: {identifier}")
        document = _sbom(lock, matches[0][0], matches[0][1], entry["sbom"])
    predicate = SBOM_PREDICATE if entry["sbom"] else PROVENANCE_PREDICATE
    target = f"oci://{entry['name']}@{entry['digest']}" if entry["name"] else entry["path"]
    command = ["gh", "attestation", "verify", target,
               "--repo", REPO, "--signer-workflow", SIGNER_WORKFLOW,
               "--source-ref", f"refs/tags/{lock['tag']}", "--source-digest", lock["commit"],
               "--predicate-type", predicate, "--bundle", str(bundle_path)]
    data = Path(bundle_path).read_bytes()
    try:
        subprocess.run(command, check=True, capture_output=True)
    except subprocess.CalledProcessError:
        raise SystemExit(f"gh verification failed for {identifier}.") from None
    if Path(bundle_path).read_bytes() != data:
        raise SystemExit(f"Attestation bundle changed during verification for {identifier}.")
    statement = _statement(data)
    subject_list = statement.get("subject")
    if (statement.get("predicateType") != predicate
            or type(subject_list) is not list or len(subject_list) != 1):
        raise SystemExit(f"Attestation for {identifier} does not match exactly.")
    subject = subject_list[0] if type(subject_list[0]) is dict else {}
    digest, name = subject.get("digest"), subject.get("name")
    expected = entry["digest"].split(":", 1)[1] if entry["name"] else \
        sha256(Path(entry["path"]).read_bytes()).hexdigest()
    if entry["name"]:
        name_ok = name == entry["name"]
    else:
        name_ok = name in (entry["path"], Path(entry["path"]).name)
    if (type(digest) is not dict or digest.get("sha256") != expected or not name_ok):
        raise SystemExit(f"Signed subject for {identifier} does not match.")
    if entry["sbom"] and statement.get("predicate") != document:
        raise SystemExit(f"Signed SBOM predicate for {identifier} does not match.")
    destination = Path("out/bundles") / f"{entry['id']}.jsonl"
    destination.parent.mkdir(parents=True, exist_ok=True)
    destination.write_bytes(data)


def main(argv=None):
    arguments = list(sys.argv[1:] if argv is None else argv)
    if arguments == ["matrix"]:
        matrix()
    elif len(arguments) == 3 and arguments[0] == "verify":
        verify(arguments[1], arguments[2])
    else:
        raise SystemExit("Usage: release_attest.py matrix | verify ID BUNDLE_PATH")


if __name__ == "__main__":
    main()
