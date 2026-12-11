// The answer while it is being written: what a turn keeps of the answer service's `progress` and
// `partial` events until `result` replaces it (docs/API.md). The model writes the summary first, so
// the first partial is usually the summary alone; each later one adds a section. Every partial is
// the whole draft so far, already checked by the service, with the sources it cites under the
// candidates' numbers.

// A partial replaces the draft before it; its sources join the candidates already shown, by number.
export function afterPartial(turn, partial) {
  return {partial, previewSources: [...new Map([...(turn.previewSources || []), ...(partial.sources || [])].map(source => [source.id, source])).values()]};
}

const STEPS = new Map([
  ['retrieving', '查找原文'], ['matching', '匹配材料'], ['thinking', '整理回答'],
  ['drafting', '整理回答'], ['checking', '核对出处'], ['repairing', '重新整理'],
]);

// Only name stages that actually arrived. A retry may revisit an earlier stage.
// Repair withdraws the summary and sections until the revised draft arrives.
export function afterProgress(progress, turn = {}) {
  const label = STEPS.get(progress.stage);
  const seen = turn.steps || [];
  const steps = label && label !== seen.at(-1) ? [...seen.slice(-5), label] : seen;
  return {progress, steps, ...(progress.stage === 'repairing' ? {partial: undefined} : {})};
}
