// The answer map, a timeline (时间长卷): every public material is a thin stroke in the row of its
// topic, on the day it was published, 2020 at the left and today at the right, where the question
// is. It is drawn while an answer is found and kept beside it afterwards. The stream lights what it
// actually used: the candidates it found, the judgment cards it chose (cream diamonds above the
// question) and the sources an answer cites, numbered as in the text, each with a thread to the
// question. A number opens the original material, the video at the cited moment or the post, and
// marks its source beside the answer, as a citation does; members' content is gold (2026-10-13,
// the owner). The owner chose the timeline the same day over a tilted disc of lights, which looked
// too much like city.lizheng.ai; a timeline also says more: an answer today draws on years of
// work. The service serves the layout (/api/answer-map, rebuilt with each context update by
// scripts/build_answer_map.py).

// ask.lizheng.ai reaches the service at /api/answer-map; lizheng.ai's homepage, which copies this
// file (scripts/sync-ask-app.mjs there), at /api/ask-lizheng/answer-map.
let loading;
export function loadAnswerMap(url = '/api/answer-map') {
  loading ??= fetch(url, {credentials: 'omit'})
    .then(response => { if (!response.ok) throw new Error(`answer map: ${response.status}`); return response.json(); })
    .then(indexMap)
    .catch(error => { loading = null; throw error; });
  return loading;
}

let naming;
/** Every stroke's title, original and nearest materials, by its key; read once someone opens the map. */
export function loadAnswerMapNames(url = '/api/answer-map/names') {
  naming ??= fetch(url, {credentials: 'omit'})
    .then(response => { if (!response.ok) throw new Error(`answer map names: ${response.status}`); return response.json(); })
    .then(data => new Map(data.k.map((key, i) => [key, {title: data.t[i], url: openableUrl(data.u[i]), members: data.m[i] === '1',
      near: (data.n?.[i] || []).map(j => data.k[j])}])))
    .catch(error => { naming = null; throw error; });
  return naming;
}

const MINT = '143,212,164';
const GOLD = '226,194,124';
const CREAM = '248,241,228';
const TAU = Math.PI * 2;
const BAND = {top: 24, bottom: 21};      // over the band its numbers, under it the years
const YEAR_MS = 365.25 * 864e5;
const YOUTUBE = /(?:youtube\.com\/(?:watch\?v=|live\/|shorts\/)|youtu\.be\/)([A-Za-z0-9_-]{11})/;
// The words drawn on the map; the homepage's English page passes its own.
const WORDS = {question: '这个问题', card: '判断卡', member: '会员'};

/** A date ('2024-01-12…') as a year and its fraction, or NaN. */
function yearOf(value) {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(value || '');
  if (!match) return NaN;
  const [y, m, d] = match.slice(1).map(Number);
  return y + (Date.UTC(y, m - 1, d) - Date.UTC(y, 0, 1)) / YEAR_MS;
}

function indexMap(data) {
  const byKey = new Map(data.keys.map((key, i) => [key, i]));
  const byVideo = new Map();
  data.keys.forEach((key, i) => {
    const id = key.startsWith('videos/') ? key.slice(16) : key.startsWith('dialogues/youtube-') ? key.slice(18) : '';
    if (id.length === 11 && !byVideo.has(id)) byVideo.set(id, i);
  });
  // When each material was published: the layout's own days (d), or, in a layout made before it
  // had them, the distance from the centre of the old disc, which was its time.
  const [first, last] = data.years, [inner, outer] = data.radius;
  const when = Float32Array.from(data.keys, (_, i) => (data.d
    ? (data.d[i] >= 0 ? first + data.d[i] / 365.25 : NaN)
    : first + Math.min(1, Math.max(0, (data.r[i] / 1000 - inner) / (outer - inner))) * (last - first)));
  let latest = first + 1;
  for (const value of when) if (value > latest) latest = value;
  // Each row's strokes in time, for a finger sliding along it.
  const lanes = data.topics.map(() => []);
  data.keys.forEach((_, i) => { if (when[i] >= first) lanes[data.g[i]]?.push(i); });
  lanes.forEach(lane => lane.sort((a, b) => when[a] - when[b]));
  return {...data, byKey, byVideo, cardIndex: new Map(data.cards.map((card, i) => [card.id, i])), when, latest, lanes};
}

/** The stroke a source belongs to: by its public copy's path, else by its video. */
export function sourceItem(map, source, key = '') {
  if (key && map.byKey.has(key)) return map.byKey.get(key);
  const copy = /\/blob\/[^/]+\/(corpus\/.+)$/.exec(source?.public_copy_url || '');
  if (copy) {
    let path = copy[1];
    try { path = decodeURIComponent(path); } catch { /* Old or incomplete link: try the video below. */ }
    const found = map.byKey.get(path.slice(7).replace(/\.(md|json)$/, ''));
    if (found !== undefined) return found;
  }
  const video = YOUTUBE.exec(source?.url || '');
  return video && map.byVideo.has(video[1]) ? map.byVideo.get(video[1]) : -1;
}

const ease = x => 1 - Math.pow(1 - Math.min(1, Math.max(0, x)), 3);
const FOLD_MS = 720;
const swing = x => (x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2);

