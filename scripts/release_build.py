"""Build the reviewed source release and native-architecture OCI images."""
from hashlib import sha256
from io import BytesIO
import difflib
import hmac
import json
import os
from pathlib import Path
import platform
import re
import subprocess
import sys
import tarfile
import tempfile

import images
import pulled_images
import release
import release_oci
import release_scan

ROOT = Path(__file__).resolve().parent.parent
SOURCE_URL = "https://github.com/qbattersby/heritage"
LICENSE = "AGPL-3.0-only"
BUILDER = "moby/buildkit@sha256:806a47f64ca083ba5729962932a9a5221cce2caf09948e20e671161835091f0c"
TAG = re.compile(r"v(?:0|[1-9][0-9]*)\.(?:0|[1-9][0-9]*)\.(?:0|[1-9][0-9]*)")
COMMIT = re.compile(r"[0-9a-f]{40}")
DIGEST = re.compile(r"sha256:[0-9a-f]{64}")
PINNED = re.compile(r"[A-Za-z0-9][A-Za-z0-9._/-]*(?::[A-Za-z0-9._-]+)?@sha256:[0-9a-f]{64}")
SUMS = re.compile(r"([0-9a-f]{64})  ([A-Za-z0-9._+-]+)")
INDEX_TYPES = frozenset(("application/vnd.oci.image.index.v1+json",
                         "application/vnd.docker.distribution.manifest.list.v2+json"))
PLATFORMS = frozenset(("linux/amd64", "linux/arm64"))
MACHINES = {"amd64": "amd64", "x86_64": "amd64", "x64": "amd64",
            "arm64": "arm64", "aarch64": "arm64"}


def need(condition, message):
    if not condition:
        raise SystemExit(message)


def _env():
    tag, commit = os.environ.get("GITHUB_REF_NAME"), os.environ.get("GITHUB_SHA")
    need(type(tag) is str and TAG.fullmatch(tag) is not None, "Invalid GITHUB_REF_NAME tag.")
    need(type(commit) is str and COMMIT.fullmatch(commit) is not None, "Invalid GITHUB_SHA.")
    return tag, commit


def _regular(path, label):
    need(not path.is_symlink() and path.is_file() and path.stat().st_nlink == 1,
         f"{label} must be an ordinary single-link file: {path}")
    return path.read_bytes()


def _directory(path, label):
    need(not path.is_symlink(), f"Refusing linked {label}: {path}")
    path.mkdir(parents=True, exist_ok=True)
    need(path.is_dir(), f"{label} is not a directory: {path}")
    return path


def _write(path, data):
    need(not path.is_symlink() and (not path.exists()
         or (path.is_file() and path.stat().st_nlink == 1)), f"Refusing unsafe output: {path}")
    path.write_bytes(data)
    path.chmod(0o644)


def _verify_archive(archive, files):
    expected = {"heritage/" + name: data for name, data in files.items()}
    try:
        with tarfile.open(fileobj=BytesIO(archive), mode="r:gz") as tar:
            members = tar.getmembers()
            names = [member.name for member in members]
            need(all(member.isfile() for member in members), "Archive has a non-file entry.")
            need(len(names) == len(set(names)) and set(names) == set(expected),
                 "Source archive does not match release.snapshot.")
            need(all(tar.extractfile(member).read() == expected[member.name]
                     for member in members), "Source archive bytes differ from snapshot.")
    except (tarfile.TarError, OSError, EOFError, UnicodeError) as error:
        raise SystemExit(f"Invalid source archive: {error}") from None


def _verify_sums(name, sums, archive):
    entries = {}
    for line in sums.decode("utf-8").splitlines():
        match = SUMS.fullmatch(line)
        need(match is not None, f"Invalid SHA256SUMS line: {line!r}")
        digest, filename = match.groups()
        need(filename not in entries, f"Duplicate SHA256SUMS entry: {filename}")
        entries[filename] = digest
    need(set(entries) == {name}, f"SHA256SUMS must list only {name}.")
    need(hmac.compare_digest(entries[name], sha256(archive).hexdigest()),
         f"SHA256SUMS does not match {name}.")


