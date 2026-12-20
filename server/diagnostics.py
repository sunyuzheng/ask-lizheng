"""Request-local counters for the private v4 finish record. No raw inputs or IDs."""
from dataclasses import dataclass

from .paid_course import is_paid


@dataclass
class Diagnostics:
    route: str = "other"
    stage: str = "other"
    candidates: int = 0
    selected: int = 0
    course_candidates: int = 0
    semantic: bool = False
    course: bool = False
    selection_fallback: bool = False
    fact_gap: bool = False

    def retrieved(self, lookup, passages, semantic):
        mixed = any(p.evidence.get("supplement") for p in passages)
        self.route = "facts" if lookup is not None else ("mixed" if mixed else "search")
        self.fact_gap = bool(lookup is not None and lookup.gap)
        self.candidates = len(passages)
        self.course_candidates = sum(map(is_paid, passages))
        self.semantic = bool(semantic)

    def result(self, status, code):
        if status == "cancelled":
            return self.stage, "cancelled"
        if status == "error":
            if code == "answer_archive_failed":
                return "archive", "error"
            return self.stage, "retrieval_error" if self.stage == "retrieval" else "error"
        if code:
            return ("validation", "validation_error") if code == "invalid_answer" else ("generation", "provider_error")
        if status in ("answered", "clarify"):
            return "finished", status
        if self.fact_gap:
            return "retrieval", "fact_gap"
        if self.stage == "retrieval" and not self.candidates:
            return "retrieval", "no_candidates"
        if self.stage == "selection" and not self.selected:
            return "selection", "no_evidence"
        return self.stage, "sources_only" if status == "sources-only" else "unsupported"

    def snapshot(self, status, code, answer):
        stage, outcome = self.result(status, code)
        # A reading list on failure is not a citation in a completed answer.
        sources = answer.get("sources", []) if answer and status == "answered" else []
        return dict(v=1, route=self.route, stage=stage, outcome=outcome,
                    candidates=min(12, self.candidates), selected=min(12, self.selected), cited=min(12, len(sources)),
                    course_candidates=min(12, self.course_candidates),
                    course_cited=sum(s.get("text_access") == "excerpt-only" for s in sources[:12]),
                    semantic=self.semantic, course=self.course, selection_fallback=self.selection_fallback)
