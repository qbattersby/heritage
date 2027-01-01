"""Verify Buildx OCI layouts and assemble the release image lock."""
from hashlib import sha256
import json
import os
from pathlib import Path
import re
import sys
import image_lock

SOURCE_URL = "https://github.com/qbattersby/heritage"
LICENSE = "AGPL-3.0-only"
OCI_INDEX = "application/vnd.oci.image.index.v1+json"
OCI_MANIFEST = "application/vnd.oci.image.manifest.v1+json"
IN_TOTO = "application/vnd.in-toto+json"
ARCHES = ("amd64", "arm64")
PLATFORM_ARCH = {p: p.split("/", 1)[1] for p in image_lock.PLATFORMS}
SLSA = ("https://slsa.dev/provenance/v0.2", "https://slsa.dev/provenance/v1")
_COMMIT = re.compile(r"[0-9a-f]{40}")
_TAG = re.compile(r"v(?:0|[1-9][0-9]*)\.(?:0|[1-9][0-9]*)\.(?:0|[1-9][0-9]*)")
_HEX64 = re.compile(r"[0-9a-f]{64}")
_DIGEST = re.compile(r"sha256:[0-9a-f]{64}")


class ReleaseError(ValueError):
    pass


def _need(ok, message):
    if not ok:
        raise ReleaseError(message)


