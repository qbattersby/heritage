"""Build Heritage on a local Docker engine. No registry writes or checkout mounts."""
from hashlib import sha256
import json
import os
from pathlib import Path
import re
import shutil
from subprocess import DEVNULL, check_output, run
import tarfile
import tempfile

from release import ROOT, workspace

COMPONENTS = {
    "db": ("Dockerfile", None),
    "backup": ("backup.Dockerfile", None),
    "api": ("apps/heirloom-api/Dockerfile", "runtime"),
    "migrate": ("apps/heirloom-api/Dockerfile", "migrate"),
    "app": ("apps/heirloom-app/Dockerfile", "runtime"),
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


def build(files, archive, *, rebuild=''):
    version = sha256(archive).hexdigest()
    command = builder()
    with tempfile.TemporaryDirectory(prefix='heritage-build-') as directory:
        root = Path(directory)
        work = root / 'context'
        workspace(work, files, archive)
        ids = {}
        for part, (recipe, stage) in COMPONENTS.items():
            if rebuild or not inspect(part, version):
                print(f"Building Heritage {part} locally…", flush=True)
                args = command + ["--file", recipe, "--tag", tag(part, version, rebuild),
                                  "--label", f"org.heritage.source={version}",
                                  "--label", f"org.heritage.component={part}"]
                if rebuild:
                    # A fresh tag and label bind this receipt to this build, even
                    # when another instance uses the same source on this host.
                    args += ["--no-cache", "--label", f"org.heritage.rebuild={rebuild}"]
                if stage:
                    args += ["--target", stage]
                with tempfile.TemporaryFile() as stream:
                    with tarfile.open(fileobj=stream, mode="w:gz", compresslevel=1) as tar:
                        for f in sorted(work.rglob('*')):
                            if not f.is_file():
                                continue
                            name = f.relative_to(work).as_posix()
                            if part == 'db' and name not in ('Dockerfile', 'init-db.sh'):
                                continue
                            if part == 'backup' and name not in ('backup.Dockerfile', 'backup_service.py',
                                                                   'archives.py', 'release.py', 'heritage-source.tar.gz'):
                                continue
                            tar.add(f, arcname=name, recursive=False)
                    stream.seek(0)
                    run(args + ["-"], stdin=stream, check=True)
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
