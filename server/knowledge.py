"""Bounded local navigation. Only indexed originals can become answer evidence."""
from __future__ import annotations

import json
import re
from collections import Counter
from dataclasses import dataclass
from urllib.parse import urlparse

from .current_facts import HISTORICAL, WORK_REQUEST, normalize, occurrences, scheduling_only
from .semantic import MIN_SIMILARITY
from .retrieval import Passage, TIMESTAMP, is_yuzheng_basis, timed_label, timed_url

COMPARE = re.compile(r"这几年|这些年|以来|变化|演变|现在还建议|改变.{0,6}(?:看法|观点)|(?:以前|当时|过去|当年).{0,25}(?:现在|今天)|still recommend|changed your", re.I)
DECISION = re.compile(r"选择|纠结|建议|该不该|要不要|适合|如何|怎么办|怎么|风险|取舍|转行|转型|还是|值得|should i", re.I)


def count_hint(question):
    """Approximate counts in a work search, only alongside the same counted noun."""
    match = re.search(r"(?:几|数|上)([百千万])(?:多)?(?:个|条|份|场|件|封|次)?([a-zA-Z]*[\u4e00-\u9fff]{2})",
                      re.sub(r"\s+", "", question))
    if not match:
        return None
    unit, noun = match.groups()
    digits = {"百": 2, "千": 3, "万": 4}[unit]
    return re.compile(rf"(?<![0-9])(?:[1-9][0-9]{{{digits}}}|[一二两三四五六七八九几数上1-9]{unit})"
                      rf"(?:多|余|来)?(?:个|条|份|场|件|封|次)?{re.escape(noun)}", re.I)


def count_score(question, title):
    # Different clips of the same exchange can share the exact quantity and noun.
    for kind in (r"为什么|原因", r"什么人|谁|哪些人", r"怎么|如何|办法|方法"):
        if re.search(kind, question):
            return 6 if re.search(kind, title) else 3
    return 3


def matches_route(text, groups):
    # All groups are required. At least two must have distinct, disjoint cues:
    # “怎么学会” contains both “怎么学” and “学会” but overlaps on the same 学.
    hits = [[(term, m.start(), m.end()) for term in group
             if (m := next(occurrences(text, term), None))] for group in groups]
    return all(hits) and any(a != b and (end <= left or right <= start)
                             for i, group in enumerate(hits) for a, start, end in group
                             for other in hits[i+1:] for b, left, right in other)


def catalogue(root, name):
    path = root / f"catalog/{name}.json"
    if not path.exists():  # Earlier packs
        return []
    data = json.loads(path.read_text())
    if data.get("schema_version") != 1:
        raise ValueError(f"Unknown {name} catalogue")
    return data[name]


def link(edition):
    parsed = urlparse(edition["url"])
    host = parsed.hostname
    if parsed.scheme != "https" or parsed.username or parsed.password:
        return None
    label = {"www.xiaoyuzhoufm.com": "小宇宙", "www.youtube.com": "YouTube",
             "www.superlinear.academy": "社区伴读" if edition["kind"] == "companion" else "社区回放",
             "chineseradioseattle.com": "电台录音"}.get(host)
    if not label or edition["kind"] == "clip":
        return None
    if edition["access"] == "members-only":
        label += " 会员"
    return {"url": edition["url"], "platform": label, "title": edition["title"]}


