"""Lizheng's own words on a question, found without any model.

The iPhone app in mainland China shows these instead of an answer (docs/ORIGINALS.md): no model reads
the question or chooses, orders or writes anything, and the question is neither sent on nor kept.
Only what he wrote or said himself is shown: his articles, posts and lessons, videos he speaks in
alone, and turns of a conversation a person checked are his. Turns matched to him by voice alone are
left out, because a guest's line is sometimes among them; so is anything written, translated or
summarised with an AI's help, and paid material.

Two searches meet. One asks which passages hold the question's words. The other asks which are about
the same thing: a word means what the passages holding it are about, so its direction is the average
of theirs, read from the vectors the index already keeps (server/semantic.py). That finds 辞职创业 in a
talk about leaving a company that never says 辞职, and unlike a query embedding it asks nobody.
"""
from __future__ import annotations

import heapq
import math
import re
from array import array

from .retrieval import (FLAG_DISCOVERY, FLAG_PAID, QUESTION_FILLERS, STOP_TERMS, TIMESTAMP, ordered_terms,
                        plain_text, timed_label)

HIS_WORDS = frozenset({"yuzheng-spoken-source", "yuzheng-published-text"})
HAN = re.compile(r"[\u3400-\u9fff]")
AI_HELPED = re.compile(r"ai-assist|ai-written|ai-translation|ai-synthesis")
# Course pages and comments are about signing up and about other people's posts.
LEFT_OUT = frozenset({"course-page", "community-comment", "profile-record"})
NOTICE = re.compile(r"报名|名额|截止|通知|开课|优惠|直播预告|招募|招聘|Main Community｜|Knowledge Bank｜|列表|指南|入口|更新：|第\d+轮更新|课程上线|模块上线"
                    r"|新课|new module|周报|内测|问问立正|新书上市|宣导片|卖点总结|课程合作|课程的规划|合作伙伴计划", re.I)
# Lines about the copy, not his: where it was posted and who may open the original.
ABOUT_THE_COPY = re.compile(r"^(?:>\s*)?(?:原文：.*发布于|会员课程\s*·|注（\d{4}年)|原始空间可能需要社区会员权限")
# Two characters across a word's edge (的天, 书有, 行吗) are rare in the texts and mean nothing.
GLUE = re.compile(r"[的了吗呢吧啊呀么是在和与就都也还要会能很太又把被让给您你我他她它们这那有没不从到对为以用上下个样可得]")
# Traditional characters in a talk of his mean captions a machine heard and no one corrected.
UNCORRECTED = re.compile(r"[個們說這對來時會沒國學還過見長問題麼樣實點為後從話開業發現經]")
SHOWN, EXCERPT, WHOLE, CONSIDERED = 5, 420, 2600, 60
# Passages that say what a word is about, and how near a passage must be to be shown (measured on
# December 2026's public questions, docs/ORIGINALS.md).
WITNESSES, NEAR = 60, .3


def question_terms(index, question: str) -> list[str]:
    text = QUESTION_FILLERS.sub(" ", index.topic_words(question))
    terms = [t for t in ordered_terms(index.search_module, text) if t not in STOP_TERMS and len(t) > 1]
    whole = [t for t in terms if t.isascii() or not GLUE.search(t)]
    return (whole or terms)[:24]


def his_words(doc) -> bool:
    return (doc.content_origin in HIS_WORDS and not AI_HELPED.search(doc.generation_method or "")
            and getattr(doc, "speaker_status", "") in ("", "reviewed-source-attribution")
            and str(doc.source_url).startswith("https://"))


def seconds(stamp: str) -> int:
    return sum(int(n) * m for n, m in zip(reversed(stamp.split(":")), (1, 60, 3600))) if stamp else 0