def _sha256_file(path):
    h = sha256()
    with Path(path).open("rb") as stream:
        for chunk in iter(lambda: stream.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def _environment():
    tag, commit = os.environ.get("GITHUB_REF_NAME"), os.environ.get("GITHUB_SHA")
    _need(isinstance(tag, str) and _TAG.fullmatch(tag), "Invalid GITHUB_REF_NAME.")
    _need(isinstance(commit, str) and _COMMIT.fullmatch(commit), "Invalid GITHUB_SHA.")
    return tag, commit


def _descriptor(value, label):
    _need(isinstance(value, dict), f"{label} descriptor.")
    _need(isinstance(value.get("mediaType"), str) and value["mediaType"], f"{label} mediaType.")
    _need(isinstance(value.get("digest"), str) and _DIGEST.fullmatch(value["digest"]), f"{label} digest.")
    _need(type(value.get("size")) is int and value["size"] >= 0, f"{label} size.")
    if "platform" in value:
        p = value["platform"]
        _need(isinstance(p, dict) and isinstance(p.get("os"), str) and p["os"]
              and isinstance(p.get("architecture"), str) and p["architecture"], f"{label} platform.")
    if "annotations" in value:
        a = value["annotations"]
        _need(isinstance(a, dict) and all(type(k) is str and type(v) is str for k, v in a.items()),
              f"{label} annotations.")
    return value


def _index(document, label):
    _need(isinstance(document, dict) and type(document.get("schemaVersion")) is int
          and document["schemaVersion"] == 2, f"{label} schemaVersion.")
    if "mediaType" in document:
        _need(document["mediaType"] == OCI_INDEX, f"{label} mediaType.")
    _need(isinstance(document.get("manifests"), list), f"{label} manifests.")
    return document["manifests"]


def _manifest(document, label):
    _need(isinstance(document, dict) and type(document.get("schemaVersion")) is int
          and document["schemaVersion"] == 2, f"{label} schemaVersion.")
    if "mediaType" in document:
        _need(document["mediaType"] == OCI_MANIFEST, f"{label} mediaType.")
    config = _descriptor(document.get("config"), f"{label} config")
    layers = document.get("layers")
    _need(isinstance(layers, list), f"{label} layers.")
    for layer in layers:
        _descriptor(layer, f"{label} layer")
    return config, layers


class _Reader:
    def __init__(self, layout):
        self.layout, self.paths = layout, {}

    def blob(self, descriptor, label):
        descriptor = _descriptor(descriptor, label)
        digest = descriptor["digest"]
        value = digest.split(":", 1)[1]
        path = self.layout / "blobs" / "sha256" / value
        _need(not path.is_symlink() and path.is_file(), f"Missing or linked {label} blob.")
        _need(path.stat().st_size == descriptor["size"], f"{label} size mismatch.")
        if digest not in self.paths:
            h = sha256()
            with path.open("rb") as stream:
                for chunk in iter(lambda: stream.read(1 << 20), b""):
                    h.update(chunk)
            _need(h.hexdigest() == value, f"{label} hash mismatch.")
            self.paths[digest] = path
        return path

    def data(self, descriptor, label):
        data = self.blob(descriptor, label).read_bytes()
        _need(len(data) == descriptor["size"], f"{label} size mismatch.")
        return data

    def json(self, descriptor, label):
        data = self.data(descriptor, label)
        try:
            return json.loads(data.decode("utf-8"))
        except (UnicodeDecodeError, ValueError) as error:
            raise ReleaseError(f"{label} is not valid JSON.") from error


def _labels(part, source, tag, commit):
    return {
        "org.heritage.source": source, "org.heritage.component": part,
        "org.opencontainers.image.source": SOURCE_URL,
        "org.opencontainers.image.revision": commit,
        "org.opencontainers.image.version": tag[1:],
        "org.opencontainers.image.licenses": LICENSE,
    }


def _statement(reader, layer, image, part):
    data = reader.data(layer, f"{part} in-toto layer")
    _need(data and layer["size"] > 0, f"{part} in-toto layer is empty.")
    try:
        statement = json.loads(data.decode("utf-8"))
    except (UnicodeDecodeError, ValueError) as error:
        raise ReleaseError(f"{part} in-toto layer is not valid JSON.") from error
    _need(isinstance(statement, dict), f"{part} in-toto statement.")
    predicate = statement.get("predicateType")
    _need(predicate in SLSA, f"{part} provenance must be SLSA v0.2 or v1.")
    annotation = (layer.get("annotations") or {}).get("in-toto.io/predicate-type")
    if annotation is not None:
        _need(annotation == predicate, f"{part} provenance annotation mismatch.")
    subjects = statement.get("subject")
    _need(isinstance(subjects, list) and subjects, f"{part} provenance has no subject.")
    wanted = image["digest"]
    expected = wanted.split(":", 1)[1]
    _need(any(isinstance(s, dict) and isinstance(s.get("digest"), dict)
              and s["digest"].get("sha256") in (expected, wanted) for s in subjects),
          f"{part} provenance subject does not match image.")


def _inspect(layout, part, arch, source, tag, commit):
    _need(isinstance(part, str) and part in image_lock.COMPONENTS, f"Unknown component: {part!r}.")
    _need(isinstance(arch, str) and arch in ARCHES, f"Unsupported architecture: {arch!r}.")
    _need(isinstance(source, str) and _HEX64.fullmatch(source), "Invalid source digest.")
    _need(isinstance(tag, str) and _TAG.fullmatch(tag), "Invalid tag.")
    _need(isinstance(commit, str) and _COMMIT.fullmatch(commit), "Invalid commit.")
    layout = Path(layout)
    _need(layout.is_dir() and not layout.is_symlink(), "Missing OCI layout.")
    reader = _Reader(layout)
    index_path = layout / "index.json"
    _need(index_path.is_file() and not index_path.is_symlink(), "Missing index.json.")
    try:
        top = _index(json.loads(index_path.read_text("utf-8")), "index.json")
    except (UnicodeDecodeError, ValueError) as error:
        raise ReleaseError("index.json is not valid JSON.") from error
    wrapper_digest = None
    if len(top) == 1 and isinstance(top[0], dict) and top[0].get("mediaType") == OCI_INDEX:
        wrapper = _descriptor(top[0], "index wrapper")
        wrapper_digest = wrapper["digest"]
        if "platform" in wrapper:
            p = wrapper["platform"]
            _need(p["os"] == "linux" and p["architecture"] == arch, "Index wrapper platform.")
        top = _index(reader.json(wrapper, "nested index"), "nested index")
    images, attestations = [], []
    for number, raw in enumerate(top):
        descriptor = _descriptor(raw, f"descriptor {number}")
        _need(descriptor["mediaType"] == OCI_MANIFEST, f"Unexpected {part} descriptor mediaType.")
        annotations = descriptor.get("annotations") or {}
        if "vnd.docker.reference.type" in annotations or "vnd.docker.reference.digest" in annotations:
            _need(annotations.get("vnd.docker.reference.type") == "attestation-manifest",
                  f"{part} attestation type.")
            reference = annotations.get("vnd.docker.reference.digest")
            _need(isinstance(reference, str) and _DIGEST.fullmatch(reference),
                  f"{part} attestation reference digest.")
            attestations.append((descriptor, reference))
        else:
            p = descriptor.get("platform")
            _need(isinstance(p, dict) and p.get("os") == "linux" and p.get("architecture") == arch,
                  f"{part} image platform for {arch}.")
            images.append(descriptor)
    _need(len(images) == 1 and len(attestations) == 1,
          f"Expected one runnable image and one attestation for {part} {arch}.")
    image = images[0]
    provenance, reference = attestations[0]
    _need(reference == image["digest"], f"{part} provenance is not linked to its image.")
    p = provenance.get("platform")
    _need(isinstance(p, dict) and p.get("os") == "unknown" and p.get("architecture") == "unknown",
          f"{part} attestation platform must be unknown/unknown.")
    image_config, image_layers = _manifest(reader.json(image, f"{part} image manifest"),
                                           f"{part} image manifest")
    for layer in image_layers:
        reader.blob(layer, f"{part} image layer")
    config = reader.json(image_config, f"{part} image config")
    _need(isinstance(config, dict) and config.get("os") == "linux"
          and config.get("architecture") == arch, f"{part} image config platform.")
    inner = config.get("config")
    labels = inner.get("Labels") if isinstance(inner, dict) else None
    _need(isinstance(labels, dict), f"{part} image labels.")
    for key, value in _labels(part, source, tag, commit).items():
        _need(labels.get(key) == value, f"{part} image has an unexpected {key} label.")
    provenance_manifest = reader.json(provenance, f"{part} provenance manifest")
    provenance_config, provenance_layers = _manifest(provenance_manifest,
                                                     f"{part} provenance manifest")
    reader.blob(provenance_config, f"{part} provenance config")
    if "subject" in provenance_manifest:
        subject = provenance_manifest["subject"]
        _need(isinstance(subject, dict) and subject.get("digest") == image["digest"],
              f"{part} provenance manifest subject.")
    in_toto = []
    for layer in provenance_layers:
        reader.blob(layer, f"{part} provenance layer")
        if layer["mediaType"] == IN_TOTO:
            in_toto.append(layer)
    _need(in_toto, f"{part} provenance has no in-toto layer.")
    for layer in in_toto:
        _statement(reader, layer, image, part)
    return {"descriptor": image, "config": image_config["digest"],
            "provenance": provenance,
            "paths": [path for digest, path in reader.paths.items()
                      if digest != wrapper_digest]}


def child(layout: Path, part, arch, source, tag, commit):
    """Return the verified runnable image descriptor for one layout."""
    return _inspect(layout, part, arch, source, tag, commit)["descriptor"]


def _layouts(out, tag):
    archive = out / f"heritage-{tag}.tar.gz"
    _need(out.is_dir() and not out.is_symlink(), "Missing out directory.")
    _need(archive.is_file() and not archive.is_symlink(), "Missing source archive.")
    for entry in out.iterdir():
        if entry.is_dir() and entry.name not in ARCHES:
            raise ReleaseError(f"Unexpected directory in out/: {entry.name}")
    layouts, parts = {}, image_lock.COMPONENTS
    for arch in ARCHES:
        directory = out / arch
        _need(directory.is_dir() and not directory.is_symlink(), f"Missing out/{arch}.")
        entries = {entry.name: entry for entry in directory.iterdir()}
        for part in parts:
            layout = entries.get(part)
            _need(layout is not None and layout.is_dir() and not layout.is_symlink(),
                  f"Missing out/{arch}/{part} layout.")
            spdx = entries.get(f"{part}.spdx.json")
            _need(spdx is not None and spdx.is_file() and not spdx.is_symlink(),
                  f"Missing out/{arch}/{part}.spdx.json.")
            layouts[(arch, part)] = layout
        for name, entry in entries.items():
            if entry.is_dir() and name not in parts:
                raise ReleaseError(f"Unexpected component in out/{arch}: {name}")
    return layouts, archive


def run():
    tag, commit = _environment()
    out = Path.cwd() / "out"
    layouts, archive = _layouts(out, tag)
    source = _sha256_file(archive)
    states = {(arch, part): _inspect(layouts[(arch, part)], part, arch, source, tag, commit)
              for arch in ARCHES for part in image_lock.COMPONENTS}
    index_root = out / "index"
    _need(not index_root.exists() and not index_root.is_symlink(), "out/index already exists.")
    index_root.mkdir()
    locked = {}
    for part in image_lock.COMPONENTS:
        part_directory = index_root / part
        blobs = part_directory / "blobs" / "sha256"
        blobs.mkdir(parents=True)
        manifests, platforms = [], {}
        for platform in image_lock.PLATFORMS:
            state = states[(PLATFORM_ARCH[platform], part)]
            for path in state["paths"]:
                destination = blobs / path.name
                if not destination.exists():
                    os.link(path, destination)
            manifests.extend((state["descriptor"], state["provenance"]))
            platforms[platform] = {"manifest": state["descriptor"]["digest"],
                                   "config": state["config"]}
        index_bytes = json.dumps({"schemaVersion": 2, "mediaType": OCI_INDEX,
                                  "manifests": manifests},
                                 separators=(",", ":")).encode("utf-8")
        (part_directory / "oci-layout").write_bytes(b'{"imageLayoutVersion":"1.0.0"}')
        (part_directory / "index.json").write_bytes(index_bytes)
        locked[part] = {"repository": f"ghcr.io/qbattersby/heritage-{part}",
                        "index": "sha256:" + sha256(index_bytes).hexdigest(),
                        "platforms": platforms}
    document = {
        "schema_version": image_lock.SCHEMA_VERSION, "tag": tag, "commit": commit,
        "archive": {"name": archive.name, "sha256": source}, "images": locked,
    }
    data = json.dumps(document, indent=2).encode("utf-8")
    image_lock.load(data, sha256(data).hexdigest(), source)
    (out / f"heritage-{tag}-images.json").write_bytes(data)
    return document


def load_lock():
    """Read and validate the release lock against the source archive and env."""
    tag, commit = _environment()
    out = Path.cwd() / "out"
    archive, lock = out / f"heritage-{tag}.tar.gz", out / f"heritage-{tag}-images.json"
    _need(archive.is_file() and not archive.is_symlink(), "Missing source archive.")
    _need(lock.is_file() and not lock.is_symlink(), "Missing image lock.")
    source, data = _sha256_file(archive), lock.read_bytes()
    document = image_lock.load(data, sha256(data).hexdigest(), source)
    _need(document["tag"] == tag and document["commit"] == commit,
          "Image lock does not match GITHUB_REF_NAME and GITHUB_SHA.")
    if (out / "index").is_dir():
        for part in image_lock.COMPONENTS:
            raw = (out / "index" / part / "index.json").read_bytes()
            _need(document["images"][part]["index"] == "sha256:" + sha256(raw).hexdigest(),
                  f"Image lock index does not match {part} index.json.")
    return document


def main():
    try:
        _need(len(sys.argv) == 1, "release_oci.py takes no arguments.")
        run()
    except (ValueError, OSError) as error:
        raise SystemExit(str(error)) from None


if __name__ == "__main__":
    main()
