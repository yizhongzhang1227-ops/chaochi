"""Install the public model files declared in models.json. No network use with --check."""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import sys
import tempfile
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from urllib.parse import urlsplit
from urllib.request import Request, urlopen

ROOT = Path(__file__).resolve().parent
MODEL_DIR = ROOT / "models"
BLOCK = 256 * 1024
NAMES = (
    "body.onnx",
    "head.onnx",
    "crowd.onnx",
    "nwpu-nae.onnx",
    "sha-nae.onnx",
    "shb-mae.onnx",
    "qnrf-mae.onnx",
    "points.safetensors",
    "sparse.npy",
    "patch.npz",
    "motion.npz",
    "motion-empty.npz",
    "still.npz",
    "still-empty.npz",
    "overhead.safetensors",
    "scene.safetensors",
    "presence.npz",
    "angle.npz",
    "detail.npz",
    "detail-nwpu.safetensors",
    "detail-qnrf.safetensors",
    "material.safetensors",
)


def manifest():
    models = json.loads((ROOT / "models.json").read_text(encoding="utf-8"))
    if set(models) != set(NAMES):
        raise ValueError("Expected known model filenames in models.json")
    return models


def valid(path: Path, spec: dict) -> bool:
    if not path.is_file() or path.stat().st_size != spec["size"]:
        return False
    with path.open("rb") as stream:
        digest = hashlib.file_digest(stream, "sha256")
    return digest.hexdigest() == spec["sha256"]


def download_one(dest: Path, spec: dict, url: str):
    if urlsplit(url).scheme != "https":
        raise ValueError("Model source requires HTTPS")
    request = Request(url, headers={"User-Agent": "Chaochi-model-setup/5.1"})
    with tempfile.TemporaryDirectory(prefix=".download-", dir=dest.parent) as tmp:
        stage = Path(tmp) / "weights"
        with urlopen(request, timeout=90) as src, stage.open("xb") as out:
            if urlsplit(src.geturl()).scheme != "https":
                raise ValueError("Expected an HTTPS response")
            while chunk := src.read(BLOCK):
                if out.tell() + len(chunk) > spec["size"]:
                    raise ValueError("Unexpected file size")
                out.write(chunk)
        if not valid(stage, spec):
            raise ValueError("Model size or SHA-256 mismatch")
        if dest.exists() or dest.is_symlink():
            if valid(dest, spec):
                return
            raise FileExistsError("Destination changed during download")
        os.replace(stage, dest)


def prepare(name, spec, *, check=False, folder=MODEL_DIR):
    dest = folder / name
    if valid(dest, spec):
        print(f"OK       {name}", flush=True)
        return True
    if dest.exists() or dest.is_symlink():
        print(f"Invalid  {name} — move it aside before retrying.", file=sys.stderr)
        return False
    if check or not spec.get("urls"):
        print(f"Missing  {name} — see README.md", file=sys.stderr)
        return False
    folder.mkdir(exist_ok=True, parents=True)
    print(f"Fetching {name}  ({spec['size'] / 1e6:.1f} MB)", flush=True)
    for url in spec["urls"]:
        try:
            download_one(dest, spec, url)
        except (OSError, ValueError, EOFError) as exc:
            print(
                f"{name}: {type(exc).__name__} from {urlsplit(url).hostname}",
                file=sys.stderr,
            )
        else:
            print(f"Verified {name}", flush=True)
            return True
    print(
        f"Failed   {name}. See models.json for manual download and checksums.",
        file=sys.stderr,
    )
    return False


def main():
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--check", action="store_true", help="Verify locally without downloading")
    ap.add_argument("--full", action="store_true", help="Also require the separately licensed research assets")
    args = ap.parse_args()
    models = manifest()
    selected = [name for name in NAMES if args.full or models[name].get("urls")]
    with ThreadPoolExecutor(max_workers=3) as pool:
        results = list(pool.map(lambda name: prepare(name, models[name], check=args.check), selected))
    return 0 if all(results) else 1


if __name__ == "__main__":
    sys.exit(main())
