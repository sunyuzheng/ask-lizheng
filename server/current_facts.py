"""Exact fact lookups in the pinned Open Context release. General questions keep normal retrieval."""
from __future__ import annotations

import json
import re
import unicodedata
from dataclasses import dataclass
from pathlib import PurePosixPath
from urllib.parse import urlparse

from .query_context import uses_previous_question
from .retrieval import OPEN_LICENSES, Passage, is_yuzheng_basis, plain_text


# "entry" is where to go to get into something: the free community's address. It is a kind of its own because a
# question is matched to a subject's facts by kind. Filed under "access", it made "怎么加入 Stay Superlinear" a
# question the catalogue should answer about Stay's access and could not, and the reader was told the first-party
# material was insufficient (measured 2026-12-04).
FACETS = {"duration", "curriculum", "access", "path", "career", "education", "affiliation", "entry"}
# An entry line is never the whole answer. People call the courses and the membership by the community's name, so
# 课代表社区的会员怎么加入 names the free community and asks about something inside it; answered with the entry line
# alone it sent the reader to the wrong door. Such a fact is only placed first in ordinary retrieval, where the
# answer is written from everything found.
PINNED_ONLY = {"entry"}
PROFILE = {"career", "education", "affiliation"}
HISTORICAL = re.compile(r"旧版|老版|当时|那时|那时候|以前的|过去的|历史|曾经的|当年|原来.{0,4}版|公告|更新里|(?:20\d\d年|\d{1,2}月).{0,8}(?:版|课程|课表|会员|方案)|previous edition|old version", re.I)
LEGACY = re.compile(r"(?:去年|前年|以前|之前|当时|那时|过去|[0-9]{4}年)(?:就)?买|已购|买过|原有权限|老学员|老用户|已有权限|购买过|以前买的|之前买的|grandfathered", re.I)
PRESENT = re.compile(r"现在|目前|当前|如今|还在|仍在|现任|currently|still work", re.I)
# Asking for an edition and asking for the current facts are independent of the UI mode.
WORK_REQUEST = re.compile(r"哪[一几]?(?:期|篇|集|段)|(?:找|搜|以前|当年|之前|讲过|提到|发过|那[一几]?|看过|推荐).{0,24}(?:视频|文章|回放|访谈|播客|节目|原帖|原文)|(?:视频|文章|回放|访谈|播客|节目).{0,8}(?:里|中|说|讲|提到)|(?:find|locate).{0,20}(?:video|article|episode)", re.I)
FOLLOWUP = re.compile(r"^(?:多久|多长|多少|几节|几门|还含|包含什么|学什么|需要多长|要多久)")
# Applications and comparisons require reasoning beyond a catalogue sentence.
OPEN_QUESTION = re.compile(r"为什么|为何|觉得|认为|看法|观点|评价|启发|认同|值得|怎么看|怎么安排|如何安排|帮我|适合我|给我建议|怎么设计|如何设计|如何规划|怎么规划|适合|该不该|要不要|有必要|怎么选|如何选")
# A word that names a subject only where it stands alone. On this site 社区 said with no owner is his community:
# 加入社区要钱吗 got no entry line, while 开源社区, 我的社区, 付费社区, Reddit 社区 and 社区运营 are someone else's or
# another word. Alone means: it opens the question or follows punctuation or a joining verb, no Latin name stands in
# front of it, and what follows it does not continue the noun (measured 2026-12-05).
STANDS_AFTER_LATIN = re.compile(r"[a-z0-9]\s*$")
STANDS_BEFORE = re.compile(r"(?:^|[\s，,。.？?！!：:；;、（(「“\"'])$|(?:加入|进入|进|注册|去|到|在|上|回到)$")
STANDS_AS_HEAD = re.compile(r"$|[\s，,。.？?！!：:；;、）)」”\"'的里在是有要还现怎如能可需吗呢吧啊么收多入网免门限开注进到上]")


def normalize(value):
    return " ".join(unicodedata.normalize("NFKC", value).casefold().split())


def occurrences(text, term):
    term = normalize(term)
    # Bound Latin names and acronyms independently of the surrounding Chinese.
    left = r"(?<![a-z0-9])" if re.match("[a-z0-9]", term) else ""
    right = r"(?![a-z0-9])" if re.search("[a-z0-9]$", term) else ""
    return re.finditer(left + re.escape(term).replace(r"\ ", r"\s*") + right, text)


