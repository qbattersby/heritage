"""Recover the original Heritage v0.7.1 release without overwriting content."""
from hashlib import sha256
import os
from pathlib import Path
import re
import sys

sys.path.insert(0, str(Path(__file__).resolve().parent))
import image_lock
import recover_inputs
import release_publish as p

REPOSITORY = "qbattersby/heritage"
TAG = "v0.7.1"
COMMIT = "710d408c2d2ef729f3ddefc6847567e480362957"
ACTOR = "qbattersby"
RELEASE_ID = 506805223
ARCHIVE_SHA256 = "9cefc910e099bca6ef06febe73f2ac08559f4a34996a641a94c00b1152f758c7"
LOCK_SHA256 = "e31babef7f967f096da44ff644a7a4d1c8c06042dd93c964d56ce23ac1f3949f"
ASSETS_SHA256 = "70a5609b36bc9af0be07201b736464ba25302f786be67bf82db3ed7316cf8af7"
BODY_SHA256 = "532f07c9434e596f43fbd67bdf7afe26862697f1d38561f4d2b3379090a2dc72"
_HEX40 = re.compile(r"[0-9a-f]{40}")


def guard():
    env = os.environ
    p._need(env.get("GITHUB_REPOSITORY") == REPOSITORY,
            "Run this recovery in the qbattersby/heritage workflow.")
    p._need(env.get("GITHUB_ACTOR") == ACTOR
            and env.get("GITHUB_TRIGGERING_ACTOR") == ACTOR,
            "The recovery must be dispatched by qbattersby.")
    p._need(env.get("GITHUB_EVENT_NAME") == "workflow_dispatch"
            and env.get("GITHUB_REF") == "refs/heads/main",
            "Run the recovery from workflow_dispatch on refs/heads/main.")
    commit = env.get("GITHUB_SHA")
    p._need(type(commit) is str and _HEX40.fullmatch(commit) is not None,
            "GITHUB_SHA must name a full commit.")
    main = p._gh_json(f"repos/{REPOSITORY}/commits/main")
    p._need(type(main) is dict and main.get("sha") == commit,
            "Live main no longer matches GITHUB_SHA.")
    original = p._gh_json(f"repos/{REPOSITORY}/commits/refs/tags/{TAG}")
    p._need(type(original) is dict and original.get("sha") == COMMIT,
            "The original v0.7.1 tag no longer matches its release commit.")
    print("Recovery guard passed.")


def load_lock():
    path = p._file(Path.cwd() / "out" / f"heritage-{TAG}-images.json", "image lock")
    try:
        raw = path.read_bytes()
    except OSError:
        raise SystemExit("Could not read the image lock.") from None
    try:
        lock = image_lock.load(raw, LOCK_SHA256, ARCHIVE_SHA256)
    except image_lock.LockError as error:
        raise SystemExit(str(error)) from None
    p._need(type(lock) is dict, "The validated image lock must be an object.")
    p._need(lock.get("tag") == TAG, "The image lock tag must be v0.7.1.")
    p._need(lock.get("commit") == COMMIT,
            "The image lock commit must be the original v0.7.1 release commit.")
    return lock


def _expected(lock):
    p._need(type(lock) is dict, "The validated image lock must be an object.")
    tag, commit = lock.get("tag"), lock.get("commit")
    expected = p._expected_assets(tag, lock, commit)
    p._need(type(expected) is dict, "The expected release asset set is invalid.")
    p._need(len(expected) == 30,
            "The release must contain exactly 30 reviewed assets.")
    try:
        digest = sha256(''.join(expected[name][1] + '  ' + name + '\n'
                                for name in sorted(expected)).encode()).hexdigest()
    except (KeyError, IndexError, TypeError):
        raise SystemExit("The expected release asset set is invalid.") from None
    p._need(digest == ASSETS_SHA256,
            "The release assets do not match the verified original run.")
    return expected


def _reviewed(releases, *, draft):
    release = p._find_release(TAG, COMMIT, releases, draft=draft)
    p._need(release.get("tag_name") == TAG,
            "The release tag must be exactly v0.7.1.")
    p._need(release.get("target_commitish") == COMMIT,
            "The release target must be the original v0.7.1 commit.")
    p._need(release.get("prerelease") is False,
            "The release must not be a prerelease.")
    p._need(release.get("draft") is draft,
            "The release has the wrong draft state.")
    p._need(release.get("id") == RELEASE_ID,
            "The release identifier does not match the reviewed v0.7.1 release.")
    body = release.get("body")
    p._need(type(body) is str, "The release body is missing.")
    p._need(sha256(body.strip().encode()).hexdigest() == BODY_SHA256,
            "The release body does not match the reviewed v0.7.1 release.")
    return release


def _existing_subset(assets, expected):
    p._need(type(assets) is list, "Unexpected release asset list.")
    existing = {}
    for asset in assets:
        p._need(type(asset) is dict and type(asset.get("name")) is str,
                "Invalid remote release asset.")
        name = asset["name"]
        p._need(name in expected,
                "The draft release has an unexpected asset.")
        p._need(name not in existing, "Duplicate remote release asset.")
        p._need(asset.get("digest") == "sha256:" + expected[name][1],
                f"The remote release asset digest does not match for {name}.")
        existing[name] = asset
    return existing


