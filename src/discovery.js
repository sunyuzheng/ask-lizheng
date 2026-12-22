// Questions people asked, published as asked, chosen in the separate Ops service and
// served by lizheng.ai on this host. The standalone page links to the archive if the first list cannot load.
import {isAnswerPage} from './share-link.js';
import {readerSource} from './source-access.js';

// 最近问 and 最常问: two short lists, the same for every reader, so the CDN can serve them.
// How many questions each holds (Ops' DISCOVERY_LIST_SIZE).
export const DISCOVERY_LIST_SIZE = 30;
// Every published question has its own public page on www.lizheng.ai, the one search engines read.
export const discoveryPage = id => `https://www.lizheng.ai/ask/${id}`;
// The link that shares it: its own page, ask.lizheng.ai/s/<day>/<word>, the same page its asker got
// (2026-10-14). /q/<id> is for one Ops has not given its page yet: it opens the page, or the answer.
export const discoveryLink = (id, page) => (isAnswerPage(page) ? page : `https://ask.lizheng.ai/q/${id}`);
const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const text = value => typeof value === 'string' && value.trim().length > 0;
const count = value => Number.isInteger(value) && value >= 0;
const card = value => !!value && typeof value === 'object' && ID.test(value.public_id) && count(value.revision)
  && (value.topic_key === undefined || typeof value.topic_key === 'string') && text(value.question) && typeof value.summary === 'string' && typeof value.topic_label === 'string'
  && count(value.topic_question_count) && count(value.likes);
// Another question under a card of 最常问 (Ops gives each topic's others, most liked first): what its
// row shows, and what a like needs.
const similarRow = value => !!value && typeof value === 'object' && ID.test(value.public_id) && count(value.revision) && text(value.question)
  && typeof value.published_at === 'string' && (value.asked_at === undefined || typeof value.asked_at === 'string') && count(value.likes);
const row = ({public_id, revision, question, published_at, asked_at, likes, share_url}) => ({public_id, revision, question, published_at, likes,
  ...(asked_at ? {asked_at} : {}), ...(isAnswerPage(share_url) ? {share_url} : {})});
// The answer renders with the conversation's own components, so only the fields they read, as strings.
const SOURCE_FIELDS = ['id', 'title', 'url', 'date', 'source_type', 'excerpt', 'reason', 'timecode', 'author', 'attribution_note', 'public_copy_url',
  'source_visibility', 'text_access', 'membership_platform', 'membership_url', 'membership_verified_at', 'transcript_source_kind', 'transcript_quality', 'speaker_classification',
  'data_layer', 'speaker_id', 'speaker_name', 'speaker_status', 'fragment_id', 'source_snapshot_sha256', 'participant_names',
  'participant_entity_ids', 'participant_aliases', 'participant_metadata_basis', 'speech_act', 'content_origin', 'generation_method'];