/** A point on a thread (a cubic curve, [x0, y0, x1, y1, x2, y2, x3, y3]). */
function along(path, u) {
  const v = 1 - u, a = v * v * v, b = 3 * v * v * u, c = 3 * v * u * u, d = u * u * u;
  return {x: a * path[0] + b * path[2] + c * path[4] + d * path[6], y: a * path[1] + b * path[3] + c * path[5] + d * path[7]};
}

/** Only members open its original (a member video, course, post or reply): its number is gold. */
export const membersOnly = source => source?.source_visibility === 'members-only';

/** The address a number opens: the source's own, https only. */
export function openableUrl(value) {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' ? url.href : '';
  } catch {
    return '';
  }
}

/**
 * The map on a canvas. `ambient` is the start screen's: nothing on it is pointed at, and the
 * strokes it is given (another reader's question) change with a crossfade. `words` names the
 * question at the right ('你的问题' under one's own answer) and the tooltips' labels.
 *
 * One object, two sizes (2026-12-22): folded (`fold` 1) every stroke stands in one band, the start
 * of a visit and the head of an answer's originals; opened (0) it is the eight rows. `heights`
 * ({open, band}) lets it move between them, and it sizes its own stage while it does. Opened under
 * an answer it can be explored: any stroke under the finger names itself (`onPick`), and what is
 * picked stays picked.
 */