class Knowledge:
    def __init__(self):
        self.editions = {}
        self.claims = []

    def bind(self, ix):
        self.editions.clear()
        self.claims.clear()
        for group in catalogue(ix.root, "works"):
            links = [item for e in group["editions"] if (item := link(e))]
            for e in group["editions"]:
                self.editions[e["url"]] = [item for item in links if item["url"] != e["url"]][:3]
        for route in catalogue(ix.root, "claims"):
            points = []
            for point in route["points"]:
                anchor = point["anchor"]
                for i in ix.store.at_path(point["path"]):
                    d = ix.documents[i]
                    if (d.id != point["document_id"] or d.source_id != point["source_id"]
                            or d.source_snapshot_sha256 != point["sha256"] or not point["sha256"]
                            or d.source_url.split("&t=")[0] != point["url"] or d.published_at != point["published_at"]
                            or not is_yuzheng_basis(d) or d.license != "CC-BY-4.0" or d.rights_scope != "first-party"
                            or d.content_status != "current" or point["speaker_id"] != "yuzheng"
                            or d.text.count(anchor) != 1):
                        continue
                    stamps = list(TIMESTAMP.finditer(d.text, 0, d.text.index(anchor)))
                    stamp = stamps[-1] if stamps else None
                    if timed_label(stamp) == point["timecode"]:
                        points.append((i, anchor, stamp.start() if stamp else None, d.published_at))
                    break
                else:
                    raise ValueError("Unbound claim source " + point["document_id"])
            if len(points) != len(route["points"]):
                raise ValueError("Unbound claim timecode " + route["id"])
            self.claims.append((route["id"], route["match"], sorted(points, key=lambda p: p[-1])))

    def editions_for(self, sources):
        return {s["id"]: rows for s in sources if (rows := self.editions.get(s["url"].split("&t=")[0]))}

    def anchors(self, ix, question):
        text = normalize(question)
        across = bool(COMPARE.search(text))
        years = set(re.findall(r"(?<!\d)20\d\d(?!\d)", text))
        if (WORK_REQUEST.search(text) or (not across and re.search(r"以前|当年|那时候|过去|旧版", text))
                or re.search(r"吃|菜谱|过敏|养殖|食用", text) and "龙虾" in text):
            return []
        found = []
        for topic, groups, points in self.claims:
            if not matches_route(text, groups):
                continue
            if years:
                points = [p for p in points if p[-1][:4] in years or (across and "现在" in text and p == points[-1])]
            compare = across and len(points) > 1
            for i, anchor, start, _ in ([points[0], points[-1]] if compare else points[-1:]):
                d = ix.documents[i]
                stamp = TIMESTAMP.match(d.text, start) if start is not None else None
                excerpt, _, _ = ix._excerpt(d, [anchor.lower()], {anchor.lower(): 1})
                if anchor not in excerpt:
                    continue
                p = ix.passage(i, d, "", timed_url(d, stamp) or d.source_url, excerpt, timed_label(stamp))
                p.evidence.update(claim_route=topic, claim_anchor=anchor, timeline=compare)
                found.append(p)
            if len(found) >= 2:
                break
        return found


@dataclass(frozen=True)
class Facet:
    name: str
    question: str
    cue: str
    evidence: str

    def covered(self, p):
        return not p.discovery and re.search(self.evidence, p.evidence.get("excerpt", ""), re.I)


# Search templates have no user text. Match conditions against original excerpts,
# never speaker names, titles, model summaries or the navigation description.
FACETS = (
    Facet("runway", "创业 现金 家庭负担 风险承受力", "养家|房贷|家庭|孩子|存款|裸辞|生活费|现金流",
          "家庭负担|风险承受|生活费|现金储备|养家|房贷|现金流"),
    Facet("career", "大厂 DS 数据科学家 转型 职业", r"数据科学|数据分析师|(?<![a-z])ds(?![a-z])|data scientis",
          r"数据科学|数据分析师|data scientis|(?<![a-z])ds(?![a-z])"),
    Facet("demand", "创业 做产品 真实需求 付费 用户 验证", "创业|做.{0,6}产品|单干|副业|做生意|创业者|付费用户",
          r"(?:需求|用户|客户).{0,40}(?:付费|验证|愿意付|买单|定价)|(?:验证|买单|付费|定价).{0,40}(?:需求|用户|客户)"),
    Facet("skill", "学 AI 教程 学会 迁移 独立交付", "教程|学会|自学|学习|补课|零基础|没学过",
          "迁移|独立完成|撤掉帮助|换任务|独立交付|真学会"),
)


