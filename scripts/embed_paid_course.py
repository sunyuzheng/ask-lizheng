"""Offline by default. A separate, explicit approval is required to send lesson windows to Builder."""
from __future__ import annotations

import argparse
import asyncio
import json
import os
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from scripts import experiment_guard as guard
from scripts.prepare_paid_course import ROOT, external
from server import paid_course as course, semantic
from server.retrieval import search_module


def plan(source, cache):
    source, cache = external(source), external(cache)
    course.checked(source.stat().st_size <= course.MAX)
    data = json.loads(source.read_bytes())
    course.checked(set(data) == {"version", "course", "lessons"})
    docs = list(course.documents(data, search_module(ROOT / "data/context").Document))
    course.checked(0 < len(docs) <= 5000)
    texts = [text for _, _, text in course.inputs(docs)]
    hashes = [semantic.sha256(text.encode()) for text in texts]
    known, missing = {}, {}
    for key, text in zip(hashes, texts):
        path = external(cache / (key + ".json"))
        if path.is_file():
            row = json.loads(path.read_bytes())
            course.checked(set(row) == {"sha256", "values"} and row["sha256"] == key)
            semantic.normalized_vector(row["values"])
            known[key] = row
        else:
            missing[key] = text
    review = dict(destination=semantic.EMBEDDINGS_URL, model=semantic.EMBEDDING_MODEL, dimensions=semantic.DIMENSIONS,
                  private_input="full lesson windows", windows=len(hashes), new_windows=len(missing),
                  requests=(len(missing) + semantic.MAX_BATCH - 1) // semantic.MAX_BATCH,
                  input_bytes=sum(len(v.encode()) for v in missing.values()))
    return hashes, known, missing, review, guard.digest([review, list(missing)])


async def fill(client, token, cache, missing, known):
    guard.require_guarded(client)
    keys = list(missing)
    for start in range(0, len(keys), semantic.MAX_BATCH):
        batch = keys[start:start + semantic.MAX_BATCH]
        vectors, _ = await semantic.request_embeddings(client, token, [missing[k] for k in batch], timeout=45)
        for key, vector in zip(batch, vectors, strict=True):
            row = {"sha256": key, "values": list(vector)}
            guard.private_json(external(cache / (key + ".json")), row)
            known[key] = row


async def main(args):
    cache = external(args.directory) / "course-vectors" / f"{semantic.EMBEDDING_MODEL}-{semantic.DIMENSIONS}"
    keys, known, missing, review, digest = plan(args.source, cache)
    print(json.dumps(dict(review=review, approval_sha256=digest, dry_run=not args.execute)))
    if not args.execute:
        return
    course.checked(args.approved_sha == digest)
    if missing:
        experiment = guard.execution(args, ["private-course-index"])
        token = os.environ.get("AI_BUILDER_TOKEN", "")
        async with guard.paid_client(experiment, token, "private-course-index") as client:
            await fill(client, token, cache, missing, known)
    guard.private_json(external(cache / "sidecar.json"), dict(
        model=semantic.EMBEDDING_MODEL, dimensions=semantic.DIMENSIONS, rows=[known[key] for key in keys]))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source", type=Path)
    parser.add_argument("directory", type=Path)
    parser.add_argument("--approved-sha")
    guard.add_paid_args(parser)
    os.umask(0o077)
    try:
        asyncio.run(main(parser.parse_args()))
    except Exception:
        sys.exit("Stopped. Verify the private paths, approved scope and experiment budget. Reuse completed windows.")
