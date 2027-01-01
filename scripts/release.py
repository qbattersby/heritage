"""Make the installer and the source download from one reviewed list of files."""
from hashlib import sha256
import gzip
from io import BytesIO
from pathlib import Path, PurePosixPath
import re
import tarfile

ROOT = Path(__file__).resolve().parent.parent
FILES = "release-files.txt"
ARCHIVE = "heritage-source.tar.gz"
PRIVATE = {".env", ".git", ".build", ".local", "node_modules", "private", "backups", "data",
           "sessions", "credentials", ".ssh", ".aws", "dist", "coverage", "vault", "__pycache__"}
SENSITIVE = re.compile(r"(?:\.env(?:\..*)?|.*\.(?:pem|p12|key|kdbx|sqlite\d*|db|log|ged|gedcom|dump|heirloom|heritage|tar|gz|zip|bak))$", re.I)


def checked(name):
    path = PurePosixPath(name)
    if (not path.parts or path.is_absolute() or '..' in path.parts or str(path) != name or
            set(path.parts) & PRIVATE or SENSITIVE.match(path.name) or
            not re.fullmatch(r'[A-Za-z0-9_./+@-]+', name)):
        raise SystemExit(f"Unsafe path in {FILES}: {name}")
    here = ROOT
    for part in path.parts:
        here = here / part
        if here.is_symlink():
            raise SystemExit(f"Cannot release a link: {name}")
    if not here.is_file() or here.stat().st_nlink != 1:
        raise SystemExit(f"Expected an ordinary, single-link file: {name}")
    return here.read_bytes()


def snapshot():
    manifest = checked(FILES)
    names = manifest.decode().splitlines()
    if names != sorted(set(names)) or not {"heritage", FILES, "LICENSE", "compose.yaml",
                                           "scripts/heritage.py", "scripts/release.py", "README.md", "SECURITY.md",
                                           "NOTICES.md", "scripts/backup_service.py", "deploy/backup.Dockerfile"}.issubset(names):
        raise SystemExit(f"Invalid or incomplete {FILES}. Use a clean checkout.")
    return {n: manifest if n == FILES else checked(n) for n in names}


def source(files):
    buf = BytesIO()
    with gzip.GzipFile(fileobj=buf, mode='wb', mtime=0, compresslevel=6) as out:
        with tarfile.open(fileobj=out, mode='w|', format=tarfile.PAX_FORMAT) as tar:
            for name, data in sorted(files.items()):
                item = tarfile.TarInfo('heritage/' + name)
                item.size = len(data)
                item.mode = 0o755 if name in ('heritage', 'deploy/init-db.sh') else 0o644
                tar.addfile(item, BytesIO(data))
    return buf.getvalue()


def workspace(folder, files, archive):
    # A Docker build never sees the checkout, .git, local configuration or backups.
    folder.mkdir(mode=0o700, parents=True, exist_ok=False)
    for name, data in files.items():
        if not name.startswith('application/'):
            continue
        path = folder / name[len('application/'):]
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(data)
        path.chmod(0o644)
    for name in ('init-db.sh', 'Dockerfile'):
        (folder / name).write_bytes(files['deploy/' + name])
        (folder / name).chmod(0o644)
    for directory in folder.rglob('*'):
        if directory.is_dir():
            directory.chmod(0o755)
    for name in ('deploy/backup.Dockerfile', 'scripts/backup_service.py', 'scripts/archives.py', 'scripts/release.py'):
        (folder / Path(name).name).write_bytes(files[name])
        (folder / Path(name).name).chmod(0o644)
    (folder / ARCHIVE).write_bytes(archive)
    (folder / ARCHIVE).chmod(0o644)


if __name__ == '__main__':
    files = snapshot()
    archive = source(files)
    dest = ROOT / '.build'
    if dest.is_symlink():
        raise SystemExit("Refusing a linked build directory")
    dest.mkdir(mode=0o700, exist_ok=True)
    out = dest / ARCHIVE
    if out.is_symlink() or (out.exists() and out.stat().st_nlink != 1):
        raise SystemExit("Refusing a linked archive")
    out.write_bytes(archive)
    print(f'{len(files)} source files. SHA-256 {sha256(archive).hexdigest()}  {out.name}')
