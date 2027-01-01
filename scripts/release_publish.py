"""Verify and publish Heritage image releases, assets and registry tags."""
from hashlib import sha256
import json
import os
from pathlib import Path
import re
import stat
import subprocess
import sys
import tempfile
from urllib.parse import quote

sys.path.insert(0, str(Path(__file__).resolve().parent))
import image_lock
import pulled_images
import release_attest
import release_oci

REPOSITORY = "qbattersby/heritage"
ARCHITECTURES = {"amd64": "linux/amd64", "arm64": "linux/arm64"}
_STABLE = re.compile(r"v(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)")
_BARE = re.compile(r"(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)")
_COMMIT = re.compile(r"[0-9a-f]{40}")
_DIGEST = re.compile(r"sha256:[0-9a-f]{64}")
_UNKNOWN = re.compile(r"(?<![A-Za-z0-9_])MANIFEST_UNKNOWN(?![A-Za-z0-9_])")
_SUMS = re.compile(r"([0-9a-f]{64})  ([A-Za-z0-9._+-]+)")


def _need(condition, message):
    if not condition:
        raise SystemExit(message)


def _run(args, *, env=None):
    if env is None and args and args[0] != "gh":
        env = {key: value for key, value in os.environ.items()
               if key not in ("GH_TOKEN", "GITHUB_TOKEN")}
    try:
        return subprocess.run(args, cwd=str(Path.cwd()), env=env,
                              capture_output=True, text=True)
    except (OSError, ValueError):
        raise SystemExit(f"Could not run {args[0]}.") from None


def _ordinary(path, label, directory=False):
    path = Path(path)
    try:
        info = path.lstat()
    except OSError:
        raise SystemExit(f"The {label} is missing.") from None
    good = stat.S_ISDIR(info.st_mode) if directory else (
        stat.S_ISREG(info.st_mode) and info.st_nlink == 1)
    _need(good and not path.is_symlink(), f"The {label} must be an ordinary path.")
    return path


def _file(path, label):
    return _ordinary(path, label)


def _dir(path, label):
    return _ordinary(path, label, directory=True)