@dataclass
class Fact:
    subject: str
    aliases: tuple
    facet: str
    terms: tuple
    scope: str
    passage: Passage | None
    standalone: tuple = ()


@dataclass
class FactLookup:
    passages: list[Passage]
    gap: bool = False


class FactCatalog:
    def __init__(self, facts):
        self.facts = facts

    @classmethod
    def load(cls, index):
        path = index.root / "catalog/current-facts.json"
        if not path.is_file():
            return cls([])  # Releases before the fact catalogue are still readable.
        catalog = json.loads(path.read_bytes())
        if catalog.get("schema_version") != 1 or not isinstance(catalog.get("facts"), list):
            raise ValueError("Unsupported current facts catalogue")
        facts, seen = [], set()
        for row in catalog["facts"]:
            if not isinstance(row, dict) or not all(isinstance(row.get(k), str) and row[k].strip()
                                                   for k in ("id", "subject", "facet", "scope", "value")):
                raise ValueError("Invalid current fact")
            for k in ("aliases", "match_terms"):
                if not isinstance(row.get(k), list) or not all(isinstance(s, str) and s.strip() for s in row[k]):
                    raise ValueError("Invalid fact lookup terms")
            standalone = row.get("standalone_names", [])
            if not isinstance(standalone, list) or not all(isinstance(s, str) and s.strip() for s in standalone):
                raise ValueError("Invalid fact lookup terms")
            if row["id"] in seen or row["facet"] not in FACETS or row["scope"] not in {"current", "record", "legacy"}:
                raise ValueError("Invalid current fact identity or scope")
            seen.add(row["id"])
            passage = cls.bind(index, row)
            facts.append(Fact(row["subject"], tuple([row["subject"], *row["aliases"]]),
                              row["facet"], tuple(row["match_terms"]), row["scope"], passage, tuple(standalone)))
        return cls(facts)

    @staticmethod
    def bind(index, row):
        """Read only chunks at the declared indexed path. A missing anchor is a gap."""
        src = row.get("source")
        if not isinstance(src, dict) or not all(isinstance(src.get(k), str) for k in ("path", "url", "quote")):
            raise ValueError("Invalid current fact source")
        path = PurePosixPath(src["path"])
        if path.parts[:1] != ("corpus",) or ".." in path.parts or path.suffix != ".md" or str(path) != src["path"]:
            raise ValueError("Invalid public corpus path")
        excerpt = " ".join(src["quote"].split())
        if (not excerpt or excerpt != " ".join(row["value"].split()) or urlparse(src["url"]).scheme != "https"):
            return None
        for i in index.store.at_path(str(path)):
            doc = index.documents[i]
            if (doc.source_url != src["url"] or not is_yuzheng_basis(doc) or doc.content_origin != "yuzheng-published-text"
                    or doc.source_visibility != "public" or doc.text_access != "public" or doc.rights_scope != "first-party"
                    or doc.content_status != "current" or not doc.license or len(excerpt) > (2100 if doc.license in OPEN_LICENSES else 500)):
                continue
            if excerpt not in plain_text(doc.text):
                continue
            passage = index.passage(i, doc, "", src["url"], excerpt)
            reason = {"current": "可在官网核对这条现行说明", "legacy": "可核对老学员已购课程的适用范围",
                      "record": "可在原文核对这段经历"}[row["scope"]]
            passage.source["reason"] = passage.evidence["reason"] = reason
            passage.evidence["fact_subject"] = row["subject"]
            passage.evidence["fact_scope"] = row["scope"]
            passage.evidence["fact_id"] = row["id"]
            return passage
        return None

    def names_in(self, text):
        # A product's full name can contain another product's whole name.
        matches = {(m.start(), m.end(), f.subject) for f in self.facts for alias in f.aliases
                   for m in occurrences(text, alias)}
        matches |= {(m.start(), m.end(), f.subject) for f in self.facts for word in f.standalone
                    for m in occurrences(text, word)
                    if not STANDS_AFTER_LATIN.search(text[:m.start()]) and STANDS_BEFORE.search(text[:m.start()])
                    and STANDS_AS_HEAD.match(text, m.end())}
        return sorted((a, b, name) for a, b, name in matches
                      if not any(left <= a and b <= right and (a, b) != (left, right)
                                 for left, right, _ in matches))

    def lookup(self, question, history=None, *, intent="understand", context="", other_people=(),
               supplement=False) -> FactLookup | None:
        if not self.facts or other_people:
            return None
        text = normalize(question)
        # An earlier announcement can be the premise, not the question.
        latest = re.split(r"[，,。！？?；;]\s*(?:那|但|那么)?(?=现在|目前|如今|当前)", text)
        asks_now = len(latest) > 1 and not WORK_REQUEST.search(latest[-1]) and not HISTORICAL.search(latest[-1])
        if WORK_REQUEST.search(text) and not asks_now:
            return None
        if not supplement and (context.strip() or OPEN_QUESTION.search(text)):
            # Advice may use wider evidence. A missing named fact must still stop
            # an old announcement being used as a substitute for that fact.
            support = self.lookup(question, history, intent=intent, context=context, supplement=True)
            return support if support and support.gap else None
        recognized = [f for f in self.facts if (supplement or f.facet not in PINNED_ONLY)
                      and any(next(occurrences(text, term), None) for term in f.terms)]
        if supplement and re.search(r"适合|该不该|要不要|有必要|值得|怎么选|如何选", text):
            recognized.extend(f for f in self.facts if f.scope == "current" and
                              f.facet in {"curriculum", "duration", "path", "access"} and f not in recognized)
        if not recognized:
            return None
        names = self.names_in(text)
        subjects = {subject for _, _, subject in names}
        scope_text = text
        qualifier_text, qualifier_names = text, names
        if not subjects and history and (uses_previous_question(question, history) or FOLLOWUP.search(text)):
            last = history[-1]
            previous = last["question"] if isinstance(last, dict) else last.question
            qualifier_text = normalize(previous)
            qualifier_names = self.names_in(qualifier_text)
            subjects = {subject for _, _, subject in qualifier_names}
            if len(subjects) > 1 and not re.search(r"分别|各自|两门|都", text):
                return FactLookup([], gap=True)
            if (HISTORICAL.search(previous) or WORK_REQUEST.search(previous)) and not PRESENT.search(text):
                return None
            if not PRESENT.search(text) or LEGACY.search(previous):
                scope_text += " " + normalize(previous)
        if not subjects:
            return None
        candidates = [f for f in self.facts if f.subject in subjects]
        profile = any(f.facet in PROFILE for f in candidates)
        if profile and (re.search(r"嘉宾|采访|访谈|提到|我(?:的|在)|我和|和我|朋友", scope_text)
                        or any(re.match(r"[和与]", text[b:]) or text[:a].endswith(("和", "与"))
                               or (re.match(r"[，,:]", text[b:]) and not re.search(r"[你您]", text[b:]))
                               for a, b, _ in names)):
            return None
        # "当时买了，现在还能看吗" asks for continuing rights, not for the old advertisement.
        continuing = LEGACY.search(scope_text) and (PRESENT.search(text) or re.search(r"还能|还可以|还享有", text))
        if not profile and not continuing and not asks_now and (HISTORICAL.search(scope_text) or (supplement and HISTORICAL.search(context))):
            return None
        # A differently named edition or a specific point in a career cannot
        # inherit a record about the unsuffixed product or an undated past role.
        unbound_text = list(qualifier_text)
        for a, b, _ in qualifier_names:
            unbound_text[a:b] = " " * (b - a)
        unspecified_date = re.search(r"(?<![0-9])(?:19|20)\d{2}(?![0-9])", "".join(unbound_text))
        variant = any(re.match(r"\s*(?:v\d|pro\b|max\b|plus\b|lite\b|enterprise\b|[\w]{1,6}版)", qualifier_text[b:]) for _, b, _ in qualifier_names)
        if (unspecified_date and not continuing) or (not profile and variant):
            return FactLookup([], gap=True)
        eligible_legacy = LEGACY.search(scope_text) and not re.search(r"新购|新买|刚买|现在买|准备买", scope_text)
        matches = [f for f in recognized if f.subject in subjects and
                   (f.scope != "legacy" or eligible_legacy) and
                   (f.scope != "record" or not PRESENT.search(scope_text) or f.facet == "education")]
        if not matches and not {f.facet for f in recognized}.intersection(f.facet for f in candidates):
            return None
        if any(f.facet == "duration" for f in matches) and not re.search(r"权限|会员|有效|购买|保留|能看|能学", text):
            matches = [f for f in matches if f.facet != "access"]
        joined = re.split(r"以及|加上|\band\b|[和与、]", text)
        missing_subject = len(joined) > 1 and (
            bool(re.search(r"一共|合计|总计|总共|共多|加起来|总时长", text))
            or any(not self.names_in(part) and re.search(r"课程|课(?:程|共|分|要|需|要用|多|一起|[?？])", part)
                   for part in joined))
        represented = {f.subject for f in matches if f.passage}
        # A missing subject-specific record cannot silently shrink a comparison.
        if len(joined) > 1:
            missing_subject |= any(f.subject not in represented and f.facet in {m.facet for m in matches}
                                   for f in candidates)
        passages = []
        quoted_by_path = {}
        omitted = False
        for f in matches:
            if f.passage is not None:
                evidence = f.passage.evidence
                if evidence["license"] not in OPEN_LICENSES:
                    path = evidence["source_path"]
                    used = quoted_by_path.get(path, 0) + len(evidence["excerpt"])
                    if used > 500:
                        omitted = True
                        continue
                    quoted_by_path[path] = used
                sid = f"S{len(passages) + 1}"
                # The words the question used for this subject, when they are not its own name: an
                # answer placed beside other material has to be told that they mean the same thing.
                asked = next((qualifier_text[a:b] for a, b, subject in qualifier_names if subject == f.subject), "")
                named = {} if not asked or asked == normalize(f.subject) else {"fact_asked_as": asked}
                placed = {"fact_placed_only": True} if f.facet in PINNED_ONLY else {}
                passages.append(Passage({**f.passage.source, "id": sid}, {**f.passage.evidence, "id": sid, **named, **placed}, False))
        # Eight is the archive citation budget. Ambiguous or incomplete evidence
        # can be shown as original sources, but cannot produce a complete answer.
        gap = omitted or missing_subject or not represented or any(not f.passage for f in matches) or len(passages) > 8
        return FactLookup(passages[:8], gap or not any(len(fact_line(p)) <= 350 for p in passages))


