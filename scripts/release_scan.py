"""Install pinned release tools and scan local Heritage images fail-closed."""
from datetime import datetime, timedelta, timezone
import hashlib
import hmac
import json
import os
from pathlib import Path, PurePosixPath
import platform
import re
import shutil
import ssl
import subprocess
import sys
import tarfile
import tempfile
import urllib.request

sys.path.insert(0, str(Path(__file__).resolve().parent))
from images import COMPONENTS
import pulled_images
from release import ROOT

PINS = {
    "trivy": {"version": "0.77.0", "base": "https://github.com/aquasecurity/trivy/releases/download/v0.77.0/", "assets": {
        "amd64": ("trivy_0.77.0_Linux-64bit.tar.gz", "c9504e6ff8184b91e8e7266c84ad8538f76347f1e5488e07cb083855883cd9a6"),
        "arm64": ("trivy_0.77.0_Linux-ARM64.tar.gz", "fd74c0251b136a68532f1cdbe38c3a52c2da1b4f11b0b81f643babfbc36ca595")}},
    "crane": {"version": "0.22.1", "base": "https://github.com/google/go-containerregistry/releases/download/v0.22.1/", "assets": {
        "amd64": ("go-containerregistry_Linux_x86_64.tar.gz", "0ab7a1d6932a213aed964ce97666c3077fe691c8606413674a8b3e0b9ec4cda0"),
        "arm64": ("go-containerregistry_Linux_arm64.tar.gz", "898c0cff975f898a33e8c4580bdafb0e7c02c7faa33374e946762f97c4ab7110")}},
}
ARCHES = {"amd64": "amd64", "x86_64": "amd64", "linux/amd64": "amd64",
          "arm64": "arm64", "aarch64": "arm64", "linux/arm64": "arm64"}
BUILD_PARTS = frozenset(("app", "api", "migrate"))
ALLOWED_SEVERITIES = frozenset(("UNKNOWN", "LOW", "MEDIUM"))
HEX64 = re.compile(r"[0-9a-f]{64}")
DIGEST = re.compile(r"sha256:[0-9a-f]{64}")


def _require(condition, message):
    if not condition:
        raise SystemExit(message)


def _isolated_env():
    return {key: value for key, value in os.environ.items()
            if not key.upper().startswith("TRIVY_")}


def _trivy_binary():
    trivy = shutil.which("trivy")
    _require(isinstance(trivy, str) and trivy,
             "Install the pinned Trivy binary before scanning.")
    return os.path.abspath(trivy)


