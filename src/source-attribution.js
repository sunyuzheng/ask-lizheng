// Source-owned labels; model prose does not assign a speaker or data layer.

// The service writes who is speaking into a conversation's excerpt, turn by turn
// (server/dialogue_evidence.py render): "00:14:19 立正（声纹自动比对；陈述）：…". A conversation as a whole has
// no single speaker, so its speaker_id stays 'unknown' even where every line shown is attributed.
const TURN = /(?:^|\s)\[?\d{2}:\d{2}:\d{2}\]?\s+([^\n：]{1,60}?)（(声纹自动比对|来源文字归属已核对|未确认)；[^（）]{1,8}）：/g;

/** Who speaks in the excerpt a reader is shown, in order, and whether at least half of its words are
 *  unattributed. Shorter gaps (a 「对」, half a sentence) are marked in the excerpt itself. */
export function shownSpeakers(source) {
  const excerpt = String(source?.excerpt || '');
  const turns = [...excerpt.matchAll(TURN)];
  const names = [];
  let known = 0, unknown = 0;
  turns.forEach((turn, i) => {
    const [head, name, basis] = turn;
    const words = excerpt.slice(turn.index + head.length, turns[i + 1]?.index ?? excerpt.length).trim().length;
    if (basis === '未确认') { unknown += words; return; }
    known += words;
    if (!names.includes(name)) names.push(name);
  });
  return {names, gap: names.length > 0 && unknown >= known};
}

const spoken = source => {
  const {names, gap} = shownSpeakers(source);
  return names.length ? `${names.join('、')}${gap ? '；多处待核' : ''}` : '';
};

/** A source for a page that shows no excerpts, still saying who spoke in the one it had. */
export function withoutExcerpt(source) {
  const {excerpt: _excerpt, ...rest} = source;
  const named = source.speaker_id === 'unknown' ? spoken(source) : '';
  return named ? {...rest, speaker_name: named} : rest;
}

export function sourceAttributionLabel(source) {
  if (source?.data_layer === 'derived') {
    const origin = String(source.content_origin || '');
    const method = String(source.generation_method || '');
    return source.author === 'AI' || origin.startsWith('ai-') || method.includes('ai-written') ? 'AI整理' : '整理稿';
  }
  if (source?.speaker_id === 'unknown') {
    // speaker_name: a page that carries no excerpts keeps what was read from them (withoutExcerpt).
    const named = spoken(source) || source.speaker_name;
    return named ? `发言：${named}` : '说话人待核';
  }
  if (source?.speaker_id && source?.speaker_name) return `发言：${source.speaker_name}`;
  if (source?.speaker_classification === 'mixed-or-unresolved') return '多人发言 · 说话人待核';
  return '';
}

/** The line under an excerpt: its author, unless that only says the speaker is unconfirmed, and its note. */
export function sourceCredit(source) {
  const author = source?.author === '说话人待核' ? '' : source?.author;
  return [author, source?.attribution_note].filter(Boolean).join(' · ');
}