def decision_facets(text):
    if not DECISION.search(text) or not re.search(
            r"创业|辞职|裸辞|转行|转岗|转型|工作|离职|跳槽|换岗|做.{0,6}产品|副业|做生意|单干|职场|职业", text):
        return []
    matched = [f for f in FACETS if re.search(f.cue, text, re.I)]
    return matched if len(matched) >= 2 else []


# One additional candidate at most. A task must match the subject of a worked
# example, not just a publisher, product prefix, access tier or the word "项目".
TASK = re.compile(r"怎么|如何|怎样|能不能|有没有|帮我|我要|我想|我需要|能否|想做|实操|实战|how (?:to|do|can)", re.I)
EXAMPLE_TITLE = re.compile(r"(?:^|[·｜|：:【\s])(?:项目|案例|实战|实例|示例|实操|教程|演示)\s*[\d一二三四五六七八九十]*\s*[】｜|：:、.\-]\s*")
MEDIA = (("图像", "图片", "照片"), ("网页", "页面"), ("音频", "录音"))
GENERIC = frozenset("ai 项目 实战 案例 教程 模块 示例 使用 怎么 如何 一个 这个 我的 自己 有没有 需要 可以 进行".split())


def promote_example(query, terms, briefs, eligible, ranked, semantic, segments):
    """Keep the leading general result. Reuse the normal source checks and family caps."""
    if not TASK.search(query) or WORK_REQUEST.search(query) or HISTORICAL.search(query):
        return ranked
    topics = {t for t in terms if len(t) > 1 and t not in GENERIC}
    for synonyms in MEDIA:
        if topics.intersection(synonyms):
            topics.update(synonyms)
    if not topics:
        return ranked
    # Scan brief titles only. Use the best semantically ranked window when
    # available, and fall back to fused lexical results without remote calls.
    nearby = {c["docindex"]: c for c in (semantic or [])[:192] if c["score"] >= MIN_SIMILARITY}
    existing = {i: score for score, i in ranked[:96]}
    choice, best = None, 0
    for i in dict.fromkeys([*nearby, *existing]):
        if i not in eligible:
            continue
        title = briefs[i].title.casefold()
        marker = EXAMPLE_TITLE.search(title)
        if not marker:
            continue
        subject = title[marker.end():]
        overlap = sum(t in subject for t in topics)
        if overlap and overlap > best:
            choice, best = i, overlap
    if choice is None or any(briefs[i].family == briefs[choice].family for _, i in ranked[:2]):
        return ranked
    if choice not in existing:
        offset = nearby[choice].get("segment")
        if type(offset) is int and offset >= 0:
            segments[choice] = offset
    ordered = [row for row in ranked if row[1] != choice]
    ordered.insert(1, (existing.get(choice, 0), choice))
    return ordered


def work(p):
    return p.evidence.get("work_id") or p.evidence.get("source_family") or p.source["url"].split("&t=")[0]


def arrange(passages, limit, diversify):
    # Only promote distinct works near the top. Keep deeper windows and any
    # explicitly requested speakers, and never discard separate catalogue facts.
    first, other, seen = [], [], Counter()
    for p in passages:
        key = work(p)
        # Facet and direct searches can independently choose the same lesson.
        if seen[key] and p.source.get("text_access") == "excerpt-only":
            continue
        if diversify and seen[key] >= 3 and not p.evidence.get("supplement"):
            continue
        if (diversify and key not in seen and len(first) < 3) or p.evidence.get("supplement") or p.evidence.get("facet"):
            first.append(p)
        else:
            other.append(p)
        seen[key] += 1
    result = (first + other)[:limit]
    totals = Counter(map(work, result))
    groups = {}
    out = []
    for n, p in enumerate(result, 1):
        sid = f"S{n}"
        evidence = {**p.evidence, "id": sid}
        if totals[work(p)] > 1:
            evidence["work_group"] = groups.setdefault(work(p), f"W{len(groups)+1}")
        out.append(Passage({**p.source, "id": sid}, evidence, p.discovery))
    return out


