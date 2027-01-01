"""Read only the original v0.7.1 run's evidence and signed subjects."""
from hashlib import sha256
from io import BytesIO
import json
from pathlib import Path
import stat
import subprocess
import tempfile
import zipfile

import image_lock
import release_attest as a
import release_publish as p

RUN = 53185562317
ROOT = f"repos/{p.REPOSITORY}"
URL = f"{ROOT}/actions/runs/{RUN}"
EVIDENCE = 18419579593
EVIDENCE_SHA = "513cfff386dfe5bafcbf0ab675356e07b87a30168e6607f4afb55a9d3ecdf7c3"
JOBS = {"Guard release and build source", "Assemble OCI layout and lock",
        "Stage images in GHCR"} | {
    pattern.format(arch) for arch in ("amd64", "arm64")
    for pattern in ("Build {} images", "Smoke test staged {} images", "Anonymous pull gate {}")
}


def check_run():
    run = p._gh_json(URL)
    required = dict(id=RUN, run_attempt=3, event="workflow_dispatch",
                    path=".github/workflows/release-images.yml", head_branch="v0.7.1",
                    head_sha="710d408c2d2ef729f3ddefc6847567e480362957",
                    status="completed", conclusion="failure")
    p._need(all(run.get(k) == v for k, v in required.items()), "Unexpected original run.")
    jobs = p._gh_json(URL + "/jobs?per_page=100")["jobs"]
    for name in JOBS:
        matches = [job for job in jobs if job["name"] == name]
        p._need(len(matches) == 1 and matches[0]["status"] == "completed"
                and matches[0]["conclusion"] == "success", f"Missing successful gate: {name}")


def download(identifier, digest, names, destination):
    p._need(type(identifier) is int and identifier > 0, "Invalid artifact ID.")
    result = subprocess.run(["gh", "api", f"{ROOT}/actions/artifacts/{identifier}/zip"],
                            capture_output=True, check=True)
    p._need("sha256:" + sha256(result.stdout).hexdigest() == digest,
            f"Artifact {identifier} digest mismatch.")
    with zipfile.ZipFile(BytesIO(result.stdout)) as archive:
        members = archive.infolist()
        # Only literal, locally constructed names are allowed, exactly once.
        p._need(len(members) == len(names) and {m.orig_filename for m in members} == names
                and all(m.filename == m.orig_filename and not m.is_dir()
                        and stat.S_IFMT(m.external_attr >> 16) in (0, stat.S_IFREG)
                        for m in members), f"Unexpected artifact {identifier} contents.")
        for member in members:
            target = destination / member.filename
            target.parent.mkdir(parents=True, exist_ok=True)
            with target.open("xb") as output:
                output.write(archive.read(member))


def signed_sbom(digest):
    records = p._gh_json(f"{ROOT}/attestations/{digest}")["attestations"]
    matches = []
    for record in records:
        data = (json.dumps(record["bundle"], separators=(",", ":")) + "\n").encode()
        if a._statement(data)["predicateType"] == a.SBOM_PREDICATE:
            matches.append(data)
    p._need(len(matches) == 1, "Expected one signed SPDX 2.3 bundle per image.")
    return matches[0]


def collect(lock_loader):
    check_run()
    out = Path("out")
    out.mkdir()
    names = {"heritage-v0.7.1.tar.gz", "heritage-v0.7.1-images.json", "SHA256SUMS"}
    names.update(f"{arch}/{part}.spdx.json" for arch in ("amd64", "arm64")
                 for part in image_lock.COMPONENTS)
    download(EVIDENCE, "sha256:" + EVIDENCE_SHA, names, out)
    lock = lock_loader()
    entries = a.subjects(lock)
    artifacts = p._gh_json(URL + "/artifacts?per_page=100")["artifacts"]
    bundles = [item for item in artifacts if item["name"].startswith("bundle-")]
    by_name = {item["name"]: item for item in bundles}
    p._need(len(bundles) == 17 and set(by_name) == {
        "bundle-" + entry["id"] for entry in entries if not entry["sbom"]
    }, "Unexpected original provenance artifacts.")
    with tempfile.TemporaryDirectory() as temporary:
        for entry in entries:
            identifier = entry["id"]
            path = Path(temporary) / (identifier + ".jsonl")
            if entry["sbom"]:
                path.write_bytes(signed_sbom(entry["digest"]))
            else:
                artifact = by_name["bundle-" + identifier]
                p._need(artifact["expired"] is False, "Expired provenance artifact.")
                download(artifact["id"], artifact["digest"], {path.name}, path.parent)
            a.verify_subject(lock, identifier, path)
