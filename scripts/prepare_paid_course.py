"""Validate a private, owner-selected JSON export. Local only, never uploads or embeds."""
import argparse
import json
import os
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from server import paid_course as course
from server.retrieval import search_module


def external(path):
    resolved = Path(path).expanduser().resolve()
    if resolved.is_relative_to(ROOT) or any((p / ".git").exists() for p in [resolved, *resolved.parents]):
        raise ValueError("use a private non-repository path")
    return resolved


def prepare(source, output=None, embeddings=None):
    source = external(source)
    course.checked(source.stat().st_size <= course.MAX)
    data = json.loads(source.read_bytes())
    course.checked(set(data) == {"version", "course", "lessons"})
    docs = list(course.documents(data, search_module(ROOT / "data/context").Document))
    course.checked(0 < len(docs) <= 5000)
    if embeddings is not None:
        sidecar = external(embeddings)
        course.checked(sidecar.stat().st_size <= course.MAX)
        data["embeddings"] = course.encode_vectors(docs, json.loads(sidecar.read_bytes()))
    encoded = json.dumps(data, ensure_ascii=False, separators=(",", ":"), sort_keys=True, allow_nan=False).encode()
    manifest, parts = course.partition(encoded)
    if output is not None:
        target = external(external(output) / "courses" / manifest["revision"])
        target.mkdir(mode=0o700, parents=True, exist_ok=False)
        for n, part in enumerate(parts):
            (target / f"{n}.bin").write_bytes(part)
        # Publish the manifest last. No consumer sees an incomplete local set.
        (target / "manifest.json").write_bytes(json.dumps(manifest, separators=(",", ":")).encode())
    return {"lessons": len(data["lessons"]), "windows": len(docs), "bytes": len(encoded),
            "parts": len(parts), "semantic": "embeddings" in data, "written_locally": output is not None}


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source")
    parser.add_argument("--embeddings", help="Optional private sidecar matching the public embedding model, dimensions and input hashes")
    parser.add_argument("--output", help="External private directory. Omit for a dry run.")
    args = parser.parse_args()
    os.umask(0o077)
    try:
        print(json.dumps(prepare(args.source, args.output, args.embeddings)))
    except Exception:
        sys.exit("Course preparation failed. Check the private export, paths, revision and vector binding.")
