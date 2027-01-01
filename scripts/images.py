"""Build Heritage on a local Docker engine. No registry writes or checkout mounts."""
from contextlib import contextmanager
from hashlib import sha256
import json
import os
from pathlib import Path
import re
import shutil
import secrets
import sys
from subprocess import DEVNULL, check_output, run
import tarfile
import tempfile

from release import ARCHIVE, ROOT, workspace

COMPONENTS = {
    "db": ("Dockerfile", None),
    "backup": ("backup.Dockerfile", None),
    "api": ("apps/heirloom-api/Dockerfile", "runtime"),
    "migrate": ("apps/heirloom-api/Dockerfile", "migrate"),
    "app": ("apps/heirloom-app/Dockerfile", "runtime"),
}

CONTEXT_FILES = {
    "db": frozenset(("Dockerfile", "init-db.sh")),
    "backup": frozenset(("backup.Dockerfile", "backup_service.py", "archives.py", "release.py", ARCHIVE)),
}
OCI_LABELS = {
    "source": "org.opencontainers.image.source",
    "revision": "org.opencontainers.image.revision",
    "version": "org.opencontainers.image.version",
}


def docker(*args):
    return check_output(["docker", *args], text=True).strip()


def local_engine():
    if not shutil.which("docker"):
        raise SystemExit("Install Docker with Compose v2 and BuildKit first.")
    context = docker("context", "show")
    endpoint = os.environ.get("DOCKER_HOST") if not os.environ.get("DOCKER_CONTEXT") else None
    endpoint = endpoint or docker("context", "inspect", context, "--format", "{{.Endpoints.docker.Host}}")
    if not endpoint.startswith(("unix://", "npipe://")):
        raise SystemExit("Select a local Docker engine. Run this installer on the computer hosting Heritage.")
    def minimum(release, required, label):
        match = re.match(r'v?(\d+)\.(\d+)', release)
        if not match or tuple(map(int, match.groups())) < required:
            raise SystemExit(f"Use {label} {required[0]}.{required[1]} or newer.")
    minimum(docker("version", "--format", "{{.Server.Version}}"), (28, 0), "Docker Engine")
    minimum(docker("compose", "version", "--short"), (2, 24), "Docker Compose")
    return context, endpoint


def builder():
    context, endpoint = local_engine()
    if run(["docker", "buildx", "version"], stdout=DEVNULL, stderr=DEVNULL).returncode == 0:
        return ["docker", "buildx", "build", "--load"]
    # Homebrew's docker and compose packages can omit Buildx. Colima carries
    # it in the VM. Only send our allowlisted build context, never a host path.
    profile = "default" if context == "colima" else context.removeprefix("colima-")
    if (context.startswith("colima") and re.fullmatch(r"[a-zA-Z0-9_.-]+", profile)
            and endpoint.endswith(f"/.colima/{profile}/docker.sock") and shutil.which("colima")):
        ssh = ["colima", "-p", profile, "ssh", "--", "docker"]
        if check_output(ssh + ["info", "--format", "{{.ID}}"], text=True).strip() == docker("info", "--format", "{{.ID}}"):
            return ssh + ["buildx", "build", "--load"]
    raise SystemExit("Docker Buildx is required. Install the Buildx CLI plugin for this engine.")


def build_tag(version, rebuild=''):
    if not (isinstance(version, str) and re.fullmatch('[a-f0-9]{64}', version)
            and isinstance(rebuild, str) and re.fullmatch('(?:[a-f0-9]{32})?', rebuild)):
        raise SystemExit("Invalid image receipt.")
    return version[:20] + ('-' + rebuild if rebuild else '')


def tag(part, version, rebuild=''):
    return f"local/heritage-{part}:{build_tag(version, rebuild)}"


def inspect(part, version, rebuild=''):
    out = run(["docker", "image", "inspect", tag(part, version, rebuild)],
              capture_output=True, text=True)
    if out.returncode:
        return None
    data = json.loads(out.stdout)[0]
    labels = data["Config"].get("Labels") or {}
    if (labels.get("org.heritage.source") != version or labels.get("org.heritage.component") != part
            or labels.get("org.heritage.rebuild", "") != rebuild):
        raise SystemExit(f"Unexpected local {part} image. Check the Docker context and see ./heritage rebuild --help.")
    return data["Id"]