# This mode asks the configured model to select and group approved, source-bound
# sentences. Validate every field that can be displayed or archived. General
# explanation or application still uses the ordinary answer contract.
NEUTRAL_SUMMARY = "公开资料里的相关说明如下。"


def fact_line(p):
    value, subject = p.source["excerpt"], p.evidence["fact_subject"]
    statement = value if value.startswith(subject) else f"{subject}：{value}"
    return statement.rstrip("。") + "[" + p.source["id"] + "]。"


def constrained(passages):
    return bool(passages) and all("fact_subject" in p.evidence and not p.evidence.get("supplement") for p in passages)


def lookup_instructions(passages):
    return (
        "这是一项范围有限的公开事实查询。按问题的重点，从下面的已核对陈述里组织答复。继续使用同一 JSON schema。"
        "summary 选最能回答的完整行（可用换行连接）；太长可以写「" + NEUTRAL_SUMMARY + "」。"
        "sections 的 heading 只能是对应 subject 或「公开说明」，kind 为 source。body 逐行使用完整陈述，"
        "每行连同来源标号、标点保持原样；确保每条至少出现一次，source_ids 与 body 引用一致。"
        "followups、clarifying_questions、source_reasons 留空数组，limitations 为空字符串。"
        "这些文字是带出处的公开记录，不加解释或任职、权益、时间推断。\n"
        + "\n".join(fact_line(p) for p in passages)
    )


def validates_lookup(answer, passages):
    lines = {fact_line(p): p for p in passages}
    summary = answer.summary.splitlines()
    if (answer.status != "answered" or answer.limitations or answer.followups or answer.clarifying_questions
            or answer.source_reasons or not (answer.summary == NEUTRAL_SUMMARY or all(s in lines for s in summary))):
        return False
    covered = set()
    for section in answer.sections:
        if section.kind != "source":
            return False
        body = section.body.splitlines()
        if any(s not in lines for s in body):
            return False
        subjects = {lines[s].evidence["fact_subject"] for s in body}
        ids = {lines[s].source["id"] for s in body}
        if set(section.source_ids) != ids or not (section.heading == "公开说明" or subjects == {section.heading}):
            return False
        covered.update(body)
    return covered == lines.keys()


def bound_summary(answer, passages):
    """Reuse complete, already cited model lines when the model picked the neutral introduction."""
    if answer.summary != NEUTRAL_SUMMARY or not constrained(passages) or not validates_lookup(answer, passages):
        return answer.summary
    summary = ""
    lines = dict.fromkeys(line for section in answer.sections for line in section.body.splitlines())
    for line in lines:
        if len(summary) + len(line) <= 350:
            summary += line
    return summary
