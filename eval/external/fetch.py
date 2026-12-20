"""Downloads the pinned third-party evaluation data and verifies SHA-256. Standard library only.

    python eval/external/fetch.py

Files land in eval/.external-data/<id>/ (git-ignored). A file whose hash differs is deleted.
"""

from __future__ import annotations

import hashlib
import json
import shutil
import sys
import urllib.request
from pathlib import Path

HERE = Path(__file__).resolve().parent
DATA = HERE.parent / ".external-data"
# A copy kept in the repository (see eval/datasets/NOTICE.md). Used before downloading anything.
KEPT = HERE.parent / "datasets"


def sha256(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        for block in iter(lambda: f.read(1 << 20), b""):
            h.update(block)
    return h.hexdigest()


def main() -> int:
    manifest = json.loads((HERE / "manifest.json").read_text(encoding="utf-8"))
    for ds in manifest["datasets"]:
        folder = DATA / ds["id"]
        folder.mkdir(parents=True, exist_ok=True)
        for f in ds["files"]:
            target = folder / f["local"]
            if target.exists() and sha256(target) == f["sha256"]:
                print(f"ok      {ds['id']}/{f['local']}")
                continue
            kept = KEPT / ds["id"] / f["local"]
            if kept.exists() and sha256(kept) == f["sha256"]:
                shutil.copyfile(kept, target)
                print(f"copied  {ds['id']}/{f['local']} from eval/datasets (hash checked)")
                continue
            url = f.get("url") or f"https://huggingface.co/datasets/{ds['repo']}/resolve/{ds['revision']}/{f['remote']}"
            print(f"fetch   {url}")
            urllib.request.urlretrieve(url, target)
            if sha256(target) != f["sha256"]:
                target.unlink()
                print(f"HASH MISMATCH, deleted {target}", file=sys.stderr)
                return 1
            print(f"ok      {ds['id']}/{f['local']}")
        # The license text travels with the data.
        readme = folder / "README.md"
        if not readme.exists() and "huggingface.co" in ds["url"]:
            urllib.request.urlretrieve(f"https://huggingface.co/datasets/{ds['repo']}/raw/{ds['revision']}/README.md", readme)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