@contextmanager
def installation_builder(command):
    """Discard only the build cache created for this installation."""
    # The Docker driver keeps intermediate compilers, caches and dependencies
    # indefinitely. Use one temporary builder across all five image targets.
    prefix = command[:-2]  # docker buildx (possibly inside the Colima VM)
    name = 'heritage-' + secrets.token_hex(12)
    image = 'moby/buildkit@sha256:806a47f64ca083ba5729962932a9a5221cce2caf09948e20e671161835091f0c'
    run([*prefix, 'create', '--driver', 'docker-container', '--name', name,
         '--driver-opt', 'image=' + image], check=True, stdout=DEVNULL)
    try:
        yield [*command, '--builder', name]
    finally:
        cleanup = run([*prefix, 'rm', name])
        if cleanup.returncode:
            print(f'Could not remove the temporary builder {name}. Check Docker Buildx.', file=sys.stderr)


def _oci_arguments(metadata):
    if metadata is None:
        return []
    if not isinstance(metadata, dict):
        raise ValueError("OCI metadata must be a mapping.")
    if set(metadata) - set(OCI_LABELS):
        raise ValueError("Supported OCI metadata is source, revision and version.")
    args = []
    for key, label in OCI_LABELS.items():
        value = metadata.get(key)
        if value is None:
            continue
        if not isinstance(value, str) or not value or any(ch in value for ch in '\r\n\0'):
            raise ValueError(f"Invalid OCI {key} metadata.")
        args += ["--label", f"{label}={value}"]
    return args


def build_arguments(part, version, *, rebuild='', oci=None):
    """Return the Buildx arguments for one component recipe and receipt."""
    if part not in COMPONENTS:
        raise ValueError(f"Unknown Heritage component: {part}")
    recipe, stage = COMPONENTS[part]
    args = ["--file", recipe, "--tag", tag(part, version, rebuild),
            "--label", f"org.heritage.source={version}",
            "--label", f"org.heritage.component={part}"]
    if rebuild:
        # A fresh tag and label bind this receipt to this build, even
        # when another instance uses the same source on this host.
        args += ["--no-cache", "--label", f"org.heritage.rebuild={rebuild}"]
    args += _oci_arguments(oci)
    if stage:
        args += ["--target", stage]
    return args


@contextmanager
def context_stream(folder, part):
    """Yield a gzipped tar of the approved workspace filtered for one component."""
    if part not in COMPONENTS:
        raise ValueError(f"Unknown Heritage component: {part}")
    allowed = CONTEXT_FILES.get(part)
    root = Path(folder)
    with tempfile.TemporaryFile() as stream:
        with tarfile.open(fileobj=stream, mode="w:gz", compresslevel=1) as tar:
            for f in sorted(root.rglob('*')):
                if not f.is_file() or f.is_symlink():
                    continue
                name = f.relative_to(root).as_posix()
                if allowed is not None and name not in allowed:
                    continue
                tar.add(f, arcname=name, recursive=False)
        stream.seek(0)
        yield stream


def build_component(command, folder, part, version, *, rebuild='', oci=None):
    """Send one filtered component context to a Buildx build command."""
    args = command + build_arguments(part, version, rebuild=rebuild, oci=oci)
    with context_stream(folder, part) as stream:
        run(args + ["-"], stdin=stream, check=True)


def build(files, archive, *, rebuild=''):
    version = sha256(archive).hexdigest()
    command = builder()
    if not rebuild:
        existing = {part: inspect(part, version) for part in COMPONENTS}
        if all(existing.values()):
            return {"version": version, "images": existing}
    with installation_builder(command) as command, tempfile.TemporaryDirectory(prefix='heritage-build-') as directory:
        root = Path(directory)
        work = root / 'context'
        workspace(work, files, archive)
        ids = {}
        for part in COMPONENTS:
            if rebuild or not inspect(part, version):
                print(f"Building Heritage {part} locally…", flush=True)
                build_component(command, work, part, version, rebuild=rebuild)
            ids[part] = inspect(part, version, rebuild)
            if not ids[part]:
                raise SystemExit(f"Image is missing after building {part}")
    receipt = {"version": version, "images": ids}
    if rebuild:
        receipt["rebuild"] = rebuild
    return receipt


def verify(receipt):
    if not isinstance(receipt.get('images'), dict) or set(receipt['images']) != set(COMPONENTS):
        raise SystemExit("Incomplete image receipt.")
    for part, expected in receipt["images"].items():
        if (not isinstance(expected, str) or not re.fullmatch(r"sha256:[a-f0-9]{64}", expected)
                or inspect(part, receipt["version"], receipt.get("rebuild", "")) != expected):
            raise SystemExit(f"The {part} image is missing or different. Check the Docker context and see ./heritage rebuild --help.")
