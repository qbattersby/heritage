"""Pull Heritage images by exact digest from an authenticated image lock.

Standard library only. Registry pulls use locked child manifest digests and
never tags, builds or checkouts.
"""
import json
import re
import subprocess

import image_lock
import images

SOURCE_URL = "https://github.com/qbattersby/heritage"
_DIGEST = re.compile(r"sha256:[0-9a-f]{64}")
_FIELDS = frozenset(("mode", "version", "platform", "lock", "lock_sha256", "images"))
_MANIFEST_TYPES = frozenset((
    "application/vnd.oci.image.manifest.v1+json",
    "application/vnd.docker.distribution.manifest.v2+json",
))


def _require(condition, message):
    if not condition:
        raise SystemExit(message)


def _docker(*args):
    try:
        return images.docker(*args)
    except (OSError, ValueError, subprocess.SubprocessError):
        raise SystemExit("Could not run Docker. Check the Docker context and engine.") from None


def _run(*args):
    try:
        return images.run(["docker", *args], capture_output=True, text=True)
    except (OSError, ValueError, subprocess.SubprocessError):
        raise SystemExit("Could not run Docker. Check the Docker context and engine.") from None


def _daemon_id():
    value = _docker("info", "--format", "{{.ID}}")
    _require(type(value) is str and value and value != "<no value>",
             "Could not identify this Docker engine.")
    return value


def _daemon_platform():
    value = _docker("info", "--format", "{{.OSType}} {{.Architecture}}")
    fields = [field for field in re.split(r"[\s/]+", value.strip()) if field] if type(value) is str else []
    _require(len(fields) == 2, "Could not determine the Docker platform.")
    try:
        return image_lock.normalize_platform(*fields)
    except image_lock.LockError as error:
        raise SystemExit(str(error)) from None


def _load(data, expected_sha256, source_sha256):
    try:
        return image_lock.load(data, expected_sha256, source_sha256)
    except image_lock.LockError as error:
        raise SystemExit(str(error)) from None


def _lock(selection):
    try:
        data = selection["lock"].encode("utf-8")
    except UnicodeEncodeError:
        raise SystemExit("Invalid image lock text.") from None
    return _load(data, selection["lock_sha256"], selection["version"])


def _shape(selection, label):
    _require(type(selection) is dict and set(selection) == _FIELDS, f"Invalid {label}.")
    _require(selection["mode"] == "pull", f"Invalid {label}.")
    for key in ("version", "platform", "lock", "lock_sha256"):
        _require(type(selection[key]) is str, f"Invalid {label}.")
    _require(selection["platform"] in image_lock.PLATFORMS, "Unsupported pull platform.")
    _require(type(selection["images"]) is dict, f"Invalid {label}.")


def plan(data, expected_sha256, source_sha256):
    """Authenticate lock bytes, select the daemon platform and return a pull plan."""
    _load(data, expected_sha256, source_sha256)
    platform = _daemon_platform()
    try:
        text = data.decode("utf-8")
    except UnicodeDecodeError:
        raise SystemExit("Lock bytes are not valid UTF-8.") from None
    return {
        "mode": "pull",
        "version": source_sha256,
        "platform": platform,
        "lock": text,
        "lock_sha256": expected_sha256,
        "images": {},
    }


def validate(receipt):
    """Validate a completed pull receipt offline and return its parsed lock."""
    _shape(receipt, "pull receipt")
    document = _lock(receipt)
    entries = receipt["images"]
    _require(set(entries) == set(image_lock.COMPONENTS), "Incomplete pull receipt.")
    for part in image_lock.COMPONENTS:
        value = entries[part]
        _require(type(value) is str and _DIGEST.fullmatch(value) is not None,
                 f"Invalid {part} image ID.")
    return document


def _reference(document, part, platform):
    image = document["images"][part]
    return image["repository"] + "@" + image["platforms"][platform]["manifest"]


def references(receipt):
    """Return the locked repository@sha256 references for a completed receipt."""
    document = validate(receipt)
    platform = receipt["platform"]
    return {part: _reference(document, part, platform) for part in image_lock.COMPONENTS}


def _expected_labels(document, part):
    return {
        "org.heritage.source": document["archive"]["sha256"],
        "org.heritage.component": part,
        "org.opencontainers.image.source": SOURCE_URL,
        "org.opencontainers.image.revision": document["commit"],
        "org.opencontainers.image.version": document["tag"][1:],
    }


def _inspect(reference):
    result = _run("image", "inspect", reference)
    if result.returncode:
        stderr = getattr(result, "stderr", None)
        if type(stderr) is str and ("No such image" in stderr or "No such object" in stderr):
            return None
        raise SystemExit("Could not inspect a local Heritage image. Check Docker access and the Docker context.")
    try:
        parsed = json.loads(result.stdout)
    except (TypeError, ValueError):
        raise SystemExit("Could not read the Docker image inspection.") from None
    _require(type(parsed) is list and len(parsed) == 1 and type(parsed[0]) is dict,
             "Could not read the Docker image inspection.")
    return parsed[0]