def _digest(path):
    digest = sha256()
    with Path(path).open("rb") as stream:
        for chunk in iter(lambda: stream.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def _context(*, require_release=True):
    if require_release:
        _need(os.environ.get("RELEASE") == "true", "Set RELEASE=true to run this release command.")
    _need(os.environ.get("GITHUB_REPOSITORY") == REPOSITORY,
         "Run this command in the qbattersby/heritage workflow.")
    tag = os.environ.get("GITHUB_REF_NAME", "")
    _need(_STABLE.fullmatch(tag) is not None,
         "The release tag must be a stable vMAJOR.MINOR.PATCH tag.")
    commit = os.environ.get("GITHUB_SHA", "")
    _need(_COMMIT.fullmatch(commit) is not None, "GITHUB_SHA must name a full commit.")
    _need(os.environ.get("GITHUB_EVENT_NAME") == "workflow_dispatch"
          and os.environ.get("GITHUB_REF_TYPE") == "tag"
          and os.environ.get("GITHUB_REF") == "refs/tags/" + tag
          and os.environ.get("GITHUB_REF_PROTECTED") == "true",
          "Run from a protected tag workflow_dispatch context.")
    return tag, commit


def _git(*args):
    return _run(["git", *args])


def guard():
    tag, commit = _context(require_release=False)
    shallow = _git("rev-parse", "--is-shallow-repository")
    _need(shallow.returncode == 0 and shallow.stdout.strip() == "false",
          "The release checkout must have full Git history.")
    head = _git("rev-parse", "--verify", "HEAD")
    _need(head.returncode == 0 and head.stdout.strip() == commit,
          "The checked-out HEAD must equal GITHUB_SHA.")
    peeled = _git("rev-parse", "--verify", f"refs/tags/{tag}^{{commit}}")
    _need(peeled.returncode == 0 and peeled.stdout.strip() == commit,
          "The release tag must peel to the exact checked-out commit.")
    _need(_git("merge-base", "--is-ancestor", commit, "origin/main").returncode == 0,
          "The release commit must be on origin/main.")
    print("Release guard passed.")


def _load_lock():
    try:
        lock = release_oci.load_lock()
    except (release_oci.ReleaseError, image_lock.LockError) as error:
        raise SystemExit(str(error)) from None
    except OSError:
        raise SystemExit("Could not load the validated image lock.") from None
    _need(type(lock) is dict, "The validated image lock must be an object.")
    return lock


def _manifest_unknown(process):
    text = (process.stderr or "") + "\n" + (process.stdout or "")
    return _UNKNOWN.search(text) is not None


def _remote_version(repo, version, *, env=None):
    process = _run(["crane", "digest", f"{repo}:{version}"], env=env)
    if process.returncode == 0:
        value = process.stdout.strip()
        _need(_DIGEST.fullmatch(value) is not None, "The remote image digest is invalid.")
        return value
    if _manifest_unknown(process):
        return None
    raise SystemExit("Could not check the remote version tag.")


def _remote_index(repo, index, *, env=None):
    process = _run(["crane", "digest", f"{repo}@{index}"], env=env)
    value = process.stdout.strip() if process.returncode == 0 else ""
    _need(process.returncode == 0 and _DIGEST.fullmatch(value) is not None and value == index,
          "The remote image index digest does not match the lock.")
    return value


def _crane(*args):
    process = _run(["crane", *args])
    _need(process.returncode == 0, "Crane operation failed.")
    return process.stdout.strip()


def check_version(repo, version, digest):
    _need(type(repo) is str and repo and not any(ch.isspace() or ch in "@" for ch in repo),
          "Invalid image repository.")
    _need(type(version) is str and _BARE.fullmatch(version) is not None,
          "Invalid image version tag.")
    _need(type(digest) is str and _DIGEST.fullmatch(digest) is not None,
          "Invalid expected image digest.")
    process = _run(["crane", "digest", f"{repo}:{version}"])
    if process.returncode == 0:
        value = process.stdout.strip()
        return _DIGEST.fullmatch(value) is not None and value == digest
    return _manifest_unknown(process)


def stage():
    _tag, _commit = _context()
    lock = _load_lock()
    bare = lock["tag"][1:]
    indexes = {}
    for part in image_lock.COMPONENTS:
        image = lock["images"][part]
        folder = _dir(Path.cwd() / "out" / "index" / part, f"{part} index directory")
        raw = _file(folder / "index.json", f"{part} index.json").read_bytes()
        _need("sha256:" + sha256(raw).hexdigest() == image["index"],
              f"The local {part} index digest does not match the lock.")
        indexes[part] = folder
    for part in image_lock.COMPONENTS:
        image = lock["images"][part]
        _need(check_version(image["repository"], bare, image["index"]),
              f"A conflicting or unreadable remote {bare} tag exists for {part}.")
    for part in image_lock.COMPONENTS:
        image = lock["images"][part]
        repository, index = image["repository"], image["index"]
        process = _run(["crane", "push", "--index", str(indexes[part]), repository + "@" + index])
        _need(process.returncode == 0, f"Could not push the {part} index.")
        _remote_index(repository, index)
        _need(check_version(repository, bare, index),
              f"A conflicting or unreadable remote {bare} tag exists for {part}.")
    print("Staged and verified five image indexes.")


def anonymous(arch):
    _need(arch in ARCHITECTURES, "Choose a supported architecture: amd64 or arm64.")
    _tag, _commit = _context()
    lock = _load_lock()
    platform = ARCHITECTURES[arch]
    with tempfile.TemporaryDirectory(prefix="heritage-docker-") as directory:
        folder = Path(directory)
        os.chmod(folder, 0o700)
        config = folder / "config.json"
        config.write_text("{}\n", encoding="utf-8")
        os.chmod(config, 0o600)
        env = {key: value for key, value in os.environ.items()
               if key not in ("DOCKER_CONFIG", "DOCKER_AUTH_CONFIG", "GH_TOKEN",
                              "GITHUB_TOKEN", "CRANE_CONFIG_PATH")}
        env["DOCKER_CONFIG"] = directory
        for part in image_lock.COMPONENTS:
            image = lock["images"][part]
            reference = image["repository"] + "@" + image["platforms"][platform]["manifest"]
            pull = _run(["docker", "pull", "--platform", platform, reference], env=env)
            _need(pull.returncode == 0, f"The anonymous {arch} pull failed for {part}.")
            inspect = _run(["docker", "image", "inspect", reference], env=env)
            _need(inspect.returncode == 0, f"Could not inspect the anonymous {part} image.")
            try:
                details = json.loads(inspect.stdout)
            except (TypeError, ValueError):
                raise SystemExit(f"Could not read the anonymous {part} inspection.") from None
            _need(type(details) is list and len(details) == 1 and type(details[0]) is dict,
                  f"Could not read the anonymous {part} inspection.")
            pulled_images._check_image(part, details[0], lock, platform)
            _remote_index(image["repository"], image["index"], env=env)
    print(f"Anonymous {arch} pulls verified for five images.")


def _require_token():
    token = os.environ.get("GH_TOKEN")
    _need(type(token) is str and bool(token.strip()), "GH_TOKEN is required.")


def _gh_api(*args):
    process = _run(["gh", "api", *args])
    _need(process.returncode == 0, "GitHub API request failed.")
    return process.stdout


def _gh_json(*args):
    try:
        return json.loads(_gh_api(*args))
    except (TypeError, ValueError):
        raise SystemExit("Could not parse the GitHub API response.") from None


def _gh_pages(path):
    items, page = [], 1
    while True:
        data = _gh_json(f"{path}?per_page=100&page={page}")
        _need(type(data) is list, "Unexpected GitHub pagination response.")
        items.extend(data)
        if len(data) < 100:
            return items
        page += 1
        _need(page <= 1000, "Too many GitHub API pages.")


def _releases():
    return _gh_pages(f"repos/{REPOSITORY}/releases")


def _release_assets(release):
    return _gh_pages(f"repos/{REPOSITORY}/releases/{release['id']}/assets")


def _find_release(tag, commit, releases, *, draft):
    matches = [item for item in releases if type(item) is dict and item.get("tag_name") == tag]
    _need(len(matches) == 1, "Expected exactly one existing release for this tag.")
    release = matches[0]
    _need(release.get("draft") is draft, "The release has the wrong draft state.")
    _need(release.get("prerelease") is False, "The release must not be a prerelease.")
    _need(release.get("target_commitish") == commit,
          "The release target must be the exact checked-out commit.")
    identifier = release.get("id")
    _need(type(identifier) is int and not isinstance(identifier, bool) and identifier > 0,
          "The release has an invalid identifier.")
    return release


def _expected_assets(tag, lock, _commit):
    out = _dir(Path.cwd() / "out", "out directory")
    archive_name = f"heritage-{tag}.tar.gz"
    archive = _file(out / archive_name, "source archive")
    source_sha = _digest(archive)
    _need(lock["archive"]["sha256"] == source_sha,
          "The source archive does not match the image lock.")
    lock_path = _file(out / f"heritage-{tag}-images.json", "image lock")
    sums = _file(out / "SHA256SUMS", "SHA256SUMS file")
    try:
        lines = sums.read_text(encoding="utf-8").splitlines()
    except (OSError, UnicodeDecodeError):
        raise SystemExit("Could not read SHA256SUMS.") from None
    match = _SUMS.fullmatch(lines[0]) if len(lines) == 1 else None
    _need(match is not None and match.group(1) == source_sha and match.group(2) == archive_name,
          "SHA256SUMS must list only the matching source archive.")
    bundle_dir = _dir(out / "bundles", "attestation bundle directory")
    names = [item["id"] + ".jsonl" for item in release_attest.subjects(lock)]
    _need({entry.name for entry in bundle_dir.iterdir()} == set(names),
          "The attestation bundle directory does not match the subjects.")
    assets = {}

    def add(path, name):
        _need(type(name) is str and name and name not in (".", "..")
              and "/" not in name and "\\" not in name and "\x00" not in name
              and name not in assets, "Invalid or duplicate release asset name.")
        _file(path, f"{name} asset")
        assets[name] = (path, _digest(path))

    add(archive, archive_name)
    add(lock_path, lock_path.name)
    add(sums, sums.name)
    for name in names:
        add(bundle_dir / name, name)
    return assets


def _verify_assets(remote_assets, expected):
    _need(type(remote_assets) is list, "Unexpected release asset list.")
    observed = {}
    for asset in remote_assets:
        _need(type(asset) is dict and type(asset.get("name")) is str,
              "Invalid remote release asset.")
        _need(asset["name"] not in observed, "Duplicate remote release asset.")
        observed[asset["name"]] = asset
    _need(set(observed) == set(expected), "The remote release assets do not match.")
    for name, (_, digest) in expected.items():
        _need(observed[name].get("digest") == "sha256:" + digest,
              f"The remote release asset digest does not match for {name}.")


def _upload_asset(release_id, name, path):
    url = (f"https://uploads.github.com/repos/{REPOSITORY}/releases/{release_id}"
           f"/assets?name={quote(name, safe='')}")
    _gh_api("--method", "POST", "-H", "Content-Type: application/octet-stream",
            "--input", str(path), url)


def _verify_versions(lock):
    version = lock["tag"][1:]
    for part in image_lock.COMPONENTS:
        image = lock["images"][part]
        _need(_remote_version(image["repository"], version) == image["index"],
              f"The {part} version tag is missing or different.")


def draft():
    tag, commit = _context()
    _require_token()
    lock = _load_lock()
    expected = _expected_assets(tag, lock, commit)
    release = _find_release(tag, commit, _releases(), draft=True)
    existing = _release_assets(release)
    _need(type(existing) is list and len(existing) == 0,
          "The draft release must not already have assets.")
    for name, (path, _digest_value) in expected.items():
        _upload_asset(release["id"], name, path)
    fresh = _find_release(tag, commit, _releases(), draft=True)
    _need(fresh["id"] == release["id"], "The draft release identifier changed during upload.")
    _verify_assets(_release_assets(fresh), expected)
    print("Draft release assets uploaded and verified.")


def version():
    _tag, _commit = _context()
    lock = _load_lock()
    bare = lock["tag"][1:]
    for part in image_lock.COMPONENTS:
        image = lock["images"][part]
        _remote_index(image["repository"], image["index"])
    for part in image_lock.COMPONENTS:
        image = lock["images"][part]
        _need(_remote_version(image["repository"], bare) is None,
              f"Refusing to overwrite the existing {bare} tag for {part}.")
    for part in image_lock.COMPONENTS:
        image = lock["images"][part]
        _crane("tag", image["repository"] + "@" + image["index"], bare)
    for part in image_lock.COMPONENTS:
        image = lock["images"][part]
        _need(_remote_version(image["repository"], bare) == image["index"],
              f"Could not verify the {bare} tag for {part}.")
    print(f"Tagged and verified version {bare}.")


def publish():
    tag, commit = _context()
    _require_token()
    lock = _load_lock()
    expected = _expected_assets(tag, lock, commit)
    release = _find_release(tag, commit, _releases(), draft=True)
    _verify_assets(_release_assets(release), expected)
    _verify_versions(lock)
    final = _gh_json(f"repos/{REPOSITORY}/commits/refs/tags/{quote(tag, safe='')}")
    _need(type(final) is dict and final.get("sha") == commit,
          "The release tag no longer points to GITHUB_SHA.")
    result = _gh_json("--method", "PATCH", "-F", "draft=false", "-f", "make_latest=false",
                      f"repos/{REPOSITORY}/releases/{release['id']}")
    _need(type(result) is dict and result.get("id") == release["id"]
          and result.get("tag_name") == tag and result.get("draft") is False
          and result.get("prerelease") is False,
          "The published release response does not match the reviewed draft.")
    print("Published draft release.")


def _version_tuple(tag):
    match = _STABLE.fullmatch(tag) if type(tag) is str else None
    return tuple(int(part) for part in match.groups()) if match is not None else None


def newest(tag, releases):
    version = _version_tuple(tag)
    if version is None or not isinstance(releases, (list, tuple)):
        return False
    candidate = False
    for release in releases:
        if type(release) is not dict:
            return False
        name = release.get("tag_name")
        other = _version_tuple(name)
        if other is None:
            continue
        if release.get("draft", False) or release.get("prerelease", False):
            if name == tag:
                return False
            continue
        if name == tag:
            if release.get("draft") is not False or release.get("prerelease") is not False:
                return False
            candidate = True
        elif other > version:
            return False
    return candidate


def latest():
    tag, commit = _context()
    _require_token()
    lock = _load_lock()
    releases = _releases()
    release = _find_release(tag, commit, releases, draft=False)
    _need(type(release.get("published_at")) is str and bool(release.get("published_at")),
          "The release is not published.")
    if not newest(tag, releases):
        print("Skipped latest: this is not the newest stable numeric release.")
        return
    expected = _expected_assets(tag, lock, commit)
    _verify_assets(_release_assets(release), expected)
    _verify_versions(lock)
    for part in image_lock.COMPONENTS:
        image = lock["images"][part]
        _crane("tag", image["repository"] + "@" + image["index"], "latest")
    for part in image_lock.COMPONENTS:
        image = lock["images"][part]
        _need(_remote_version(image["repository"], "latest") == image["index"],
              f"Could not verify the latest tag for {part}.")
    print("Updated latest tags.")


def main(argv=None):
    arguments = list(sys.argv[1:] if argv is None else argv)
    command = arguments[0] if arguments else ""
    rest = arguments[1:]
    try:
        if command == "guard" and not rest:
            guard()
        elif command == "stage" and not rest:
            stage()
        elif command == "anonymous" and len(rest) == 1:
            anonymous(rest[0])
        elif command == "draft" and not rest:
            draft()
        elif command == "version" and not rest:
            version()
        elif command == "publish" and not rest:
            publish()
        elif command == "latest" and not rest:
            latest()
        else:
            raise SystemExit("Choose guard, stage, anonymous ARCH, draft, version, publish or latest.")
    except SystemExit:
        raise
    except Exception:
        raise SystemExit("Release command failed.") from None


if __name__ == "__main__":
    main()