export class AnswerMap {
  constructor(canvas, map, {onSelect, onPick, onOpen, reduce = false, ambient = false, words = {}, fold = 0, heights = null} = {}) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.map = map;
    this.onSelect = onSelect;
    this.reduce = reduce;
    this.ambient = ambient;
    this.words = {...WORDS, ...words};
    this.onPick = onPick;
    this.onOpen = onOpen;
    this.fold = this.foldTo = fold;
    this.heights = heights;
    this.explore = false;
    this.picked = -1;
    this.near = [];
    this.wave = null;               // the crest that follows the finger: {g, x, k}
    this.state = {live: false, stage: '', candidates: [], cards: [], cited: [], sources: new Map(), selected: null};
    this.seen = new Map();          // when each thing first appeared: 'c:<item>', 'k:card', 'n:<item>'
    this.fading = new Map();        // strokes no longer lit, by when they went out (ambient)
    this.lastDraw = 0;
    this.hits = [];
    this.hover = null;
    this.visible = true;
    this.frame = 0;
    this.lastActive = 0;
    this.font = getComputedStyle(canvas).fontFamily || 'system-ui, sans-serif';
    if (!ambient) this.bindPointer();
    this.observer = new ResizeObserver(() => this.resize());
    this.observer.observe(canvas);
    this.seenOnScreen = new IntersectionObserver(([entry]) => { this.visible = entry.isIntersecting; this.wake(); });
    this.seenOnScreen.observe(canvas);
    this.resize();
  }

  destroy() {
    cancelAnimationFrame(this.frame);
    this.observer.disconnect();
    this.seenOnScreen.disconnect();
    this.unbind?.();
  }

  /** What the stream has shown so far; see answerMapState in answer-map-panel.jsx. */
  update(next) {
    const now = performance.now();
    const mark = (key, delay = 0) => { if (!this.seen.has(key)) this.seen.set(key, this.reduce ? now - 5000 : now + delay); };
    if (this.ambient) {
      // Another question: its strokes light one by one, the last one's go out together.
      const lit = new Set(next.candidates.map(row => row.item).filter(item => item >= 0));
      for (const row of this.state.candidates) {
        if (row.item < 0 || lit.has(row.item)) continue;
        if (!this.reduce) this.fading.set(row.item, now);
        this.seen.delete(`c:${row.item}`);
      }
      lit.forEach(item => this.fading.delete(item));
    }
    // Candidates light one after another. Numbers change between searches and again in the
    // final answer, so a stroke is remembered by its material, not its number.
    let stagger = 0;
    for (const row of next.candidates) if (row.item >= 0 && !this.seen.has(`c:${row.item}`)) { mark(`c:${row.item}`, stagger); stagger += 90; }
    next.cards.forEach(card => mark(`k:${card.id}`));
    next.cited.forEach(row => { if (row.item >= 0) mark(`n:${row.item}`); });
    if (next.stage !== this.state.stage) this.seen.set(`stage:${next.stage}`, now);
    this.state = next;
    this.wake();
  }

  /** Open into its rows (0) or fold into the band (1). */
  setFold(to) {
    if (to === this.foldTo) return;
    this.foldFrom = this.fold;
    this.foldTo = to;
    this.foldAt = performance.now();
    if (this.reduce || !this.heights) { this.fold = to; this.fit(); }
    this.wake();
  }

  /** Whether a finger on the rows names what is under it. */
  setExplore(on) {
    this.explore = on;
    if (!on) this.picked = -1;
    this.wake();
  }

  pick(i) {
    if (i === this.picked) return;
    this.picked = i;
    this.wake();
  }

  /** What is close in meaning to the answer's originals: lit one after another once opened. */
  setNear(items) {
    const now = performance.now();
    this.near = items;
    items.forEach((i, n) => { if (!this.seen.has(`r:${i}`)) this.seen.set(`r:${i}`, this.reduce ? now - 5000 : now + 500 + n * 110); });
    this.wake();
  }

  /** The stroke nearest a point of the opened rows, or -1 off them. */
  nearest({x, y}) {
    const g = Math.floor((y - this.top) / this.laneH);
    const lane = this.map.lanes[g];
    if (!lane?.length || x < this.left - 14 || x > this.w - this.right + 14) return -1;
    return lane.reduce((best, i) => (Math.abs(this.x(this.map.when[i]) - x) < Math.abs(this.x(this.map.when[best]) - x) ? i : best), lane[0]);
  }

  resize() {
    this.fit();
    this.wake();
  }

  fit() {
    if (this.heights) this.canvas.parentElement.style.height = `${this.heights.open + (this.heights.band - this.heights.open) * this.fold}px`;
    const box = this.canvas.getBoundingClientRect();
    if (!box.width || !box.height) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    // Setting a canvas's size clears it, so only when it changed: the observer reports, after a
    // frame of folding is drawn, the size that frame gave it.
    const width = Math.round(box.width * dpr), height = Math.round(box.height * dpr);
    if (width === this.canvas.width && height === this.canvas.height && this.w) return;
    this.canvas.width = width;
    this.canvas.height = height;
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.layout(box.width, box.height);
  }

  /**
   * Rows for the topics, named at the left; the years along the bottom; the question at the right.
   * The names start where the caption under the map does (its padding), so the panel reads as one
   * column; a phone gets a little smaller type than a wide screen, never below 10.5px.
   */
  layout(w, h) {
    const {ctx, map} = this;
    this.w = w; this.h = h;
    // The start screen's map is short and wide: full sizes, whatever its width.
    this.narrow = w < 560 && !this.ambient;
    this.labelSize = this.narrow ? 11.5 : 12;
    this.smallSize = this.narrow ? 10.5 : 11;
    ctx.font = `600 ${this.labelSize}px ${this.font}`;
    const widest = Math.max(...map.topics.map(topic => ctx.measureText(topic.l).width));
    this.gap = this.narrow ? 9 : 12;
    const f = this.fold, mix = (a, b) => a + (b - a) * f, edge = this.narrow ? 20 : 18;
    const openH = this.heights?.open ?? h, bandH = this.heights?.band ?? h;
    this.left = mix((this.ambient ? 0 : edge) + Math.ceil(widest) + this.gap, this.ambient ? 0 : edge);
    this.right = mix(this.ambient ? 44 : this.narrow ? 64 : 80, 34);
    this.top = mix(this.ambient ? 16 : this.narrow ? 30 : 32, BAND.top);
    const under = this.narrow ? 26 : 28;
    this.bottom = mix(under, BAND.bottom);
    this.rowsTop = this.ambient ? 16 : this.narrow ? 30 : 32;
    this.laneH = (openH - this.rowsTop - under) / map.topics.length;
    this.bandY = (BAND.top + bandH - BAND.bottom) / 2;
    this.bandSpan = (bandH - BAND.top - BAND.bottom) / 2;
    const today = map.years[0] + (Date.now() - Date.UTC(map.years[0], 0, 1)) / YEAR_MS;
    this.t0 = map.years[0];
    // The breathing room on the right must not create a future January tick.
    this.lastYear = Math.floor(Math.max(map.latest, today));
    this.t1 = Math.max(map.latest, today) + 0.03;
    this.nodeX = w - mix((this.ambient ? 44 : this.narrow ? 64 : 80) * 0.48, 17);
    this.nodeY = mix(this.rowsTop + (openH - this.rowsTop - under) / 2, this.bandY);
  }

  x(when) { return this.left + (Math.min(this.t1, Math.max(this.t0, when)) - this.t0) / (this.t1 - this.t0) * (this.w - this.left - this.right); }

  laneY(g) { const row = this.rowsTop + this.laneH * (g + 0.5); return row + (this.bandY - row) * this.fold; }

  /** Half a stroke's height: a share of its row, or the band's. */
  half(share, inBand = 1) { const row = this.laneH * share; return row + (this.bandSpan * inBand - row) * this.fold; }

  /** Where a material's stroke is; a source the layout has no day for goes by its own date. */
  place(i, source) {
    const when = this.map.when[i];
    return {x: this.x(when >= this.t0 ? when : yearOf(source?.date) || this.t0), y: this.laneY(this.map.g[i])};
  }

  /** The thread from a stroke to the question: along its row, then bending in. */
  thread(x, y, endY = this.nodeY) {
    const nx = this.nodeX - 10;
    return [x, y, x + (nx - x) * 0.55, y, nx - (nx - x) * 0.18, endY, nx, endY];
  }

  wake() {
    this.lastActive = performance.now();
    if (!this.frame && this.visible) this.frame = requestAnimationFrame(t => this.draw(t));
  }

  bindPointer() {
    const c = this.canvas;
    let down = null;
    const at = event => { const b = c.getBoundingClientRect(); return {x: event.clientX - b.left, y: event.clientY - b.top}; };
    const hit = p => this.hits.find(h => p.x >= h.x && p.x <= h.x + h.w && p.y >= h.y && p.y <= h.y + h.h);
    const exploring = () => this.explore && this.fold < 0.5;
    const name = i => { if (i >= 0 && i !== this.picked) { this.pick(i); this.onPick?.(i); } };
    const onDown = event => { down = at(event); down.touch = event.pointerType !== 'mouse'; if (exploring() && !hit(down)?.source) name(this.nearest(down)); };
    const onMove = event => {
      const p = at(event);
      if (down && Math.hypot(p.x - down.x, p.y - down.y) > 6) down.moved = true;
      const h = hit(p);
      if (exploring()) {
        if (down || event.pointerType === 'mouse') name(this.nearest(p));
        this.hover = null;
        c.style.cursor = h?.source || this.nearest(p) >= 0 ? 'pointer' : 'default';
        return;
      }
      if ((h?.id || null) !== (this.hover?.id || null)) { this.hover = h || null; this.wake(); }
      c.style.cursor = h?.source || (this.onOpen && this.fold > 0.5) ? 'pointer' : 'default';
    };
    const onUp = event => {
      if (down && !down.moved) {
        const h = hit(at(event));
        if (h?.source) {
          // Where the number is on the page, for the card that opens there (main.jsx SourcePopover).
          this.onSelect?.(h.id, {at: {getRect: () => {
            const box = c.getBoundingClientRect();
            return box.width ? new DOMRect(box.left + h.x, box.top + h.y, h.w, h.h) : null;
          }}});
        } else if (this.fold > 0.5) this.onOpen?.(-1);
        // A mouse has been naming strokes on its way here, so its click opens one; a finger's tap names it.
        else if (exploring() && !down.touch && this.nearest(down) >= 0) this.onOpen?.(this.nearest(down));
      }
      down = null;
    };
    const onCancel = () => { down = null; };
    const onLeave = () => { if (this.hover) { this.hover = null; this.wake(); } };
    c.addEventListener('pointerdown', onDown);
    c.addEventListener('pointermove', onMove);
    c.addEventListener('pointerup', onUp);
    c.addEventListener('pointercancel', onCancel);
    c.addEventListener('pointerleave', onLeave);
    this.unbind = () => {
      c.removeEventListener('pointerdown', onDown); c.removeEventListener('pointermove', onMove);
      c.removeEventListener('pointerup', onUp); c.removeEventListener('pointercancel', onCancel);
      c.removeEventListener('pointerleave', onLeave);
    };
  }

  draw(now) {
    this.frame = 0;
    if (!this.w) return;
    // The start screen's map moves slowly; half the frames are enough for it.
    if (this.ambient && now - this.lastDraw < 30) { this.frame = requestAnimationFrame(t => this.draw(t)); return; }
    this.lastDraw = now;
    if (this.fold !== this.foldTo) {
      const k = Math.min(1, (now - this.foldAt) / FOLD_MS);
      this.fold = k === 1 ? this.foldTo : this.foldFrom + (this.foldTo - this.foldFrom) * swing(k);
      this.fit();
    }
    const {ctx, map, state, fold} = this;
    const rows = (1 - fold) ** 2;   // how much of what only the rows have is there
    const live = state.live && !this.reduce;
    const stage = state.stage;
    const searching = live && (stage === 'retrieving' || stage === 'matching');
    const writing = (live && (stage === 'thinking' || stage === 'drafting' || stage === 'checking' || stage === 'repairing'))
      || (this.ambient && !this.reduce);
    const since = key => (this.seen.has(key) ? (now - this.seen.get(key)) / 1000 : -1);
    ctx.clearRect(0, 0, this.w, this.h);
    this.hits = [];

    const items = new Map();       // lit material -> {id, at}: seconds since it lit
    for (const row of state.candidates) {
      const at = row.item >= 0 ? since(`c:${row.item}`) : -1;
      if (at >= 0) items.set(row.item, {id: row.id, at});   // not yet lit: still an ordinary stroke
    }
    const citedItems = new Map();  // cited material -> {id as the text numbers it, at}
    for (const row of state.cited) {
      if (row.item < 0) continue;
      const at = since(`n:${row.item}`);
      citedItems.set(row.item, {id: row.id, at});
      if (!items.has(row.item)) items.set(row.item, {id: row.id, at: Math.max(0, at)});
    }
    const focus = items.size > 0 ? Math.min(1, Math.max(...[...items.values()].map(v => ease(v.at / 1.2)))) : 0;
    const dim = state.done ? 1 : focus;
    // Rows name themselves brighter where the candidates are, and once answered, the cited sources.
    const activeLanes = new Set([...(state.done && citedItems.size ? citedItems : items).keys()].map(i => map.g[i]));
    const span = this.half(0.3);
    const bottomY = this.h - this.bottom;

    // Years: a faint line where each begins, its name in the middle of its span; on a phone, where
    // the spans are narrow and this year's is short, under the line itself.
    ctx.lineWidth = 1;
    ctx.font = `${this.smallSize}px ${this.font}`;
    ctx.textAlign = 'center'; ctx.textBaseline = 'alphabetic';
    const yearStep = Math.max(1, Math.ceil(27 / (this.x(this.t0 + 1) - this.x(this.t0))));
    for (let year = Math.ceil(this.t0); year <= this.lastYear; year++) {
      const x = Math.round(this.x(year)) + 0.5, end = this.x(Math.min(this.t1, year + 1));
      ctx.strokeStyle = `rgba(${CREAM},0.07)`;
      ctx.beginPath(); ctx.moveTo(x, this.top - 6); ctx.lineTo(x, bottomY + 3); ctx.stroke();
      if (this.narrow ? (this.lastYear - year) % yearStep === 0 : end - x > 26) {
        ctx.fillStyle = `rgba(${CREAM},${this.ambient ? 0.3 : 0.62})`;
        ctx.fillText(String(year), this.narrow ? x : (x + end) / 2, bottomY + 17);
      }
    }

    // A row for each topic, named at the left.
    ctx.textAlign = 'right'; ctx.textBaseline = 'middle';
    map.topics.forEach((topic, g) => {
      const y = this.laneY(g), on = activeLanes.has(g);
      ctx.font = `${on ? 600 : 400} ${this.labelSize}px ${this.font}`;
      if (rows < 0.02) return;
      ctx.fillStyle = on ? `rgba(${MINT},${0.95 * rows})` : `rgba(${CREAM},${(this.ambient ? 0.34 : 0.62) * rows})`;
      ctx.fillText(topic.l, this.left - this.gap, y);
      ctx.strokeStyle = `rgba(${CREAM},${0.045 * rows})`;
      ctx.beginPath(); ctx.moveTo(this.left, Math.round(y) + 0.5); ctx.lineTo(this.w - this.right + 4, Math.round(y) + 0.5); ctx.stroke();
    });

    // The search: a beam from today back to 2020, waking the strokes it passes.
    let beam = null;
    if (searching) {
      const from = this.x(this.t1), to = this.x(this.t0);
      beam = from - ((now / 2600) % 1) * (from - to);
      const glow = ctx.createLinearGradient(beam, 0, beam + 64, 0);
      glow.addColorStop(0, `rgba(${MINT},0.2)`); glow.addColorStop(1, `rgba(${MINT},0)`);
      ctx.fillStyle = glow; ctx.fillRect(beam, this.top - 6, 64, bottomY - this.top + 9);
      ctx.fillStyle = `rgba(${MINT},0.75)`; ctx.fillRect(beam - 0.75, this.top - 6, 1.5, bottomY - this.top + 9);
    }

    // Every material: one stroke each, the rest a little quieter once an answer's are lit.
    const n = map.keys.length;
    ctx.fillStyle = `rgba(${CREAM},${((this.ambient ? 0.15 : 0.17) * (1 - fold) + 0.13 * fold) * (1 - 0.3 * dim)})`;
    for (let i = 0; i < n; i++) {
      if (items.has(i) || !(map.when[i] >= this.t0)) continue;
      ctx.fillRect(this.x(map.when[i]) - 0.5, this.laneY(map.g[i]) - span, 1, span * 2);
    }
    if (beam !== null) for (let i = 0; i < n; i++) {
      if (items.has(i)) continue;
      const x = this.x(map.when[i]), d = x - beam;
      if (!(d >= 0 && d < 54)) continue;
      const f = 1 - d / 54, reach = span + f * this.laneH * 0.1 * (1 - fold);
      ctx.fillStyle = `rgba(${CREAM},${0.5 * f})`;
      ctx.fillRect(x - 0.5, this.laneY(map.g[i]) - reach, 1, reach * 2);
    }

    // Close to the answer's originals, not used by it: lit, with no thread to the question.
    if (this.explore) for (const i of this.near) {
      const k = ease(since(`r:${i}`) / 0.7) * rows;
      if (k <= 0 || citedItems.has(i)) continue;
      const {x, y} = this.place(i), reach = this.laneH * 0.4;
      const halo = ctx.createRadialGradient(x, y, 0, x, y, 9);
      halo.addColorStop(0, `rgba(${MINT},${0.34 * k})`); halo.addColorStop(1, `rgba(${MINT},0)`);
      ctx.fillStyle = halo; ctx.beginPath(); ctx.arc(x, y, 9, 0, TAU); ctx.fill();
      ctx.fillStyle = `rgba(${MINT},${0.9 * k})`;
      ctx.fillRect(x - 1, y - reach, 2, reach * 2);
    }

    // The stroke under the finger, and those around it rising as it passes.
    const crest = this.picked >= 0 && rows > 0.5 ? {g: map.g[this.picked], x: this.x(map.when[this.picked])} : null;
    if (crest) {
      const from = this.wave?.g === crest.g ? this.wave.x : crest.x;
      const x = this.reduce || Math.abs(crest.x - from) < 0.4 ? crest.x : from + (crest.x - from) * 0.34;
      this.wave = {g: crest.g, x, moving: x !== crest.x};
      const y = this.laneY(crest.g);
      // Strokes published days apart fall on one another: each place is drawn once, a little
      // brighter for more of them, so that a crowded month still reads as strokes.
      const places = new Map();
      for (const i of map.lanes[crest.g]) {
        const at = Math.round(this.x(map.when[i]) / 2) * 2;
        if (Math.abs(at - x) <= 60 && i !== this.picked) places.set(at, (places.get(at) || 0) + 1);
      }
      for (const [at, count] of places) {
        const k = Math.exp(-(((at - x) / 24) ** 2)), reach = span + this.laneH * 0.26 * k;
        ctx.fillStyle = `rgba(${CREAM},${Math.min(0.58, 0.26 + 0.08 * count) * k})`;
        ctx.fillRect(at - 0.5, y - reach, 1, reach * 2);
      }
    } else this.wave = null;

    // The last question's strokes, going out.
    for (const [i, gone] of this.fading) {
      const k = 1 - (now - gone) / 700;
      if (k <= 0) { this.fading.delete(i); continue; }
      const {x, y} = this.place(i);
      ctx.fillStyle = `rgba(${MINT},${0.8 * k})`;
      ctx.fillRect(x - 0.75, y - span * 1.2, 1.5, span * 2.4);
    }

    // The judgment cards this answer draws on: cream diamonds above the question, a thread to each
    // material they were distilled from.
    const cards = state.cards.map((pick, j) => {
      const card = map.cards[map.cardIndex.get(pick.id)];
      if (!card) return null;
      return {card, k: ease(since(`k:${card.id}`) / 0.8) * rows, x: this.nodeX, y: Math.max(this.top, this.nodeY - 30 - j * (this.narrow ? 17 : 21))};
    }).filter(Boolean);
    for (const {card, k, x, y} of cards) {
      ctx.strokeStyle = `rgba(${CREAM},${0.2 * k})`; ctx.lineWidth = 1;
      for (const i of card.src) {
        const p = this.place(i);
        const path = this.thread(p.x, p.y, y);
        ctx.beginPath(); ctx.moveTo(p.x, p.y);
        ctx.bezierCurveTo(path[2], path[3], path[4], path[5], x - 6, y); ctx.stroke();
        ctx.fillStyle = `rgba(${CREAM},${0.8 * k})`;
        ctx.beginPath(); ctx.arc(p.x, p.y, 2, 0, TAU); ctx.fill();
      }
    }

    // The answer's materials: lit, each with its thread to the question; while the answer is
    // written, particles carry them in, more along the ones already cited. On the start screen
    // one particle a thread, slowly: another reader's answer, drawn from these.
    const threads = [];
    for (const [i, info] of items) {
      const source = state.sources.get(info.id);
      const cited = citedItems.has(i);
      const tone = cited && membersOnly(source) ? GOLD : MINT;
      const quiet = state.done && !cited;   // found, not used
      const k = ease(info.at / 0.7);
      const {x, y} = this.place(i, source);
      if (!quiet) {
        const path = this.thread(x, y);
        ctx.strokeStyle = `rgba(${tone},${(cited ? 0.7 : 0.3) * k * rows})`;
        ctx.lineWidth = cited ? 1.3 : 1;
        ctx.beginPath(); ctx.moveTo(x, y);
        const steps = 28, upto = Math.round(steps * k);
        for (let s = 1; s <= upto; s++) { const p = along(path, s / steps); ctx.lineTo(p.x, p.y); }
        ctx.stroke();
        if (rows > 0.5) threads.push({path, cited, tone});
        const flash = info.at < 0.6 ? 1 - info.at / 0.6 : 0;   // a candidate as it is found
        const r = 10 + 8 * flash;
        const halo = ctx.createRadialGradient(x, y, 0, x, y, r);
        halo.addColorStop(0, `rgba(${tone},${(cited ? 0.5 : 0.3 + 0.4 * flash) * k})`); halo.addColorStop(1, `rgba(${tone},0)`);
        ctx.fillStyle = halo; ctx.beginPath(); ctx.arc(x, y, r, 0, TAU); ctx.fill();
      }
      const reach = this.half(cited ? 0.42 : 0.36, cited ? 1.16 : 1);
      ctx.fillStyle = `rgba(${tone},${quiet ? 0.32 : cited || this.ambient ? 0.05 + 0.95 * k : (0.05 + 0.95 * k) * (1 - 0.6 * fold)})`;
      ctx.fillRect(x - (cited ? 1 : 0.75), y - reach, cited ? 2 : 1.5, reach * 2);
      if (cited && rows > 0.02) { ctx.beginPath(); ctx.arc(x, y, 3 * rows, 0, TAU); ctx.fill(); }
      if (state.selected === info.id && rows > 0.5) {
        ctx.strokeStyle = `rgba(${CREAM},0.9)`; ctx.lineWidth = 1.4;
        ctx.beginPath(); ctx.arc(x, y, 6.5, 0, TAU); ctx.stroke();
      }
    }
    if (writing) {
      const t = now / 1000;
      threads.forEach(({path, cited, tone}, j) => {
        const count = this.ambient ? 1 : cited ? 3 : 1;
        for (let s = 0; s < count; s++) {
          const p = along(path, (t * (this.ambient ? 0.18 : cited ? 0.55 : 0.35) + s / count + j * 0.137) % 1);
          ctx.fillStyle = `rgba(${tone},${cited ? 0.95 : 0.6})`;
          ctx.beginPath(); ctx.arc(p.x, p.y, cited ? 1.8 : 1.3, 0, TAU); ctx.fill();
        }
      });
    }

    // The question, today, at the right.
    const pulse = live ? 0.5 + 0.5 * Math.sin(now / 420) : 0.6;
    const ring = 1 - 0.3 * fold;   // smaller beside the band
    const core = ctx.createRadialGradient(this.nodeX, this.nodeY, 0, this.nodeX, this.nodeY, 26 - 9 * fold);
    core.addColorStop(0, `rgba(${MINT},${0.26 + 0.12 * pulse})`); core.addColorStop(1, `rgba(${MINT},0)`);
    ctx.fillStyle = core; ctx.beginPath(); ctx.arc(this.nodeX, this.nodeY, 26 - 9 * fold, 0, TAU); ctx.fill();
    ctx.strokeStyle = `rgba(${MINT},0.9)`; ctx.lineWidth = 1.5;
    ctx.beginPath(); ctx.arc(this.nodeX, this.nodeY, 8 * ring, 0, TAU); ctx.stroke();
    ctx.fillStyle = `rgba(${MINT},0.95)`; ctx.beginPath(); ctx.arc(this.nodeX, this.nodeY, 3 * ring, 0, TAU); ctx.fill();
    if (stage === 'checking' || stage === 'repairing' || state.done) {
      const k = state.done ? 1 : ease(since(`stage:${stage}`) / 2.4);
      ctx.strokeStyle = `rgba(${MINT},0.95)`; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.arc(this.nodeX, this.nodeY, 12.5 * ring, -Math.PI / 2, -Math.PI / 2 + TAU * k); ctx.stroke();
    }
    if (!this.ambient) {
      ctx.font = `${this.narrow ? 11 : 11.5}px ${this.font}`; ctx.textAlign = 'center'; ctx.textBaseline = 'alphabetic';
      ctx.fillStyle = `rgba(${CREAM},${0.6 * rows})`;
      ctx.fillText(this.words.question, this.nodeX, this.nodeY + (this.narrow ? 28 : 31));
    }
    for (const {card, k, x, y} of cards) {
      if (rows < 0.5) break;
      const glow = ctx.createRadialGradient(x, y, 0, x, y, 11);
      glow.addColorStop(0, `rgba(${CREAM},${0.4 * k})`); glow.addColorStop(1, `rgba(${CREAM},0)`);
      ctx.fillStyle = glow; ctx.beginPath(); ctx.arc(x, y, 11, 0, TAU); ctx.fill();
      const s = 2.5 + 2.5 * k;
      ctx.fillStyle = `rgba(${CREAM},${0.4 + 0.6 * k})`;
      ctx.beginPath(); ctx.moveTo(x, y - s); ctx.lineTo(x + s, y); ctx.lineTo(x, y + s); ctx.lineTo(x - s, y); ctx.closePath(); ctx.fill();
      this.hits.push({id: `card:${card.id}`, title: card.title, x: x - 9, y: y - 9, w: 18, h: 18});
    }

    // The picked stroke, under the numbers: its own colour if it needs a membership.
    if (crest) {
      const y = this.laneY(crest.g), reach = this.laneH * 0.66;
      ctx.fillStyle = 'rgba(14,61,35,0.9)';   // room on both sides, among the others
      ctx.fillRect(crest.x - 4.5, y - reach, 9, reach * 2);
      ctx.fillStyle = this.names?.get(map.keys[this.picked])?.members ? `rgb(${GOLD})` : `rgb(${CREAM})`;
      ctx.fillRect(crest.x - 1.25, y - reach, 2.5, reach * 2);
      if (!citedItems.has(this.picked)) { ctx.beginPath(); ctx.arc(crest.x, y - reach, 3.5, 0, TAU); ctx.fill(); }
    }

    // Numbers on the cited sources, as in the text; each opens its source. Left to right, each
    // above or below its stroke, or moved aside along the row, with a short line back.
    ctx.font = `600 11px ${this.font}`;
    ctx.textAlign = 'center'; ctx.textBaseline = 'alphabetic';
    const marks = [...citedItems].map(([i, info]) => ({info, ...this.place(i, state.sources.get(info.id))}))
      .sort((a, b) => a.x - b.x);
    const taken = fold < 0.5 ? [{x: this.nodeX - 28, y: this.nodeY - 18, w: 56, h: 52}] : [];
    const clear = (x, y, w, h) => x >= this.left - 4 && y >= 1 && x + w <= this.w - 2 && y + h <= bottomY + 2
      && !taken.some(o => x < o.x + o.w + 2 && x + w + 2 > o.x && y < o.y + o.h + 2 && y + h + 2 > o.y);
    for (const {info, x, y} of marks) {
      const label = info.id.slice(1);
      const tone = membersOnly(state.sources.get(info.id)) ? GOLD : MINT;
      const k = ease(info.at / 0.5);
      const w = Math.max(17, ctx.measureText(label).width + 10), h = 16;
      const reach = this.half(0.42, 1.16);
      const spots = [];
      for (let step = 0; step < 8; step++) {
        for (const dx of step ? [step * (w + 3), -step * (w + 3)] : [0]) {
          spots.push([x - w / 2 + dx, y - reach - h - 2, step * 2], [x - w / 2 + dx, y + reach + 2, step * 2 + 1]);
        }
      }
      spots.sort((a, b) => a[2] - b[2]);
      let [bx, by] = spots.find(([sx, sy]) => clear(sx, sy, w, h)) || spots[0];
      bx = Math.max(2, Math.min(this.w - w - 2, bx));
      taken.push({x: bx, y: by, w, h});
      ctx.globalAlpha = k;
      if (Math.abs(bx + w / 2 - x) > 3) {
        ctx.strokeStyle = `rgba(${tone},0.6)`; ctx.lineWidth = 1;
        ctx.beginPath(); ctx.moveTo(x, by > y ? y + reach : y - reach); ctx.lineTo(bx + w / 2, by > y ? by : by + h); ctx.stroke();
      }
      const open = state.selected === info.id || this.hover?.id === info.id;
      ctx.fillStyle = open ? `rgb(${CREAM})` : `rgb(${tone})`;
      roundRect(ctx, bx, by, w, h, 4); ctx.fill();
      ctx.fillStyle = '#0b2f1b';
      ctx.fillText(label, bx + w / 2, by + 12);
      ctx.globalAlpha = 1;
      this.hits.push({id: info.id, source: true, x: bx - 3, y: by - 3, w: w + 6, h: h + 6});
      this.hits.push({id: info.id, source: true, x: x - 6, y: y - reach, w: 12, h: reach * 2});
    }
    // Candidates beside the map open their source too, while there is no answer yet.
    if (!state.done) for (const [i, info] of items) {
      if (citedItems.has(i) || !state.sources.has(info.id)) continue;
      const {x, y} = this.place(i, state.sources.get(info.id));
      this.hits.push({id: info.id, source: true, x: x - 6, y: y - span, w: 12, h: span * 2});
    }

    // What the pointer is on: the source's number, date and title, or the judgment card.
    if (this.hover) {
      const source = state.sources.get(this.hover.id);
      const text = this.hover.title ? `${this.words.card} · ${this.hover.title}`
        : source?.title ? `${this.hover.id.slice(1)} · ${(source.date || '').slice(0, 7).replace('-', '.')} · ${membersOnly(source) ? `${this.words.member} · ` : ''}${source.title}${openableUrl(source.url) ? ' ↗' : ''}`
        : '';
      if (text) {
        ctx.font = `12px ${this.font}`;
        const maxW = Math.min(this.w - 16, 340);
        let shown = text;
        while (ctx.measureText(shown).width > maxW - 16 && shown.length > 4) shown = shown.slice(0, -2);
        if (shown !== text) shown = shown.slice(0, -1) + '…';
        const w = ctx.measureText(shown).width + 16, h = 24;
        const x = Math.max(8, Math.min(this.w - w - 8, this.hover.x + this.hover.w / 2 - w / 2));
        const y = this.hover.y - h - 6 >= 4 ? this.hover.y - h - 6 : this.hover.y + this.hover.h + 6;
        ctx.fillStyle = 'rgba(6,28,16,0.94)'; roundRect(ctx, x, y, w, h, 6); ctx.fill();
        ctx.strokeStyle = `rgba(${MINT},0.4)`; ctx.lineWidth = 1; roundRect(ctx, x, y, w, h, 6); ctx.stroke();
        ctx.fillStyle = `rgba(${CREAM},0.95)`; ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic'; ctx.fillText(shown, x + 8, y + 16);
      }
    }

    const moving = this.fold !== this.foldTo || this.wave?.moving || live || (this.ambient && !this.reduce) || this.fading.size > 0 || now - this.lastActive < 2600
      || [...this.seen.values()].some(t => now - t < 1500);
    if (moving && this.visible) this.frame = requestAnimationFrame(t => this.draw(t));
  }
}

