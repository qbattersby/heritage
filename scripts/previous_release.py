"""Private exact image selection receipt saved beside a completed backup.

This module never runs Docker or imports data from a backup or receipt. A
receipt is untrusted until its exact bytes match a retained SHA-256 digest.
"""
from hashlib import sha256
import hmac
import json
import os
from pathlib import Path
import re
import stat

import images
import pulled_images

_HEX64 = re.compile(r'[a-f0-9]{64}')
_REBUILD = re.compile(r'[a-f0-9]{32}')
_DIGEST = re.compile(r'sha256:[a-f0-9]{64}')
_LEGACY = frozenset(('version', 'images', 'rebuild', 'mode'))


class _Invalid(ValueError):
    pass


def _require(condition, message):
    if not condition:
        raise SystemExit(message)


def _unique(pairs):
    result = {}
    for key, value in pairs:
        if key in result:
            raise _Invalid('Duplicate key in image receipt.')
        result[key] = value
    return result


def _constant(name):
    raise _Invalid('Invalid JSON constant in image receipt.')


def validate(receipt):
    """Validate an exact build or pull receipt offline and return it."""
    _require(type(receipt) is dict, 'The image receipt must be an object.')
    mode = receipt.get('mode', 'build')
    if mode == 'pull':
        pulled_images.validate(receipt)
        return receipt
    _require(mode == 'build', 'Invalid image receipt mode.')
    _require(not set(receipt) - _LEGACY and {'version', 'images'} <= set(receipt),
             'Invalid image receipt fields.')
    _require(type(receipt['version']) is str and _HEX64.fullmatch(receipt['version']),
             'The image receipt version must be 64 lowercase hex characters.')
    pictures = receipt['images']
    _require(type(pictures) is dict and set(pictures) == set(images.COMPONENTS),
             'The image receipt must list exactly the Heritage components.')
    _require(all(type(pictures[part]) is str and _DIGEST.fullmatch(pictures[part])
                 for part in images.COMPONENTS),
             'Each image digest must be sha256 with 64 lowercase hex characters.')
    if 'rebuild' in receipt:
        _require(type(receipt['rebuild']) is str and _REBUILD.fullmatch(receipt['rebuild']),
                 'The rebuild token must be 32 lowercase hex characters.')
    return receipt


def _read_opener(path, flags):
    return os.open(path, flags | os.O_NOFOLLOW | os.O_NONBLOCK, 0o600)


def _write_opener(path, flags):
    return os.open(path, flags | os.O_EXCL | os.O_NOFOLLOW, 0o600)


def save_previous(backup_path, receipt):
    """Save a verified receipt beside a backup, exclusively and privately."""
    _require(isinstance(backup_path, (str, os.PathLike))
             and not isinstance(backup_path, bytes) and str(backup_path),
             'Choose an ordinary backup path.')
    payload = (json.dumps(validate(receipt), indent=2) + '\n').encode()
    target = Path(str(backup_path) + '.receipt.json')
    try:
        stream = open(target, 'wb', opener=_write_opener)
    except FileExistsError:
        raise SystemExit('Refusing to overwrite an existing image receipt.') from None
    except OSError:
        raise SystemExit('Could not create the image receipt beside the backup.') from None
    try:
        with stream:
            os.fchmod(stream.fileno(), 0o600)
            stream.write(payload)
            stream.flush()
            os.fsync(stream.fileno())
    except OSError:
        try:
            target.unlink(missing_ok=True)
        except OSError:
            pass
        raise SystemExit('Could not save the image receipt beside the backup.') from None
    digest = sha256(payload).hexdigest()
    print(f'Private image receipt saved at {target}')
    print(f'Retain this image receipt SHA-256 with the backup: {digest}')
    return target


def _read(path):
    try:
        with open(path, 'rb', opener=_read_opener) as stream:
            info = os.fstat(stream.fileno())
            _require(stat.S_ISREG(info.st_mode) and info.st_nlink == 1,
                     'Choose an ordinary, nonlinked image receipt file.')
            return stream.read()
    except OSError:
        raise SystemExit('The image receipt is unavailable or is a link.') from None


def load(path, expected_sha256):
    """Authenticate exact receipt bytes, then validate and return receipt only."""
    _require(isinstance(path, (str, os.PathLike))
             and not isinstance(path, bytes) and str(path),
             'Choose an ordinary image receipt path.')
    _require(type(expected_sha256) is str and _HEX64.fullmatch(expected_sha256),
             'Expected image receipt SHA-256 must be 64 lowercase hex characters.')
    raw = _read(path)
    _require(hmac.compare_digest(sha256(raw).hexdigest(), expected_sha256),
             'The image receipt SHA-256 does not match the retained digest.')
    try:
        text = raw.decode('utf-8')
    except UnicodeDecodeError:
        raise SystemExit('The image receipt is not valid UTF-8.') from None
    try:
        document = json.loads(text, object_pairs_hook=_unique, parse_constant=_constant)
    except _Invalid as error:
        raise SystemExit(str(error)) from None
    except (ValueError, RecursionError):
        raise SystemExit('The image receipt is not valid JSON.') from None
    return validate(document)