class _HTTPSOnly(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        _require(newurl.startswith("https://"), "Refusing a non-HTTPS redirect.")
        return super().redirect_request(req, fp, code, msg, headers, newurl)


def install(tool):
    """Install one pinned tool binary into RUNNER_TEMP/bin and GITHUB_PATH."""
    _require(tool in PINS, "Usage: python3 scripts/release_scan.py trivy|crane")
    runner_temp = os.environ.get("RUNNER_TEMP", "")
    github_path = os.environ.get("GITHUB_PATH", "")
    _require(os.path.isabs(runner_temp) and os.path.isdir(runner_temp) and os.path.isabs(github_path),
             "RUNNER_TEMP and GITHUB_PATH must be absolute.")
    arch = {"x86_64": "amd64", "amd64": "amd64", "aarch64": "arm64", "arm64": "arm64"}.get(platform.machine().lower())
    _require(arch is not None, "Unsupported runner architecture.")
    pin = PINS[tool]
    asset, expected = pin["assets"][arch]
    url = pin["base"] + asset
    _require(url.startswith("https://"), "Refusing a non-HTTPS download URL.")
    bin_dir = Path(runner_temp) / "bin"
    target = bin_dir / tool
    _require(not bin_dir.is_symlink() and not target.is_symlink(), "Refusing a linked tool path.")
    bin_dir.mkdir(mode=0o755, exist_ok=True)
    _require(bin_dir.is_dir(), "RUNNER_TEMP/bin must be a directory.")
    with tempfile.TemporaryDirectory(dir=runner_temp) as directory:
        archive = Path(directory) / asset
        opener = urllib.request.build_opener(
            urllib.request.HTTPSHandler(context=ssl.create_default_context()), _HTTPSOnly())
        request = urllib.request.Request(url, headers={"User-Agent": "heritage-release-scan/1"})
        try:
            with opener.open(request, timeout=180) as response, open(archive, "wb") as stream:
                shutil.copyfileobj(response, stream)
            digest = hashlib.sha256(archive.read_bytes()).hexdigest()
        except OSError:
            raise SystemExit("Could not download the pinned release tool.") from None
        _require(hmac.compare_digest(digest, expected), f"Checksum mismatch for {asset}.")
        with tarfile.open(archive, mode="r:gz") as tar:
            members = [member for member in tar.getmembers() if member.name.removeprefix("./") == tool]
            _require(len(members) == 1 and members[0].isfile(), f"Expected one regular {tool} binary.")
            source = tar.extractfile(members[0])
            _require(source is not None, f"Could not read the pinned {tool} binary.")
            with source, open(target, "wb") as stream:
                shutil.copyfileobj(source, stream)
        os.chmod(target, 0o755)
    _require(target.stat().st_size > 0, "The installed tool binary is empty.")
    try:
        with open(github_path, "a", encoding="utf-8") as stream:
            stream.write(str(bin_dir) + "\n")
    except OSError:
        raise SystemExit("Could not append to GITHUB_PATH.") from None
    print(f"Installed {tool} v{pin['version']} for linux/{arch} in {bin_dir}")
    return target


def _reject_errors(container, message):
    for key, value in container.items():
        if isinstance(key, str) and "error" in key.lower() and value:
            raise SystemExit(message)


def _check_findings(report):
    _require(isinstance(report, dict), "Invalid Trivy report.")
    _reject_errors(report, "Trivy report contains an error indicator.")
    _require(report.get("SchemaVersion") == 2, "Unsupported Trivy report schema version.")
    results = report.get("Results")
    if results is None:
        results = []
    _require(isinstance(results, list), "Invalid Trivy results.")
    for result in results:
        _require(isinstance(result, dict), "Invalid Trivy result.")
        _reject_errors(result, "Trivy result contains an error indicator.")
        secrets = result.get("Secrets")
        _require(secrets is None or isinstance(secrets, list), "Invalid Trivy secrets.")
        _require(not secrets, "Trivy found secrets.")
        vulnerabilities = result.get("Vulnerabilities")
        if vulnerabilities is None:
            vulnerabilities = []
        _require(isinstance(vulnerabilities, list), "Invalid Trivy vulnerabilities.")
        for item in vulnerabilities:
            _require(isinstance(item, dict), "Invalid Trivy vulnerability.")
            severity = item.get("Severity")
            _require(isinstance(severity, str) and severity.upper() in ALLOWED_SEVERITIES,
                     "Trivy found high, critical, or invalid vulnerability severity.")
    return results


def check_report(report, image_id, arch):
    """Validate an image Trivy JSON report offline, raising SystemExit on failure."""
    results = _check_findings(report)
    _require(report.get("ArtifactType") == "container_image", "Trivy report is not a container image.")
    metadata = report.get("Metadata")
    _require(isinstance(metadata, dict), "Trivy report has no image metadata.")
    _require(metadata.get("ImageID") == image_id, "Trivy report image ID does not match.")
    os_info = metadata.get("OS")
    _require(isinstance(os_info, dict) and isinstance(os_info.get("Family"), str) and os_info["Family"],
             "Trivy report did not identify the image OS.")
    config = metadata.get("ImageConfig")
    _require(isinstance(config, dict) and config.get("os") == "linux" and config.get("architecture") == arch,
             "Trivy report image configuration does not match.")
    os_packages = 0
    for result in results:
        if result.get("Class") == "os-pkgs":
            packages = result.get("Packages")
            _require(isinstance(packages, list), "Invalid OS package list.")
            os_packages += len(packages)
    _require(os_packages, "Trivy report has no OS packages.")
    return report


def _fresh_db(cache):
    metadata_path = cache / "db" / "metadata.json"
    _require((cache / "db" / "trivy.db").is_file() and metadata_path.is_file(),
             "Trivy did not create a fresh vulnerability database.")
    try:
        updated = json.loads(metadata_path.read_text(encoding="utf-8")).get("UpdatedAt")
    except (OSError, ValueError, AttributeError):
        raise SystemExit("Trivy database metadata is invalid.") from None
    _require(isinstance(updated, str) and updated, "Trivy database metadata has no update time.")
    text = updated.strip()
    if text.endswith("Z"):
        text = text[:-1] + "+00:00"
    text = re.sub(r"\.(\d{6})\d+", r".\1", text)
    try:
        stamp = datetime.fromisoformat(text)
    except ValueError:
        raise SystemExit("Trivy database update time is invalid.") from None
    if stamp.tzinfo is None:
        stamp = stamp.replace(tzinfo=timezone.utc)
    _require(timedelta(0) <= datetime.now(timezone.utc) - stamp <= timedelta(hours=48), "Trivy database is stale.")


def _run(command, label, cwd=None, env=None):
    try:
        subprocess.run(command, check=True, capture_output=True, cwd=cwd, env=env)
    except (OSError, subprocess.SubprocessError):
        raise SystemExit(f"{label} failed.") from None


def _load_json(path, message):
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        raise SystemExit(message) from None


def _write_snapshot(directory, files):
    for name, data in files.items():
        _require(isinstance(name, str) and isinstance(data, (bytes, bytearray)),
                 "Invalid release source snapshot entry.")
        relative = PurePosixPath(name)
        _require(str(relative) == name and relative.parts and not relative.is_absolute()
                 and ".." not in relative.parts,
                 "Unsafe path in the release source snapshot.")
        target = directory.joinpath(*relative.parts)
        parent = directory
        for part in relative.parts[:-1]:
            parent = parent / part
            _require(not parent.is_symlink(), "Refusing a linked release source path.")
            if not parent.exists():
                parent.mkdir(mode=0o700)
            _require(parent.is_dir() and not parent.is_symlink(),
                     "Invalid release source directory.")
        _require(not target.is_symlink() and not target.exists(),
                 "Duplicate or linked release source file.")
        target.write_bytes(bytes(data))
        target.chmod(0o644)


def scan_source(files):
    """Fail closed on secrets in the uncompressed release source snapshot."""
    _require(isinstance(files, dict) and files, "The release source snapshot is empty.")
    trivy = _trivy_binary()
    env = _isolated_env()
    with tempfile.TemporaryDirectory(prefix="heritage-release-source-") as directory:
        temp = Path(os.path.abspath(directory))
        work = temp / "work"
        work.mkdir(mode=0o700)
        source = temp / "source"
        source.mkdir(mode=0o700)
        _write_snapshot(source, files)
        cache = temp / "cache"
        cache.mkdir(mode=0o700)
        _run([trivy, "fs", "--quiet", "--disable-telemetry", "--cache-dir", str(cache),
              "--scanners", "secret", "--exit-code", "1", str(source)],
             "Trivy release source secret scan", cwd=str(work), env=env)
    print("Scanned release source snapshot: no secrets.")


def _verify_info(info, part, arch, manifest_digest):
    _require(isinstance(info, dict), "Invalid local image inspection.")
    image_id = info.get("Id")
    _require(isinstance(image_id, str) and DIGEST.fullmatch(image_id), "Invalid local image ID.")
    _require(info.get("Os") == "linux" and info.get("Architecture") == arch, "Local image platform does not match.")
    config = info.get("Config")
    labels = config.get("Labels") if isinstance(config, dict) else None
    _require(isinstance(labels, dict) and labels.get("org.heritage.component") == part, "Wrong Heritage component.")
    source = labels.get("org.heritage.source")
    _require(isinstance(source, str) and HEX64.fullmatch(source), "Invalid Heritage source label.")
    descriptor = info.get("Descriptor")
    descriptor_digest = descriptor.get("digest") if isinstance(descriptor, dict) else None
    return image_id, source, image_id == manifest_digest or descriptor_digest == manifest_digest


def _validate_spdx(document):
    _require(isinstance(document, dict) and isinstance(document.get("spdxVersion"), str)
             and document["spdxVersion"].startswith("SPDX-"), "Invalid SPDX document.")
    packages = document.get("packages")
    _require(isinstance(packages, list) and packages, "The SPDX document has no packages.")
    package_ids = set()
    for package in packages:
        _require(isinstance(package, dict) and isinstance(package.get("SPDXID"), str) and package["SPDXID"]
                 and isinstance(package.get("name"), str) and package["name"], "Invalid SPDX package.")
        _require(package["SPDXID"] not in package_ids, "Duplicate SPDX package ID.")
        package_ids.add(package["SPDXID"])
    files = document.get("files")
    if files is None:
        files = []
    _require(isinstance(files, list), "Invalid SPDX files.")
    file_ids = set()
    for item in files:
        _require(isinstance(item, dict) and isinstance(item.get("SPDXID"), str) and item["SPDXID"],
                 "Invalid SPDX file.")
        _require(item["SPDXID"] not in file_ids and item["SPDXID"] not in package_ids,
                 "Duplicate SPDX file ID.")
        file_ids.add(item["SPDXID"])
    relationships = document.get("relationships")
    if relationships is None:
        relationships = []
    _require(isinstance(relationships, list), "Invalid SPDX relationships.")
    known = package_ids | file_ids | {"SPDXRef-DOCUMENT"}
    for relationship in relationships:
        _require(isinstance(relationship, dict)
                 and all(isinstance(relationship.get(key), str) and relationship[key]
                         for key in ("spdxElementId", "relationshipType", "relatedSpdxElement")),
                 "Invalid SPDX relationship.")
        _require(relationship["spdxElementId"] in known and relationship["relatedSpdxElement"] in known,
                 "Dangling SPDX relationship.")
    describes = document.get("documentDescribes")
    if describes is not None:
        _require(isinstance(describes, list)
                 and all(isinstance(item, str) and item in known for item in describes),
                 "Invalid SPDX documentDescribes.")
    return package_ids


def _npm_packages(report):
    records = []
    seen = set()
    for result in _check_findings(report):
        packages = result.get("Packages")
        if packages is None:
            continue
        _require(isinstance(packages, list), "Invalid lockfile package list.")
        for package in packages:
            _require(isinstance(package, dict), "Invalid lockfile package.")
            identifier = package.get("Identifier")
            purl = identifier.get("PURL") if isinstance(identifier, dict) else package.get("PURL")
            if not (isinstance(purl, str) and purl.startswith("pkg:npm/")):
                continue
            name = package.get("Name")
            version = package.get("Version") or ""
            _require(isinstance(name, str) and name and isinstance(version, str), "Invalid npm package record.")
            key = (name, version, purl)
            if key not in seen:
                seen.add(key)
                records.append(key)
    _require(records, "The pnpm lockfile scan found no npm packages.")
    return records


def _merge_build(document, records):
    package_ids = _validate_spdx(document)
    relationships = document.get("relationships")
    if relationships is None:
        relationships = []
        document["relationships"] = relationships
    main_ids = [item["relatedSpdxElement"] for item in relationships
                if item["spdxElementId"] == "SPDXRef-DOCUMENT"
                and item["relationshipType"] == "DESCRIBES"
                and item["relatedSpdxElement"] in package_ids]
    describes = document.get("documentDescribes")
    if isinstance(describes, list):
        main_ids.extend(item for item in describes if item in package_ids)
    _require(main_ids, "The image SBOM has no main package.")
    main = main_ids[0]
    packages = document["packages"]
    used_ids = set(package_ids)
    used_ids.update(item["SPDXID"] for item in (document.get("files") or []))
    number = 1
    for name, version, purl in records:
        while f"SPDXRef-Build-{number}" in used_ids:
            number += 1
        build_id = f"SPDXRef-Build-{number}"
        used_ids.add(build_id)
        package_ids.add(build_id)
        packages.append({
            "name": name,
            "SPDXID": build_id,
            "versionInfo": version,
            "downloadLocation": "NOASSERTION",
            "filesAnalyzed": False,
            "licenseConcluded": "NOASSERTION",
            "licenseDeclared": "NOASSERTION",
            "externalRefs": [{
                "referenceCategory": "PACKAGE-MANAGER",
                "referenceType": "purl",
                "referenceLocator": purl,
            }],
        })
        relationships.append({
            "spdxElementId": build_id,
            "relationshipType": "BUILD_DEPENDENCY_OF",
            "relatedSpdxElement": main,
        })
        number += 1
    _validate_spdx(document)
    return document


def scan(part, arch, ref, workspace, manifest_digest, config_digest):
    """Scan one local Docker tag and write out/{arch}/{part}.spdx.json."""
    _require(isinstance(part, str) and part in COMPONENTS, "Unknown Heritage component.")
    arch = ARCHES.get(arch.lower()) if isinstance(arch, str) else None
    _require(arch is not None, "Unsupported architecture.")
    _require(all(isinstance(value, str) and DIGEST.fullmatch(value)
                 for value in (manifest_digest, config_digest)), "Invalid image digests.")
    _require(isinstance(ref, str) and ref and "://" not in ref and "@" not in ref
             and not ref.startswith("-") and not any(ch.isspace() for ch in ref),
             "scan requires a local Docker tag.")
    workspace = Path(workspace)
    lock_bytes = b""
    if part in BUILD_PARTS:
        lock = workspace / "pnpm-lock.yaml"
        _require(lock.is_file() and not lock.is_symlink(), "The workspace is missing its pnpm lockfile.")
        lock_bytes = lock.read_bytes()
        _require(lock_bytes, "The pnpm lockfile is empty.")
    trivy = _trivy_binary()
    env = _isolated_env()
    import release_build
    info = pulled_images._inspect(ref)
    _require(info is not None, "The local Heritage image is missing.")
    release_build.verify_local(info, manifest_digest, config_digest)
    local_id, source, observed_manifest = _verify_info(info, part, arch, manifest_digest)
    allowed_ids = {config_digest}
    if observed_manifest:
        allowed_ids.add(manifest_digest)
    with tempfile.TemporaryDirectory(prefix="heritage-release-scan-") as directory:
        temp = Path(os.path.abspath(directory))
        work = temp / "work"
        work.mkdir(mode=0o700)
        cache = temp / "cache"
        cache.mkdir(mode=0o700)
        image = [trivy, "image", "--quiet", "--disable-telemetry", "--image-src", "docker",
                 "--cache-dir", str(cache)]
        report_path = temp / "report.json"
        _run([*image, "--scanners", "vuln,secret", "--list-all-pkgs", "--exit-code", "0",
              "--format", "json", "--output", str(report_path), ref], f"Trivy scan of {part}",
             cwd=str(work), env=env)
        _fresh_db(cache)
        report = _load_json(report_path, "Trivy did not produce a valid JSON scan report.")
        metadata = report.get("Metadata") if isinstance(report, dict) else None
        reported_id = metadata.get("ImageID") if isinstance(metadata, dict) else None
        _require(isinstance(reported_id, str) and reported_id in allowed_ids,
                 "Trivy report image ID is not an allowed local image digest.")
        check_report(report, reported_id, arch)
        sbom_path = temp / "image.spdx.json"
        _run([*image, "--scanners", "vuln", "--format", "spdx-json", "--output", str(sbom_path), ref],
             f"Trivy image SBOM for {part}", cwd=str(work), env=env)
        document = _load_json(sbom_path, "Trivy did not produce a valid JSON SBOM.")
        _validate_spdx(document)
        if part in BUILD_PARTS:
            lock_dir = temp / "lock"
            lock_dir.mkdir(mode=0o700)
            (lock_dir / "pnpm-lock.yaml").write_bytes(lock_bytes)
            lock_report_path = temp / "lock.json"
            _run([trivy, "fs", "--quiet", "--disable-telemetry", "--cache-dir", str(cache),
                  "--scanners", "vuln,secret", "--list-all-pkgs", "--include-dev-deps",
                  "--exit-code", "0", "--format", "json", "--output", str(lock_report_path),
                  str(lock_dir)], f"Trivy pnpm lockfile scan for {part}", cwd=str(work), env=env)
            _merge_build(document, _npm_packages(
                _load_json(lock_report_path, "Trivy did not produce a valid pnpm lockfile report.")))
        final = pulled_images._inspect(ref)
        _require(final is not None, "The local Heritage image changed during scanning.")
        release_build.verify_local(final, manifest_digest, config_digest)
        final_id, final_source, final_manifest = _verify_info(final, part, arch, manifest_digest)
        _require(final_id == local_id and final_source == source and final_manifest == observed_manifest,
                 "The local Heritage image changed during scanning.")
        out_dir = Path(ROOT) / "out" / arch
        out_dir.mkdir(parents=True, exist_ok=True, mode=0o755)
        destination = out_dir / f"{part}.spdx.json"
        _require(not destination.is_symlink(), "Refusing a linked SBOM output file.")
        payload = (json.dumps(document, indent=2) + "\n").encode("utf-8")
        _require(payload, "The merged SBOM is empty.")
        destination.write_bytes(payload)
        _require(destination.is_file() and destination.stat().st_size > 0, "The SBOM output is empty.")
        print(f"Scanned {part} ({arch}): no blocking findings. SBOM: {destination}")
        return destination


def main(argv=None):
    arguments = sys.argv[1:] if argv is None else list(argv)
    if len(arguments) != 1 or arguments[0] not in PINS:
        raise SystemExit("Usage: python3 scripts/release_scan.py trivy|crane")
    install(arguments[0])


if __name__ == "__main__":
    main()