def joined(rows: list[tuple[str, str]]) -> str:
    """The lines as one text, a paragraph a line; …… where a conversation's other speakers were left out."""
    out = rows[0][0]
    for (_, before), (words, stamp) in zip(rows, rows[1:]):
        out += "\n" if not stamp else " …… " if seconds(stamp) - seconds(before) > 25 else " "
        out += words
    return re.sub(r"(?<=[，。！？、；：]) +", "", out)


def paragraphs(doc) -> list[tuple[str, str]]:
    """Each paragraph or caption line as plain words, with the time it was said; the title is the card's."""
    out, stamp = [], ""
    for block in re.split(r"\n\s*\n|\n(?=\[?\d\d:\d\d:\d\d)", doc.text):
        anchor = TIMESTAMP.search(block)
        stamp = timed_label(anchor) or stamp
        words = re.sub(r"\s+", " ", plain_text(TIMESTAMP.sub(" ", block))).strip()
        if words and words != doc.title and not ABOUT_THE_COPY.search(words):
            out.append((words, stamp))
    return out


def best_window(doc, terms: list[str], weights: dict[str, float]) -> tuple[float, str, str]:
    """The stretch of the original, about EXCERPT long, that says most of the question's words."""
    rows = paragraphs(doc)
    best = (-1.0, "", "")
    for start in range(len(rows)):
        size, end = 0, start
        while end < len(rows) and (size < EXCERPT * .6 or size + len(rows[end][0]) <= EXCERPT):
            size += len(rows[end][0]); end += 1
        said = joined(rows[start:end])
        lowered = said.lower()
        score = sum(weights[t] * (1 + .25 * min(lowered.count(t) - 1, 4)) for t in terms if t in lowered)
        if score > best[0] * 1.02:
            best = (score, said, rows[start][1])
        if end >= len(rows):
            break
    return best


def clip(text: str, terms: list[str]) -> str:
    """A long paragraph is cut at a sentence's edge, around the first of the question's words."""
    if len(text) <= EXCERPT * 1.3:
        return text
    lowered = text.lower()
    hit = min((lowered.find(t) for t in terms if t in lowered), default=0)
    starts = [0] + [m.end() for m in re.finditer(r"[。！？!?]\s*", text)]
    start = max((s for s in starts if s <= max(0, hit - 40)), default=0)
    ends = [m.end() for m in re.finditer(r"[。！？!?]", text) if start + EXCERPT * .6 <= m.end() <= start + EXCERPT * 1.3]
    end = ends[-1] if ends else min(len(text), start + EXCERPT)
    return ("…" if start else "") + text[start:end].strip() + ("" if ends or end == len(text) else "…")


def directions(index, semantic, terms: list[str], weights: dict[str, float]) -> tuple[array, float] | None:
    """What the question is about, as a direction among the passages, and where their middle lies on it."""
    if semantic is None or not semantic.ready or not terms:
        return None
    vectors, rows = semantic.vectors, semantic.document_indexes
    width = len(vectors) // len(rows)
    middle = getattr(semantic, "middle", None)
    if middle is None:
        middle = semantic.middle = array("f", (math.fsum(vectors[c::width]) / len(rows) for c in range(width)))
        semantic.first_row = {}
        for row, document in enumerate(rows):
            semantic.first_row.setdefault(document, row)
    about = [0.0] * width
    for term in terms:
        ids, counts, titles = index.store.postings(term)
        holds = dict(zip(ids, (min(count, 5) for count in counts)))
        for i in titles:
            holds[i] = holds.get(i, 0) + 4
        witnesses = [(n, semantic.first_row[i]) for i, n in heapq.nlargest(WITNESSES, holds.items(), key=lambda r: (r[1], -r[0])) if i in semantic.first_row]
        if not witnesses:
            continue
        held = sum(n for n, _ in witnesses)
        mean = [math.fsum(n * vectors[row * width + c] for n, row in witnesses) / held - middle[c] for c in range(width)]
        length = math.sqrt(math.sumprod(mean, mean)) or 1
        for c in range(width):
            about[c] += weights[term] * mean[c] / length
    length = math.sqrt(math.sumprod(about, about))
    if not length:
        return None
    direction = array("f", (value / length for value in about))
    return direction, math.sumprod(direction, middle)