def verify():
    p._require_token()
    guard()
    recover_inputs.collect(load_lock)
    lock = load_lock()
    expected = _expected(lock)
    print(f"Verified {len(expected)} release assets and signed subjects.")


def draft():
    p._require_token()
    guard()
    lock = load_lock()
    expected = _expected(lock)
    release = _reviewed(p._releases(), draft=True)
    existing = _existing_subset(p._release_assets(release), expected)
    for name, (path, _digest_value) in expected.items():
        if name not in existing:
            p._upload_asset(release["id"], name, path)
    fresh = _reviewed(p._releases(), draft=True)
    p._need(fresh["id"] == release["id"],
            "The draft release identifier changed during upload.")
    p._verify_assets(p._release_assets(fresh), expected)
    output = os.environ.get("GITHUB_OUTPUT")
    p._need(type(output) is str and bool(output),
            "The reviewed draft receipt output is unavailable.")
    with open(output, "a", encoding="utf-8") as handle:
        handle.write(f"receipt={fresh['id']}-{ASSETS_SHA256}\n")
    print("Draft release assets uploaded and verified.")


def version():
    p._require_token()
    guard()
    lock = load_lock()
    _expected(lock)
    p._need(os.environ.get("REVIEWED_DRAFT_RECEIPT")
            == f"{RELEASE_ID}-{ASSETS_SHA256}",
            "The reviewed draft receipt does not match this recovery.")
    bare = lock["tag"][1:]
    for part in image_lock.COMPONENTS:
        image = lock["images"][part]
        p._remote_index(image["repository"], image["index"])
    states = {}
    for part in image_lock.COMPONENTS:
        image = lock["images"][part]
        current = p._remote_version(image["repository"], bare)
        p._need(current is None or current == image["index"],
                f"Refusing to overwrite the existing {bare} tag for {part}.")
        states[part] = current
    for part in image_lock.COMPONENTS:
        if states[part] is None:
            image = lock["images"][part]
            p._crane("tag", image["repository"] + "@" + image["index"], bare)
    p._verify_versions(lock)
    print(f"Tagged and verified version {bare}.")


def publish():
    p._require_token()
    guard()
    lock = load_lock()
    expected = _expected(lock)
    release = _reviewed(p._releases(), draft=True)
    p._verify_assets(p._release_assets(release), expected)
    p._verify_versions(lock)
    final = p._gh_json(f"repos/{REPOSITORY}/commits/refs/tags/{TAG}")
    p._need(type(final) is dict and final.get("sha") == COMMIT,
            "The release tag no longer points to the original commit.")
    result = p._gh_json(
        "--method", "PATCH", "-F", "draft=false",
        "-f", f"tag_name={TAG}", "-f", f"target_commitish={COMMIT}",
        "-f", "make_latest=false",
        f"repos/{REPOSITORY}/releases/{release['id']}")
    p._need(type(result) is dict and result.get("id") == release["id"]
            and result.get("tag_name") == TAG
            and result.get("target_commitish") == COMMIT
            and result.get("draft") is False
            and result.get("prerelease") is False,
            "The published release response does not match the reviewed draft.")
    print("Published draft release.")


def latest():
    p._require_token()
    guard()
    lock = load_lock()
    expected = _expected(lock)
    releases = p._releases()
    release = _reviewed(releases, draft=False)
    p._need(p.newest(TAG, releases),
            "The release is not the newest stable numeric release.")
    p._need(type(release.get("published_at")) is str
            and bool(release.get("published_at")),
            "The release is not published.")
    p._verify_assets(p._release_assets(release), expected)
    p._verify_versions(lock)
    states = {}
    for part in image_lock.COMPONENTS:
        image = lock["images"][part]
        current = p._remote_version(image["repository"], "latest")
        p._need(current is None or current == image["index"],
                f"Refusing to overwrite the latest tag for {part}.")
        states[part] = current
    for part in image_lock.COMPONENTS:
        if states[part] is None:
            image = lock["images"][part]
            p._crane("tag", image["repository"] + "@" + image["index"], "latest")
    for part in image_lock.COMPONENTS:
        image = lock["images"][part]
        p._need(p._remote_version(image["repository"], "latest") == image["index"],
                f"Could not verify the latest tag for {part}.")
    print("Updated latest tags.")


def main(argv=None):
    arguments = list(sys.argv[1:] if argv is None else argv)
    command = arguments[0] if arguments else ""
    rest = arguments[1:]
    try:
        if command == "verify" and not rest:
            verify()
        elif command == "draft" and not rest:
            draft()
        elif command == "version" and not rest:
            version()
        elif command == "publish" and not rest:
            publish()
        elif command == "latest" and not rest:
            latest()
        else:
            raise SystemExit("Choose verify, draft, version, publish or latest.")
    except SystemExit:
        raise
    except Exception:
        raise SystemExit("Recovery command failed.") from None


if __name__ == "__main__":
    main()