def _check_descriptor(part, info, manifest):
    if "Descriptor" not in info:
        return None
    descriptor = info["Descriptor"]
    _require(type(descriptor) is dict, f"The {part} image has a malformed descriptor.")
    media_type = descriptor.get("mediaType")
    _require(type(media_type) is str and media_type in _MANIFEST_TYPES,
             f"The {part} image descriptor is not a single-image manifest.")
    digest = descriptor.get("digest")
    _require(type(digest) is str and _DIGEST.fullmatch(digest) is not None,
             f"The {part} image descriptor has an invalid digest.")
    _require(digest == manifest,
             f"The {part} image descriptor does not match the locked manifest.")
    return digest


def _check_image(part, info, document, platform):
    _require(type(info) is dict, f"Could not inspect the {part} image.")
    expected = document["images"][part]["platforms"][platform]
    reference = _reference(document, part, platform)
    digests = info.get("RepoDigests")
    _require(type(digests) is list and all(type(item) is str for item in digests)
             and reference in digests,
             f"The {part} image does not have the expected repository digest.")
    try:
        observed_platform = image_lock.normalize_platform(info.get("Os"), info.get("Architecture"))
    except image_lock.LockError:
        raise SystemExit(f"The {part} image has an unexpected platform.") from None
    _require(observed_platform == platform, f"The {part} image has an unexpected platform.")
    config = info.get("Config")
    labels = config.get("Labels") if type(config) is dict else None
    _require(type(labels) is dict, f"The {part} image is missing Heritage labels.")
    for key, value in _expected_labels(document, part).items():
        _require(labels.get(key) == value, f"The {part} image has an unexpected {key} label.")
    observed = info.get("Id")
    _require(type(observed) is str and _DIGEST.fullmatch(observed) is not None,
             f"The {part} image has an invalid ID.")
    for key in ("ConfigID", "ConfigId"):
        if key in info:
            _require(type(info[key]) is str and info[key] == expected["config"],
                     f"The {part} image has an unexpected {key}.")
    manifest = expected["manifest"]
    descriptor = _check_descriptor(part, info, manifest)
    # A single-image manifest digest is a content hash of the manifest bytes,
    # which commit to the config digest inside them. Local inspection cannot
    # re-hash the manifest or query a registry, so the release pipeline must
    # verify each locked manifest-to-config mapping when creating the lock.
    # Accept only the locked config digest (classic stores) or the locked
    # child manifest digest with a matching single-image Descriptor.
    if observed == manifest:
        _require(descriptor == manifest,
                 f"The {part} image manifest ID needs a matching single-image descriptor.")
        return observed
    _require(observed == expected["config"],
             f"Could not verify the {part} image config or manifest digest.")
    return observed


def acquire(selection):
    """Pull missing locked images for a fresh plan or completed receipt."""
    _shape(selection, "pull selection")
    platform = selection["platform"]
    if selection["images"]:
        document = validate(selection)
        saved = dict(selection["images"])
    else:
        document = _lock(selection)
        saved = None

    engine = _daemon_id()
    _require(_daemon_platform() == platform,
             "The Docker platform does not match this pull selection.")
    identifiers = {}
    for part in image_lock.COMPONENTS:
        reference = _reference(document, part, platform)
        info = _inspect(reference)
        if info is None:
            _docker("pull", "--platform", platform, reference)
            info = _inspect(reference)
        _require(info is not None, f"The {part} image is missing after pulling.")
        observed = _check_image(part, info, document, platform)
        if saved is not None:
            _require(observed == saved[part],
                     f"The {part} image does not match the saved pull receipt.")
        identifiers[part] = observed
    _require(_daemon_id() == engine and _daemon_platform() == platform,
             "The Docker engine or platform changed during the pull.")
    receipt = {
        "mode": "pull",
        "version": selection["version"],
        "platform": platform,
        "lock": selection["lock"],
        "lock_sha256": selection["lock_sha256"],
        "images": identifiers,
    }
    verify(receipt)
    return receipt


def verify(receipt):
    """Verify all five local images offline against a completed receipt."""
    document = validate(receipt)
    platform = receipt["platform"]
    engine = _daemon_id()
    _require(_daemon_platform() == platform,
             "The Docker platform does not match this pull receipt.")
    for part in image_lock.COMPONENTS:
        reference = _reference(document, part, platform)
        info = _inspect(reference)
        _require(info is not None, f"The {part} image is missing.")
        observed = _check_image(part, info, document, platform)
        _require(observed == receipt["images"][part],
                 f"The {part} image does not match the saved pull receipt.")
    _require(_daemon_id() == engine and _daemon_platform() == platform,
             "The Docker engine or platform changed during verification.")