const source = value => (value && /^S\d+$/.test(value.id) && text(value.title) && /^https:\/\//.test(value.url)
  ? Object.fromEntries(SOURCE_FIELDS.filter(key => typeof value[key] === 'string'
    && (!['public_copy_url', 'membership_url'].includes(key) || /^https:\/\//.test(value[key]))).map(key => [key, value[key]]))
  : null);
const section = value => (value && typeof value.heading === 'string' && typeof value.body === 'string'
  ? {heading: value.heading, body: value.body, kind: typeof value.kind === 'string' ? value.kind : undefined,
    source_ids: Array.isArray(value.source_ids) ? value.source_ids.filter(id => typeof id === 'string' && /^S\d+$/.test(id)) : []}
  : null);

/** Both lists in one read; null when they cannot be read (other hosts, Ops down). */
export async function discoveryLists(signal) {
  try {
    const response = await fetch('/api/ask-lizheng/discovery/lists', {credentials: 'omit', signal});
    if (!response.ok) return null;
    const value = await response.json();
    if (!Array.isArray(value?.recent) || !Array.isArray(value?.frequent)) return null;
    return {recent: value.recent.filter(card), frequent: value.frequent.filter(card)
      .map(item => ({...item, similar: Array.isArray(item.similar) ? item.similar.filter(similarRow).map(row) : []})),
      // How many questions and answers are public in all (lizheng.ai counts its public index).
      total: count(value.total) && value.total > 0 ? value.total : null};
  } catch { return null; }
}

// When a question was asked, the way people say it: 刚刚, 23分钟前, 3小时前, 2天前, then the date.
// Ops gives the time to five minutes; completed conversations are processed every minute.
// The phone's first screen has one line for each of two questions. Of the newest, those that can be
// read whole on a line come first; the list below keeps every question in its own order.
export function glanceCards(cards, count = 2, fits = 20) {
  const newest = cards.slice(0, 12), whole = newest.filter(card => card.question.trim().length <= fits);
  return [...whole, ...newest.filter(card => !whole.includes(card))].slice(0, count);
}

export function askedAgo(iso, now = Date.now()) {
  const time = Date.parse(iso);
  if (!Number.isFinite(time)) return '';
  const minutes = Math.max(0, Math.floor((now - time) / 60000));
  if (minutes < 1) return '刚刚';
  if (minutes < 60) return `${minutes}分钟前`;
  if (minutes < 24 * 60) return `${Math.floor(minutes / 60)}小时前`;
  if (minutes < 7 * 24 * 60) return `${Math.floor(minutes / (24 * 60))}天前`;
  const date = new Date(time);
  return `${date.getFullYear() === new Date(now).getFullYear() ? '' : `${date.getFullYear()}年`}${date.getMonth() + 1}月${date.getDate()}日`;
}

// Two questions that differ only in punctuation or a word or two read as one, even when the
// curation filed them under different topics; only one of them is shown.
const shape = text => String(text || '').replace(/[\s\p{P}\p{S}]/gu, '').toLowerCase();
const PAIRS = new Map();
function pairs(text) {
  if (!PAIRS.has(text)) {
    const s = shape(text), out = new Set();
    for (let i = 0; i < s.length - 1; i++) out.add(s.slice(i, i + 2));
    PAIRS.set(text, out);
  }
  return PAIRS.get(text);
}
export function sameQuestion(a, b) {
  const x = pairs(a), y = pairs(b);
  if (!x.size || !y.size) return shape(a) === shape(b);
  let both = 0;
  for (const pair of x) if (y.has(pair)) both++;
  // Mostly the same characters, or the shorter one nearly contained in the longer (a question
  // with 「AI时代」 added). On the 46 questions published by 2026-10-03, this matched only three
  // rewordings of one question.
  return both / (x.size + y.size - both) >= 0.6 || (Math.min(x.size, y.size) >= 6 && both / Math.min(x.size, y.size) >= 0.8);
}

const askedTime = card => Date.parse(card.asked_at) || 0;
// Most recently asked first (a common question written fresh, never asked, counts as oldest); or
// most liked first, then most recently asked.
const askedFirst = (a, b) => askedTime(b) - askedTime(a);
const likedFirst = (a, b) => b.likes - a.likes || askedFirst(a, b);
// How many questions open under a card of 最常问 at most (Ops' DISCOVERY_SIMILAR_SIZE).
export const DISCOVERY_SIMILAR_SIZE = 8;

// How many similar askings a card stands for: its topic's count, plus the same question asked
// in other words that the curation filed under another topic.
export const similarCount = (card, cards) => card.topic_question_count + new Set(cards
  .filter(other => other.public_id !== card.public_id && other.topic_key !== card.topic_key && sameQuestion(other.question, card.question))
  .map(other => other.public_id)).size;

// One question asked in other words, as groups: each shown once, through the wording that comes
// first (the first given among equals), with the similar askings of them all.
function fold(cards, first) {
  const groups = [];
  for (const card of cards) {
    if (groups.some(group => group.some(other => other.public_id === card.public_id))) continue;
    const group = groups.find(group => group.some(other => sameQuestion(other.question, card.question)));
    if (group) group.push(card); else groups.push([card]);
  }
  return groups.map(group => {
    const card = [...group].sort(first)[0];
    return {card: {...card, similar_count: similarCount(card, group)}, group};
  });
}
// One question asked in other words shows once: as the wording asked most recently (a common
// question written fresh, never asked, counts as oldest), with the similar askings of them all.
export const foldDiscovery = cards => fold(cards, askedFirst).map(({card}) => card);

// How many published questions were asked in the last day. 最近问 holds the 30 newest, so
// below 30 the count is exact; at 30 there may be more, and the page says 30+.
export const askedLastDay = (pool, now = Date.now()) => pool.filter(card => now - Date.parse(card.asked_at) < 24 * 3600000).length;

const topicOf = card => card.topic_key || card.public_id;
const often = (a, b) => b.similar_count - a.similar_count || b.likes - a.likes
  || Number(!!askedTime(a)) - Number(!!askedTime(b)) || Date.parse(b.published_at) - Date.parse(a.published_at);

// What a list shows, the same for everyone (over both lists); one question asked two ways shows
// once, counting the similar askings of them all.
// 最近问 (recent): the questions people asked, most recently asked first, each as its wording asked
// most recently; a common question written fresh was never asked and is left to 最常问.
// 最常问 (frequent): each topic once, through its most liked question, the most recently asked among
// equals (2026-10-05, the user: likes decide which question stands for its topic), ranked by similar
// askings, then likes, then a common question written fresh before a single asking, then newest.
// Under it, `similar`: the topic's other questions and its other wordings, most liked first.
// The same rules as lizheng.ai's homepage, which tests them.
export function discoveryView(lists, view) {
  const pool = new Map();
  for (const card of [...lists.frequent, ...lists.recent]) if (!pool.has(card.public_id)) pool.set(card.public_id, card);
  if (view === 'recent') return foldDiscovery([...pool.values()]).filter(askedTime).sort(askedFirst).map(card => ({...card, role: 'fresh'}));
  // Every question known of each topic: the cards, and those Ops gives under its cards of 最常问.
  const known = new Map();
  for (const card of pool.values()) known.set(card.public_id, {item: row(card), topic: topicOf(card)});
  for (const card of lists.frequent) for (const item of card.similar || []) if (!known.has(item.public_id)) known.set(item.public_id, {item, topic: topicOf(card)});
  const picks = new Map();
  for (const entry of fold([...pool.values()], likedFirst)) {
    const current = picks.get(topicOf(entry.card));
    if (!current || likedFirst(entry.card, current.card) < 0) picks.set(topicOf(entry.card), entry);
  }
  return [...picks.values()].map(({card, group}) => {
    const folded = new Set(group.map(other => other.public_id));
    const similar = [...known.values()]
      .filter(({item, topic}) => item.public_id !== card.public_id && (topic === topicOf(card) || folded.has(item.public_id)))
      .map(({item}) => item).sort(likedFirst).slice(0, DISCOVERY_SIMILAR_SIZE);
    return {...card, similar};
  }).sort(often).map(card => ({...card, role: 'common'}));
}

const shownAnswer = answer => (answer && typeof answer.summary === 'string' && Array.isArray(answer.sections) && Array.isArray(answer.sources) ? {
  summary: answer.summary,
  sections: answer.sections.map(section).filter(Boolean),
  sources: answer.sources.map(readerSource).map(source).filter(Boolean),
  limitations: text(answer.limitations) ? answer.limitations : '',
} : null);
/** A published question, as it opens in place: its answer, and since 2026-10-15 the follow-ups asked
 * after it in the same conversation (`turns`, oldest first; lizheng.ai reads them live). */
export async function discoveryDetail(id, signal) {
  try {
    const response = await fetch(`/api/ask-lizheng/discovery/detail?public_id=${encodeURIComponent(id)}`, {cache: 'no-store', credentials: 'omit', signal});
    if (!response.ok) return null;
    const value = await response.json();
    const answer = shownAnswer(value?.answer);
    if (!text(value?.question) || !answer) return null;
    const turns = (Array.isArray(value.turns) ? value.turns : []).map(turn => {
      const shown = shownAnswer(turn?.answer);
      return text(turn?.question) && shown ? {question: turn.question, created_at: typeof turn.created_at === 'string' ? turn.created_at : '', answer: shown} : null;
    }).filter(Boolean);
    return {question: value.question, ...(isAnswerPage(value.share_url) ? {share_url: value.share_url} : {}), answer, turns};
  } catch { return null; }
}

/** Anyone may like, counted by browser: the site keys the vote to this browser's anonymous cookie. */
export async function voteDiscovery(id, revision, vote) {
  try {
    const response = await fetch('/api/ask-lizheng/discovery/vote', {
      method: 'POST', credentials: 'same-origin', cache: 'no-store',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({public_id: id, expected_revision: revision, vote}),
    });
    if (!response.ok) return null;
    const value = await response.json();
    return count(value?.likes) && typeof value?.voted === 'boolean' ? {likes: value.likes, voted: value.voted} : null;
  } catch { return null; }
}

// Which questions this browser liked, and the count each vote came back with, kept on this device
// only (the server keeps no list of what a browser liked that the page could read). The lists reach
// readers a few minutes after a vote; until then the vote's own count shows.
const LIKES_KEY = 'ask-discovery-likes';
const LIKE_FRESH_MS = 10 * 60000;
export function readLikes() {
  try {
    const value = JSON.parse(localStorage.getItem(LIKES_KEY) || '{}');
    if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
    return Object.fromEntries(Object.entries(value).filter(([id, item]) => ID.test(id) && !!item
      && typeof item.voted === 'boolean' && count(item.likes) && Number.isFinite(item.at)));
  } catch { return {}; }
}
/** Keeps a vote's result, the 300 most recent; returns what was kept. */
export function rememberLike(memory, id, result, now = Date.now()) {
  const next = Object.fromEntries(Object.entries({...memory, [id]: {voted: result.voted, likes: result.likes, at: now}})
    .sort((a, b) => b[1].at - a[1].at).slice(0, 300));
  try { localStorage.setItem(LIKES_KEY, JSON.stringify(next)); } catch { /* Shown for this visit only. */ }
  return next;
}
/** How a question's like shows here: the lists' count, unless a vote from this browser in the last
 * ten minutes is newer than the lists. */
export function likeState(memory, id, listed, now = Date.now()) {
  const mine = memory[id];
  if (!mine) return {voted: false, likes: listed};
  if (now - mine.at < LIKE_FRESH_MS) return {voted: mine.voted, likes: mine.voted ? Math.max(listed, mine.likes) : Math.min(listed, mine.likes)};
  // Long since: the lists count it, unless the question was edited since, which clears its likes.
  return {voted: mine.voted && listed > 0, likes: listed};
}
