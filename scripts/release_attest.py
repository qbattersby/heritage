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
SBOM_PREDICATE = "https://spdx.dev/Document"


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
    document = json.loads(Path(path).read_bytes())
    if not (type(document) is dict and type(document.get("spdxVersion")) is str
            and document["spdxVersion"].startswith("SPDX-")
            and type(document.get("packages")) is list and document["packages"]):
        raise SystemExit(f"Invalid SPDX SBOM: {path}")
    return document


def matrix():
    entries = subjects(release_oci.load_lock())
    for path in sorted({item["sbom"] for item in entries if item["sbom"]}):
        spdx(path)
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
    lock = release_oci.load_lock()
    entry = next((item for item in subjects(lock) if item["id"] == identifier), None)
    if entry is None:
        raise SystemExit(f"Unknown subject: {identifier}")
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
    if entry["sbom"] and statement.get("predicate") != spdx(entry["sbom"]):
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