/**
 * One finished frame of the map, drawn once into `canvas` at `width`×`height` (scaled by `scale`):
 * what a saved image or PDF shows, numbers and all, with no observers and no animation. Returns
 * where each numbered stroke and its number landed, so a PDF can link them to their sources.
 */
export function paintAnswerMap(canvas, map, state, {width, height, scale = 1, font = 'system-ui, sans-serif', words = {}, fold = 0}) {
  const view = Object.create(AnswerMap.prototype);
  Object.assign(view, {
    canvas, ctx: canvas.getContext('2d'), map, reduce: true, ambient: false, words: {...WORDS, ...words},
    state: {live: false, stage: '', candidates: [], cards: [], cited: [], sources: new Map(), selected: null},
    seen: new Map(), fading: new Map(), hits: [], hover: null, fold, foldTo: fold, heights: null, picked: -1, near: [], wave: null, explore: false, visible: false, frame: 0, lastActive: 0, lastDraw: 0, font,
  });
  canvas.width = Math.round(width * scale);
  canvas.height = Math.round(height * scale);
  view.ctx.setTransform(scale, 0, 0, scale, 0, 0);
  view.layout(width, height);
  view.update(state);             // with reduce, everything has already arrived
  view.draw(performance.now());
  return view.hits.filter(hit => hit.source);
}

function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath();
}