def _git(*args):
    result = subprocess.run(["git", *args], cwd=ROOT, capture_output=True)
    need(result.returncode == 0, f"git {' '.join(args)} failed.")
    return result.stdout


def _verify_checkout(files):
    need(not _git("status", "--porcelain", "--untracked-files=no").strip(),
         "Tracked files have uncommitted changes.")
    tracked = sorted((part.decode("utf-8")
                      for part in _git("ls-files", "-z").split(b"\0") if part),
                     key=lambda name: name.encode("utf-8"))
    manifest = sorted(files, key=lambda name: name.encode("utf-8"))
    if tracked != manifest:
        diff = difflib.unified_diff(manifest, tracked, fromfile="release-files.txt",
                                    tofile="git ls-files", lineterm="")
        raise SystemExit("Tracked files do not match release-files.txt:\n" + "\n".join(diff))


def source_release():
    tag, _commit = _env()
    files = release.snapshot()
    _verify_checkout(files)
    result = subprocess.run([sys.executable, "-IB", str(ROOT / "scripts" / "release.py")],
                            cwd=ROOT)
    need(result.returncode == 0, "scripts/release.py failed.")
    build_dir = ROOT / ".build"
    need(not build_dir.is_symlink() and build_dir.is_dir(), "Missing regular .build directory.")
    archive = _regular(build_dir / release.ARCHIVE, "Generated source archive")
    _verify_archive(archive, files)
    out_dir = _directory(ROOT / "out", "release output directory")
    name = f"heritage-{tag}.tar.gz"
    target = out_dir / name
    need(not target.is_symlink() and (not target.exists()
         or (target.is_file() and target.stat().st_nlink == 1)), f"Unsafe output: {target}")
    os.replace(build_dir / release.ARCHIVE, target)
    digest = sha256(archive).hexdigest()
    _write(out_dir / "SHA256SUMS", f"{digest}  {name}\n".encode("ascii"))
    print(f"Source {name} SHA-256 {digest}")


def _native(arch):
    need(MACHINES.get(platform.machine().lower()) == arch, f"Build must run natively on {arch}.")
    need(pulled_images._daemon_platform() == f"linux/{arch}", f"Docker must be linux/{arch}.")


def _pinned_images(files):
    module = getattr(images, "__file__", None)
    if isinstance(module, str) and Path(module).is_file():
        need(BUILDER in Path(module).read_text(encoding="utf-8"),
             "The pinned BuildKit builder image changed.")
    refs = {BUILDER}
    for recipe in sorted({recipe for recipe, _stage in images.COMPONENTS.values()}):
        key = next((candidate for candidate in ("application/" + recipe, "deploy/" + recipe)
                    if candidate in files), None)
        need(key is not None, f"Missing Dockerfile {recipe} for preflight.")
        local, froms = set(), []
        for raw in files[key].decode("utf-8").splitlines():
            match = re.match(r"(?i)^FROM\s+(.+)$", raw.strip())
            if match:
                tokens = [token for token in match.group(1).split() if not token.startswith("--")]
                need(bool(tokens), f"Invalid FROM line in {key}.")
                if len(tokens) >= 3 and tokens[1].upper() == "AS":
                    local.add(tokens[2].lower())
                froms.append(tokens[0])
        refs.update(ref for ref in froms if ref.lower() not in local)
    need(all(PINNED.fullmatch(ref) for ref in refs),
         "Unpinned base image in release recipes.")
    return sorted(refs)


