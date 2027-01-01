"""Strict, authenticated loader for detached Heritage image lock files.

A lock file is untrusted data until its exact bytes are tied to an external
attestation. To use one:

1. Obtain the lock bytes and their provenance attestation through a trusted
   channel.
2. Verify the attestation and the lock's SHA-256 out of band with tools you
   trust (for example ``cosign verify-attestation`` following your release
   policy). This module never fetches a lock, consults a registry, or accepts
   a lock on first use.
3. Record the verified raw lowercase SHA-256 digest of the exact lock bytes
   and the independently known SHA-256 digest of the current source archive.
4. Call ``load(data, expected_sha256, source_sha256)``. The digest of the exact
   bytes is checked before any JSON parsing; schema and source archive checks
   follow only after authentication succeeds.

Only Python's standard library is used.
"""
from hashlib import sha256
import hmac
import json
import re

SCHEMA_VERSION = 1
COMPONENTS = ("db", "backup", "api", "migrate", "app")
PLATFORMS = ("linux/amd64", "linux/arm64")

_HEX64 = re.compile(r"[0-9a-f]{64}")
_COMMIT = re.compile(r"[0-9a-f]{40}")
_TAG = re.compile(r"v(?:0|[1-9][0-9]*)\.(?:0|[1-9][0-9]*)\.(?:0|[1-9][0-9]*)")
_DIGEST = re.compile(r"sha256:[0-9a-f]{64}")

_ARCHITECTURES = {
    "amd64": "amd64",
    "x86_64": "amd64",
    "arm64": "arm64",
    "aarch64": "arm64",
}


class LockError(ValueError):
    """Raised when lock bytes, digests, schema, or platform input are invalid."""


def _require(condition, message):
    if not condition:
        raise LockError(message)


def _fields(value, keys, label):
    _require(type(value) is dict, f"{label} must be an object.")
    _require(set(value) == set(keys), f"{label} has unexpected or missing fields.")
    return value


def _raw_sha256(value):
    return type(value) is str and _HEX64.fullmatch(value) is not None


def _check_raw_sha256(value, label):
    _require(_raw_sha256(value), f"{label} must be 64 lowercase hex characters.")


def _check_digest(value, label):
    _require(type(value) is str and _DIGEST.fullmatch(value) is not None,
             f"{label} must be a sha256 digest with 64 lowercase hex characters.")


def _unique_object(pairs):
    result = {}
    for key, value in pairs:
        if key in result:
            raise LockError(f"Duplicate key in lock: {key!r}")
        result[key] = value
    return result


def _reject_constant(name):
    raise LockError(f"Invalid JSON constant in lock: {name}")


def _validate(document, source_sha256):
    _fields(document, ("schema_version", "tag", "commit", "archive", "images"), "lock")
    _require(type(document["schema_version"]) is int
             and document["schema_version"] == SCHEMA_VERSION,
             f"schema_version must be the integer {SCHEMA_VERSION}.")

    tag = document["tag"]
    _require(type(tag) is str and _TAG.fullmatch(tag) is not None,
             "tag must be a stable vMAJOR.MINOR.PATCH version without leading zeroes.")
    commit = document["commit"]
    _require(type(commit) is str and _COMMIT.fullmatch(commit) is not None,
             "commit must be 40 lowercase hex characters.")

    archive = _fields(document["archive"], ("name", "sha256"), "archive")
    _require(archive["name"] == f"heritage-{tag}.tar.gz",
             "archive.name must match the lock tag.")
    _check_raw_sha256(archive["sha256"], "archive.sha256")
    _require(hmac.compare_digest(archive["sha256"], source_sha256),
             "archive.sha256 does not match the current source archive.")

    images = _fields(document["images"], COMPONENTS, "images")
    for part in COMPONENTS:
        label = f"images.{part}"
        image = _fields(images[part], ("repository", "index", "platforms"), label)
        _require(image["repository"] == f"ghcr.io/qbattersby/heritage-{part}",
                 f"{label}.repository must name the Heritage GHCR repository for {part}.")
        _check_digest(image["index"], f"{label}.index")

        platforms = _fields(image["platforms"], PLATFORMS, f"{label}.platforms")
        for platform in PLATFORMS:
            platform_label = f"{label}.platforms.{platform}"
            digests = _fields(platforms[platform], ("manifest", "config"), platform_label)
            _check_digest(digests["manifest"], f"{platform_label}.manifest")
            _check_digest(digests["config"], f"{platform_label}.config")


def load(data, expected_sha256, source_sha256):
    """Authenticate exact lock bytes, then parse and strictly validate them.

    ``expected_sha256`` is the raw 64-character lowercase SHA-256 verified out
    of band over the exact ``data`` bytes. ``source_sha256`` is the raw
    64-character lowercase SHA-256 of the independently supplied current
    source archive; it must equal ``archive.sha256``. No argument is optional
    and nothing is fetched or trusted on first use.
    """
    _require(type(data) is bytes, "Lock data must be bytes.")
    _check_raw_sha256(expected_sha256, "Expected lock SHA-256")
    _check_raw_sha256(source_sha256, "Current source SHA-256")
    if not hmac.compare_digest(sha256(data).hexdigest(), expected_sha256):
        raise LockError("Lock SHA-256 does not match the externally verified digest.")

    try:
        text = data.decode("utf-8")
    except UnicodeDecodeError as error:
        raise LockError("Lock bytes are not valid UTF-8.") from error
    try:
        document = json.loads(text, object_pairs_hook=_unique_object,
                              parse_constant=_reject_constant)
    except LockError:
        raise
    except (json.JSONDecodeError, ValueError, RecursionError) as error:
        raise LockError("Lock bytes are not valid JSON.") from error

    _validate(document, source_sha256)
    return document


def normalize_platform(os_name, cpu):
    """Map daemon OS and CPU values to a supported lock platform key.

    Only Linux on amd64/x86_64 or arm64/aarch64 is supported; anything else
    raises ``LockError``.
    """
    _require(type(os_name) is str and type(cpu) is str,
             "Platform OS and CPU must be strings.")
    _require(os_name == "linux", f"Unsupported platform OS: {os_name!r}.")
    architecture = _ARCHITECTURES.get(cpu)
    _require(architecture is not None, f"Unsupported platform CPU: {cpu!r}.")
    return f"linux/{architecture}"