def retrieve_with_coverage(ix, question, context, history, limit, semantic, intent):
    if limit <= 0:
        return []
    query = ix.retrieval_query(question, history)
    named = ix.participant_entities(query)
    pool = ix._ranked(question, context, history, max(limit, 6), semantic, intent)
    if named:
        return arrange(pool, limit, False)
    pinned = [p for p in pool if p.evidence.get("supplement")]
    if intent != "find" and scheduling_only(query, context, pinned):
        return arrange(pinned, limit, False)
    anchors = ix.knowledge.anchors(ix, query)
    docs = {p.evidence.get("document_id") for p in anchors}
    remaining = [p for p in pool if not p.evidence.get("supplement") and p.evidence.get("document_id") not in docs]
    front = pinned + anchors
    if intent != "find" and not WORK_REQUEST.search(query) and not pinned and len(front) < limit:
        attempts = 0
        facets = decision_facets(query + " " + context)
        for facet in facets:
            if attempts >= 2 or len(front) >= limit:
                break
            if any(facet.covered(p) for p in (front + remaining)[:min(limit, 5)]):
                continue
            attempts += 1
            candidates = ix.knowledge.anchors(ix, facet.question)
            if not any(facet.covered(p) for p in candidates):
                candidates += ix._ranked(facet.question, "", [], 6, [], intent)
            for p in candidates:
                if (not facet.covered(p) or p.evidence.get("fact_subject")
                        or any(work(p) == work(f) for f in front)):
                    continue
                front.append(Passage(p.source, {**p.evidence, "facet": facet.name}, False))
                remaining = [q for q in remaining if q.evidence.get("document_id") != p.evidence.get("document_id")]
                break
    return arrange(front + remaining, limit, True)


def lesson_window(ix, passage, terms, semantic):
    """Choose one contiguous, licensed quotation across chunks of the same authored lesson.

    The title is repeated on every chunk. It can identify a lesson but not the best
    500 characters within it. Prefer local clusters of distinct question terms.
    """
    from .retrieval import plain_text
    old = ix.documents[passage.evidence["docindex"]]
    if not terms or not is_yuzheng_basis(old) or old.rights_scope != "publisher-authorized-course-text":
        return passage
    ranked = {r["docindex"]: r["score"] for r in (semantic or [])}
    best, choice = 0, None
    for i in ix.store.at_path(old.path)[:12]:
        d = ix.documents[i]
        if (d.source_id != old.source_id or d.source_url != old.source_url or d.license != old.license
                or d.rights_scope != old.rights_scope or d.content_status != old.content_status
                or d.source_visibility != old.source_visibility or d.text_access != "public"
                or not is_yuzheng_basis(d) or d.source_type != "course-lesson"):
            continue
        body = plain_text(d.text)
        lowered = body.lower()
        # Quantize candidate centres to bound work even for very common terms.
        centres = {m.start() // 25 * 25 for t in terms for m in re.finditer(re.escape(t), lowered)}
        for pos in sorted(centres)[:150]:
            start = min(max(0, pos-220), max(0, len(body)-498))
            part = lowered[start:start+498]
            relevance = sum(w for t, w in terms.items() if t in part)
            local = sum(w for t, w in terms.items() if t in lowered[max(pos-85,0):pos+85])
            value = (relevance + .45 * local) * (1 + ranked.get(i, 0) * .35)
            if value > best:
                excerpt = ("…" if start else "") + body[start:start+498] + ("…" if len(body)>start+498 else "")
                choice = (i, d, excerpt)
                best = value
    if choice is None:
        return passage
    i, d, excerpt = choice
    return ix.passage(i, d, passage.source["id"], d.source_url, excerpt)