def _preflight_indexes(refs):
    for ref in refs:
        result = images.run(["docker", "buildx", "imagetools", "inspect", "--raw", ref],
                            capture_output=True)
        need(result.returncode == 0, f"Could not inspect pinned image {ref}.")
        data = result.stdout.encode("utf-8") if isinstance(result.stdout, str) else result.stdout
        digest = ref.rsplit("@", 1)[1][7:]
        raw = next((value for value in (data, data.rstrip(b"\r\n"))
                    if sha256(value).hexdigest() == digest), None)
        need(raw is not None, f"Pinned image bytes do not match digest: {ref}")
        document = json.loads(raw.decode("utf-8"))
        need(isinstance(document, dict) and (document.get("mediaType") is None
             or document.get("mediaType") in INDEX_TYPES), f"Not a multi-platform index: {ref}")
        available = {f"{target['os']}/{target['architecture']}"
                     for entry in document.get("manifests") or ()
                     if isinstance(entry, dict)
                     and isinstance((target := entry.get("platform")), dict)
                     and isinstance(target.get("os"), str)
                     and isinstance(target.get("architecture"), str)}
        need(PLATFORMS <= available, f"Pinned image {ref} is missing platforms.")


def verify_local(info, manifest, config):
    """Accept classic config Ids or containerd manifest Ids with an exact single descriptor."""
    need(type(info) is dict, "Could not inspect the local image.")
    need(type(manifest) is str and DIGEST.fullmatch(manifest) is not None, "Invalid manifest digest.")
    need(type(config) is str and DIGEST.fullmatch(config) is not None, "Invalid config digest.")
    observed = info.get("Id")
    need(type(observed) is str and DIGEST.fullmatch(observed) is not None, "Invalid image ID.")
    for key in ("ConfigID", "ConfigId"):
        if key in info:
            need(type(info[key]) is str and info[key] == config, f"Unexpected image {key}.")
    descriptor = pulled_images._check_descriptor("local", info, manifest)
    if observed == manifest:
        need(descriptor == manifest,
             "The image manifest ID needs a matching single-image descriptor.")
        return observed
    need(observed == config, "Could not verify the image config or manifest digest.")
    return observed


def _blob(layout, digest):
    need(type(digest) is str and DIGEST.fullmatch(digest) is not None, "Invalid image blob digest.")
    return (layout / "blobs" / "sha256" / digest[7:]).read_bytes()


def _load_child(layout, descriptor, part, arch, source, commit, tag):
    need(isinstance(descriptor, dict), "release_oci.child did not return a descriptor.")
    manifest_digest = descriptor.get("digest")
    need(type(manifest_digest) is str and DIGEST.fullmatch(manifest_digest) is not None,
         "Invalid runnable descriptor digest.")
    manifest_data = _blob(layout, manifest_digest)
    manifest = json.loads(manifest_data.decode("utf-8"))
    config_digest = manifest["config"]["digest"]
    blobs = {manifest_digest: manifest_data, config_digest: _blob(layout, config_digest)}
    for layer in manifest["layers"]:
        blobs[layer["digest"]] = _blob(layout, layer["digest"])
    ref = images.tag(part, source)
    annotations = dict(descriptor.get("annotations") or {})
    annotations["org.opencontainers.image.ref.name"] = ref
    annotations["io.containerd.image.name"] = "docker.io/" + ref
    single = {"mediaType": descriptor["mediaType"], "digest": manifest_digest,
              "size": len(manifest_data), "annotations": annotations}
    if "platform" in descriptor:
        single["platform"] = descriptor["platform"]
    index = json.dumps({"schemaVersion": 2,
                        "mediaType": "application/vnd.oci.image.index.v1+json",
                        "manifests": [single]},
                       separators=(",", ":"), sort_keys=True).encode("utf-8")
    docker_manifest = json.dumps([{
        "Config": f"blobs/sha256/{config_digest[7:]}",
        "RepoTags": [ref],
        "Layers": [f"blobs/sha256/{layer['digest'][7:]}"
                   for layer in manifest["layers"]],
    }], separators=(",", ":"), sort_keys=True).encode("utf-8")
    entries = [("oci-layout", b'{"imageLayoutVersion":"1.0.0"}'), ("index.json", index),
               ("manifest.json", docker_manifest)]
    entries.extend((f"blobs/sha256/{digest[7:]}", data) for digest, data in sorted(blobs.items()))
    with tempfile.TemporaryDirectory(prefix="heritage-oci-") as directory:
        tar_path = Path(directory) / "image.tar"
        with tarfile.open(tar_path, "w") as tar:
            for name in ("blobs", "blobs/sha256"):
                info = tarfile.TarInfo(name)
                info.type, info.mode = tarfile.DIRTYPE, 0o755
                tar.addfile(info)
            for name, data in entries:
                info = tarfile.TarInfo(name)
                info.size, info.mode, info.mtime = len(data), 0o644, 0
                tar.addfile(info, BytesIO(data))
        pulled_images._docker("load", "--input", str(tar_path))
        info = pulled_images._inspect(ref)
        if info is None:
            info = pulled_images._inspect(config_digest)
            need(isinstance(info, dict) and info.get("Id") == config_digest
                 and "Descriptor" not in info, f"{part} image is not a classic local image.")
            pulled_images._docker("tag", config_digest, ref)
    verify_local(info, manifest_digest, config_digest)
    need(info.get("Os") == "linux" and info.get("Architecture") == arch,
         f"{part} image has an unexpected platform.")
    config = info.get("Config")
    labels = config.get("Labels") if isinstance(config, dict) else {}
    expected = {"org.heritage.source": source, "org.heritage.component": part,
                "org.opencontainers.image.source": SOURCE_URL,
                "org.opencontainers.image.revision": commit,
                "org.opencontainers.image.version": tag[1:],
                "org.opencontainers.image.licenses": LICENSE}
    need(all(labels.get(key) == value for key, value in expected.items()),
         f"{part} image has missing or unexpected labels.")
    return manifest_digest, config_digest


