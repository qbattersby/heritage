"""Package the public place index for the standalone research server."""
import argparse
from pathlib import Path
import shutil

ROOT = Path(__file__).resolve().parents[1]
SOURCE = ROOT / "application/apps/heritage-app/src/components/tree2d/places"
TARGET = ROOT / "mcp/places"
FILES = ("geography.ts", "gazetteer.bin", "README.md")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--check", action="store_true", help="check equality without writing")
    check = parser.parse_args().check
    if TARGET.is_symlink() or SOURCE.is_symlink():
        raise SystemExit("Expected the local place directories")
    if not check:
        TARGET.mkdir(exist_ok=True)
    for name in FILES:
        src, dest = SOURCE / name, TARGET / name
        if not src.is_file() or src.is_symlink() or dest.is_symlink():
            raise SystemExit("Expected a regular public file for " + name)
        if not check:
            shutil.copyfile(src, dest)
        if not dest.is_file() or src.read_bytes() != dest.read_bytes():
            raise SystemExit("Run python3 scripts/sync-places.py and review " + name)
    print("Browser and standalone MCP place files agree.")


if __name__ == "__main__":
    main()