def originals(index, semantic, question: str, limit: int = SHOWN) -> list[dict]:
    terms = question_terms(index, question)
    if not terms or not index.briefs:
        return []
    count, briefs = len(index.briefs), index.briefs
    body, title = {}, {}
    for term in terms:
        ids, counts, titles = index.store.postings(term)
        body[term], title[term] = dict(zip(ids, counts)), set(titles)
    known = [t for t in terms if body[t] or title[t]]
    weights = {t: math.log(1 + count / (1 + len(body[t].keys() | title[t]))) for t in known}
    total = sum(weights.values())
    if not total:
        return []
    def his(i):
        row = briefs[i]
        return (row.data_layer == "raw" and row.source_type not in LEFT_OUT and row.content_status == "current"
                and row.speaker_id in ("", "yuzheng") and not row.flags & (FLAG_PAID | FLAG_DISCOVERY))
    said = {i: sum(weights[t] * ((1.5 if i in title[t] else 0) + min(body[t].get(i, 0), 4) ** .5) for t in known)
            for i in set().union(*(body[t].keys() | title[t] for t in known)) if his(i)}
    near = {}
    aim = directions(index, semantic, known, weights)
    if aim:
        direction, middle = aim
        width = len(direction)
        for row, i in enumerate(semantic.document_indexes):
            if his(i):
                near[i] = max(near.get(i, -1), math.sumprod(direction, semantic.vectors[row * width:(row + 1) * width]) - middle)
    def top(scores):
        kept = []
        for i in heapq.nlargest(CONSIDERED * 5, scores, key=lambda i: (scores[i], -i)):
            if his_words(index.documents[i]):
                kept.append(i)
            if len(kept) == CONSIDERED:
                break
        return kept
    chinese, found = bool(HAN.search(question)), []
    for i in dict.fromkeys(top(said) + top(near)):
        doc = index.documents[i]
        score, text, stamp = best_window(doc, known, weights)
        if not text or (chinese and len(HAN.findall(text)) < len(text) * .2):
            continue
        lowered = text.lower()
        spoken = sum(weights[t] * min(lowered.count(t), 3) for t in known) / (3 * total)
        named = sum(weights[t] for t in known if i in title[t]) / total
        value = near.get(i, 0) + .3 * spoken + .15 * named
        if NOTICE.search(doc.title):
            value *= .4
        if len(UNCORRECTED.findall(text)) > len(text) * .03:
            value *= .7
        found.append((value, i, doc, text, stamp))
    found.sort(key=lambda r: (-r[0], r[1]))
    shown, families = [], set()
    for value, i, doc, text, stamp in found:
        if value < NEAR or len(shown) == limit:
            break
        if briefs[i].family in families:
            continue
        families.add(briefs[i].family)
        shown.append(card(doc, clip(text, known), stamp))
    return shown


def card(doc, excerpt: str, stamp: str) -> dict:
    """What a reader is given: the excerpt, the stretch around it, and where it comes from."""
    whole = joined(paragraphs(doc))
    url = doc.source_url
    if stamp and url.startswith("https://www.youtube.com/watch?v="):
        url = url.split("&t=", 1)[0] + f"&t={seconds(stamp)}s"
    # A lesson's page is for members: the excerpt is what is open.
    more = whole if doc.source_type != "course-lesson" and len(whole) > len(excerpt) * 1.2 else ""
    return {"title": doc.title, "date": (doc.original_published_at or doc.published_at or "")[:10], "source_type": doc.source_type,
            "url": url, "timecode": stamp, "excerpt": excerpt, "whole": more[:WHOLE] + ("…" if len(more) > WHOLE else "")}