def build_release(arch):
    need(arch in ("amd64", "arm64"), "ARCH must be amd64 or arm64.")
    tag, commit = _env()
    files = release.snapshot()
    out_dir = ROOT / "out"
    need(not out_dir.is_symlink() and out_dir.is_dir(), "Missing release output directory.")
    name = f"heritage-{tag}.tar.gz"
    archive = _regular(out_dir / name, "Source archive")
    sums = _regular(out_dir / "SHA256SUMS", "SHA256SUMS")
    _verify_archive(archive, files)
    _verify_sums(name, sums, archive)
    release_scan.scan_source(files)
    source = sha256(archive).hexdigest()
    _native(arch)
    _preflight_indexes(_pinned_images(files))
    arch_dir = _directory(out_dir / arch, f"{arch} output directory")
    oci = {"source": SOURCE_URL, "revision": commit, "version": tag[1:]}
    with tempfile.TemporaryDirectory(prefix="heritage-release-") as directory:
        work = Path(directory) / "context"
        release.workspace(work, files, archive)
        with images.installation_builder(["docker", "buildx", "build", "--load"]) as command:
            base = [arg for arg in command if arg != "--load"]
            for part in images.COMPONENTS:
                layout = arch_dir / part
                output = f"type=oci,tar=false,oci-mediatypes=true,dest=out/{arch}/{part}"
                args = [*base, "--output", output, "--provenance", "mode=min",
                        "--label", f"org.opencontainers.image.licenses={LICENSE}"]
                print(f"Building Heritage {part} for linux/{arch}…", flush=True)
                images.build_component(args, work, part, source, oci=oci)
                need(not layout.is_symlink() and layout.is_dir(),
                     f"{part} OCI layout was not created.")
                descriptor = release_oci.child(layout, part, arch, source, tag, commit)
                manifest_digest, config_digest = _load_child(
                    layout, descriptor, part, arch, source, commit, tag)
                release_scan.scan(part, arch, images.tag(part, source), work,
                                  manifest_digest, config_digest)


def main(argv=None):
    args = sys.argv[1:] if argv is None else list(argv)
    try:
        if args == ["source"]:
            source_release()
        elif len(args) == 2 and args[0] == "build" and args[1] in ("amd64", "arm64"):
            build_release(args[1])
        else:
            raise SystemExit("Usage: python3 scripts/release_build.py source | build ARCH")
    except (OSError, ValueError, json.JSONDecodeError) as error:
        raise SystemExit(str(error)) from None


if __name__ == "__main__":
    main()
