// Turns an answer, or a conversation of several, into a picture of one screen, a long image or
// an A4 PDF, drawn on canvas in lizheng.ai's look. The picture of one screen is the question, the
// conclusion and the originals' names. The other two are the whole answer: the question first, then
// the answer, its limits, its map (the cited sources numbered as in the text; in a PDF each number
// opens its source) and the sources, then each follow-up the same way. All end with the 立正 seal, the
// answer's own page and a QR code to it (to ask.lizheng.ai when it has none). Loaded only when
// someone saves an answer.
import qrcode from 'qrcode-generator';
import {loadAnswerMap, paintAnswerMap, openableUrl} from './answer-map.js';
import {additionalCitations, citationMap, citationTitle, MAP_MIN} from './citation-map.js';
import {MARK_PATHS, MARK_TRANSFORM, MARK_VIEWBOX} from './mark.js';
import {isMembersOnly, isPaidLesson, memberJoinUrl, readerAnswer, sourceAccessNote, sourceTypeLabel} from './source-access.js';
import {sourceAttributionLabel} from './source-attribution.js';

const SITE = 'https://ask.lizheng.ai/';
const W = 1080;                                   // layout width; drawn at up to 2x
const PAD = 84;
const INNER = W - PAD * 2;
const PAGE_H = Math.round(W * 841.89 / 595.28);   // A4 at this width
const PAGE_TOP = 92, PAGE_BOTTOM = PAGE_H - 96;
const C = {
  ink: '#121613', ink2: '#343a35', muted: '#6c7069', faint: '#8d9088', line: '#e2ddd1',
  ivory: '#f8f5ee', paper: '#fcfbf7', sand: '#efe9dc', green: '#238343', greenText: '#1c6b37',
  greenTint: '#e4efe3', forest: '#0f3d23', onForest: '#f8f1e4', amber: '#7a5512', amberTint: '#f5ead3',
  member: '#79603f', memberTint: '#f3ead8',
};
const SERIF = '"Noto Serif SC", "Songti SC", "STSong", serif';
const SANS = '"PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", system-ui, -apple-system, "Segoe UI", sans-serif';
// Labels as on the page: AI synthesis is the default and goes unlabeled.
const KIND = {
  application: ['AI推演', C.amberTint, C.amber],
  personal: ['结合你的处境', C.amberTint, C.amber],
  source: ['材料里的观点', C.greenTint, C.greenText],
};
const font = (weight, size, family = SANS) => `${weight} ${size}px ${family}`;

// ---------- Text: inline runs, breakable units, lines ----------

const CJK = '⺀-鿿豈-﫿＀-￯　-〿';
const UNIT = new RegExp(`([${CJK}])|(\\s+)|([^\\s${CJK}]+)`, 'g');
const NO_START = new Set('，。、；：？！）」』”’》〉】…—·%,.;:?!)]}'.split(''));
const NO_END = new Set('（「『“‘《〈【([{'.split(''));

// Bold, citations [S3], links and code; other Markdown marks are dropped.
function inlineRuns(text, cites) {
  const out = [];
  const plain = value => value.replace(/\*\*|__|`/g, '').replace(/(^|[^*])\*(?!\*)/g, '$1');
  const pattern = /\*\*(.+?)\*\*|\[(S\d+)\](?!\()|\[([^\]]+)\]\([^)]*\)|`([^`]+)`/g;
  let last = 0, match;
  while ((match = pattern.exec(text))) {
    if (match.index > last) out.push({text: plain(text.slice(last, match.index))});
    if (match[1]) out.push({text: plain(match[1]), bold: true});
    else if (match[2]) { if (cites.has(match[2])) out.push({cite: cites.get(match[2])}); }
    else out.push({text: match[3] || match[4]});
    last = pattern.lastIndex;
  }
  if (last < text.length) out.push({text: plain(text.slice(last))});
  return out;
}

// The Markdown blocks answers use: paragraphs, lists and the odd heading.
function markdownBlocks(md) {
  const blocks = [];
  let para = [];
  const flush = () => { if (para.length) { blocks.push({text: para.join('')}); para = []; } };
  for (const raw of String(md || '').split('\n')) {
    const line = raw.trim();
    if (!line) { flush(); continue; }
    const item = line.match(/^(\d+[.、)]|[-*+•])\s+(.*)$/);
    if (item) {
      flush();
      blocks.push({text: item[2], marker: /^\d/.test(item[1]) ? item[1].replace(/[、)]$/, '.') : '•'});
      continue;
    }
    const heading = line.match(/^#{1,6}\s+(.*)$/);
    if (heading) { flush(); blocks.push({text: `**${heading[1]}**`}); continue; }
    para.push(line);
  }
  flush();
  return blocks;
}

function units(runs, style) {
  const out = [];
  for (const run of runs) {
    if (run.cite) { out.push({text: run.cite.id.slice(1), cite: true, member: isMembersOnly(run.cite), font: font(700, Math.round(style.size * 0.6))}); continue; }
    const f = font(run.bold ? 700 : style.weight, style.size, style.family);
    const color = run.bold ? style.strong || style.color : style.color;
    for (const m of run.text.matchAll(UNIT)) out.push({text: m[0], space: !!m[2], font: f, color});
  }
  return out;
}

function measure(ctx, unit) {
  ctx.font = unit.font;
  return ctx.measureText(unit.text).width + (unit.cite ? 12 : 0);
}

// Greedy lines with Chinese line-break rules: closing punctuation never starts
// a line and opening punctuation never ends one. A URL or word wider than the
// line breaks by character.
function wrap(ctx, items, width) {
  const lines = [];
  let line = [], x = 0;
  const push = () => { while (line.length && line.at(-1).space) line.pop(); lines.push(line); line = []; x = 0; };
  const place = unit => {
    const w = measure(ctx, unit);
    if (unit.space && !line.length) return;
    if (x + w > width && line.length) {
      if (NO_START.has(unit.text)) { line.push({...unit, w}); x += w; return; }
      const carry = line.length > 1 && NO_END.has(line.at(-1).text) ? line.pop() : null;
      push();
      if (unit.space) return;
      if (carry) { line.push(carry); x += carry.w; }
    }
    line.push({...unit, w}); x += w;
  };
  for (const unit of items) {
    if (!unit.cite && !unit.space && unit.text.length > 1 && measure(ctx, unit) > width) {
      for (const ch of unit.text) place({...unit, text: ch});
    } else place(unit);
  }
  if (line.length) push();
  return lines;
}

const lineWidth = line => line.reduce((sum, u) => sum + u.w, 0);

function roundRect(c, x, y, w, h, r) {
  c.beginPath();
  c.moveTo(x + r, y);
  c.arcTo(x + w, y, x + w, y + h, r);
  c.arcTo(x + w, y + h, x, y + h, r);
  c.arcTo(x, y + h, x, y, r);
  c.arcTo(x, y, x + w, y, r);
  c.closePath();
}

function drawSeal(c, x, y, width, color) {
  const s = width / MARK_VIEWBOX[0];
  c.save();
  c.translate(x, y);
  c.scale(s, s);
  c.translate(...MARK_TRANSFORM.translate);
  c.scale(...MARK_TRANSFORM.scale);
  c.fillStyle = color;
  for (const d of MARK_PATHS) c.fill(new Path2D(d));
  c.restore();
}

function drawLine(c, line, x, mid, size) {
  c.textBaseline = 'middle';
  for (const u of line) {
    if (u.cite) {
      const h = Math.round(size * 0.72), w = u.w - 4, top = mid - size * 0.62;
      c.fillStyle = u.member ? C.memberTint : C.greenTint; roundRect(c, x + 2, top, w, h, 5); c.fill();
      c.fillStyle = u.member ? C.member : C.greenText; c.font = u.font; c.textAlign = 'center';
      c.fillText(u.text, x + 2 + w / 2, top + h / 2 + 1);
      c.textAlign = 'left';
    } else {
      c.font = u.font; c.fillStyle = u.color; c.fillText(u.text, x, mid);
    }
    x += u.w;
  }
}

function fitEllipsis(c, text, width, force = false) {
  if (!force && c.measureText(text).width <= width) return text;
  let out = text;
  while (out.length > 1 && c.measureText(`${out}…`).width > width) out = out.slice(0, -1);
  return `${out}…`;
}

const plainUrl = url => String(url || '').replace(/^https?:\/\/(www\.)?/, '').replace(/\/$/, '');

// ---------- Rows: the unit of layout and of page breaks ----------

const gap = h => ({h, gap: true, draw() {}});

function textRows(ctx, runs, style, {indent = 0, marker = '', width = INNER} = {}) {
  const lines = wrap(ctx, units(runs, style), width - indent);
  const lh = Math.round(style.size * style.lh);
  return lines.map((line, i) => ({
    h: lh,
    keep: style.keep,
    draw(c, y, dx = 0) {
      if (marker && i === 0) {
        c.textBaseline = 'middle'; c.font = font(700, style.size, style.family); c.fillStyle = C.green;
        c.fillText(marker, PAD + dx + 4, y + lh / 2);
      }
      drawLine(c, line, PAD + dx + indent, y + lh / 2, style.size);
    },
  }));
}

function header() {
  return {h: 150, draw(c, y) {
    c.fillStyle = C.forest; c.fillRect(0, y, W, 150);
    drawSeal(c, PAD, y + 50, 96, C.onForest);
    c.textBaseline = 'middle'; c.fillStyle = C.onForest; c.font = font(900, 40, SERIF);
    c.fillText('问问立正', PAD + 96 + 22, y + 76);
    c.font = font(400, 24); c.fillStyle = 'rgba(248,241,228,0.72)'; c.textAlign = 'right';
    c.fillText('ask.lizheng.ai', W - PAD, y + 78);
    c.textAlign = 'left';
  }};
}

// A section heading with its kind badge after the last line, or under it when
// the line is full.
function headingRows(ctx, heading, kind) {
  const style = {size: 34, lh: 1.5, weight: 700, family: SERIF, color: C.ink, keep: true};
  if (!KIND[kind]) {
    const lh = Math.round(style.size * style.lh);
    return wrap(ctx, units([{text: heading}], style), INNER).map(line => ({h: lh, keep: true, draw(c, y) { drawLine(c, line, PAD, y + lh / 2, style.size); }}));
  }
  const [label, bg, fg] = KIND[kind];
  ctx.font = font(500, 20);
  const bw = ctx.measureText(label).width + 28;
  const lines = wrap(ctx, units([{text: heading}], style), INNER);
  const lh = Math.round(style.size * style.lh);
  const badge = (c, x, mid) => {
    c.fillStyle = bg; roundRect(c, x, mid - 17, bw, 34, 17); c.fill();
    c.fillStyle = fg; c.font = font(500, 20); c.textBaseline = 'middle'; c.fillText(label, x + 14, mid + 1);
  };
  const rows = lines.map((line, i) => ({h: lh, keep: true, draw(c, y) {
    drawLine(c, line, PAD, y + lh / 2, style.size);
    if (i === lines.length - 1 && lineWidth(line) + 18 + bw <= INNER) badge(c, PAD + lineWidth(line) + 18, y + lh / 2);
  }}));
  if (!lines.length || lineWidth(lines.at(-1)) + 18 + bw > INNER) rows.push({h: 44, keep: true, draw(c, y) { badge(c, PAD, y + 22); }});
  return rows;
}

function limitsRow(ctx, text, cites) {
  const lines = textRows(ctx, inlineRuns(text.replace(/\[?\b(S\d+)\b\]?/g, '[$1]'), cites), {size: 23, lh: 1.75, weight: 400, color: C.muted}, {width: INNER - 56});
  const h = 28 + 36 + lines.reduce((sum, r) => sum + r.h, 0) + 24;
  return {h, draw(c, y) {
    c.fillStyle = C.sand; roundRect(c, PAD, y, INNER, h, 20); c.fill();
    c.fillStyle = C.ink2; c.font = font(700, 23); c.textBaseline = 'middle';
    c.fillText('这个回答的边界', PAD + 28, y + 28 + 14);
    let cy = y + 28 + 36;
    for (const row of lines) { row.draw(c, cy, 28); cy += row.h; }
  }};
}

function sourceRow(ctx, source, number) {
  const style = {size: 27, weight: 600, color: C.ink};
  const all = wrap(ctx, units([{text: citationTitle(source) || ''}], style), INNER - 70);
  const titleLines = all.slice(0, 2);
  const access = sourceAccessNote(source);
  const type = sourceTypeLabel(source);
  const meta = [type, sourceAttributionLabel(source), source.date?.slice(0, 10) || '日期未标明', source.timecode ? `从 ${source.timecode} 开始` : ''].filter(Boolean).join(' · ');
  // An image cannot be clicked, so the address must be readable in full: when it does not fit
  // after the details (a video with a start time, say), it gets lines of its own.
  const url = plainUrl(source.url);
  ctx.font = font(400, 21);
  const urlLines = ctx.measureText(`${meta} · ${url}`).width <= INNER - 70 ? null
    : wrap(ctx, units([{text: url}], {size: 21, weight: 400, color: C.greenText}), INNER - 70);
  const metaLines = urlLines ? wrap(ctx, units([{text: meta}], {size: 21, weight: 400, color: C.muted}), INNER - 70) : [];
  const h = 24 + titleLines.length * 40 + 34 + (urlLines ? (metaLines.length - 1 + urlLines.length) * 30 : 0) + 24 + (access ? 34 : 0);
  return {h, link: source.url, draw(c, y) {
    c.fillStyle = C.line; c.fillRect(PAD, y, INNER, 2);
    // Members' content is gold, as on the page and the map.
    const member = isMembersOnly(source);
    c.fillStyle = member ? C.memberTint : C.greenTint; roundRect(c, PAD, y + 26, 44, 44, 10); c.fill();
    c.fillStyle = member ? C.member : C.greenText; c.font = font(700, 22); c.textAlign = 'center'; c.textBaseline = 'middle';
    c.fillText(number, PAD + 22, y + 49);
    c.textAlign = 'left';
    let ty = y + 24;
    titleLines.forEach((line, i) => {
      c.font = font(600, 27); c.fillStyle = C.ink;
      const text = line.map(u => u.text).join('');
      c.fillText(i === 1 && all.length > 2 ? fitEllipsis(c, text, INNER - 70, true) : text, PAD + 70, ty + 20);
      ty += 40;
    });
    c.font = font(400, 21); c.fillStyle = C.muted;
    if (urlLines) {
      for (const [index, line] of metaLines.entries()) {
        if (index) ty += 30;
        drawLine(c, line, PAD + 70, ty + 17, 21);
      }
      for (const line of urlLines) { ty += 30; drawLine(c, line, PAD + 70, ty + 17, 21); }
    } else {
      const metaText = `${meta} · `;
      c.fillText(metaText, PAD + 70, ty + 17);
      c.fillStyle = C.greenText;
      c.fillText(url, PAD + 70 + c.measureText(metaText).width, ty + 17);
    }
    if (access) { c.font = font(400, 21); c.fillStyle = C.amber; c.fillText(access, PAD + 70, ty + 51); }
  }};
}

// The page's map, with the page's numbers and from as many originals (MAP_MIN). Every original,
// on it or not, is in the list of sources right under it.
const MAP_W = 600, MAP_H = 258;
function mapRow(map, result, kind) {
  const {cited, plotted, label, span} = citationMap(map, result);
  if (plotted.length < MAP_MIN) return null;
  const scale = INNER / MAP_W, mapH = Math.round(MAP_H * scale), top = 54;
  const art = document.createElement('canvas');
  const hits = paintAnswerMap(art, map, {live: false, done: true, stage: 'done', candidates: [], cards: [], cited,
    sources: new Map(plotted.map(source => [source.id, source])), selected: null}, {width: MAP_W, height: MAP_H, scale: scale * 2, font: SANS});
  const urls = new Map(plotted.map(source => [source.id, openableUrl(source.url)]));
  const links = kind === 'pdf' ? hits.filter(hit => urls.get(hit.id))
    .map(hit => ({x: PAD + hit.x * scale, y: top + hit.y * scale, w: hit.w * scale, h: hit.h * scale, url: urls.get(hit.id)})) : [];
  const h = top + mapH + 20;
  return {h, links, draw(c, y) {
    const glow = c.createLinearGradient(PAD, 0, PAD + INNER, 0);
    glow.addColorStop(0, '#0b2f1b'); glow.addColorStop(0.62, C.forest); glow.addColorStop(1, '#1a5132');
    c.fillStyle = glow; roundRect(c, PAD, y, INNER, h, 18); c.fill();
    c.textBaseline = 'middle'; c.textAlign = 'left';
    c.fillStyle = C.onForest; c.font = font(600, 25);
    c.fillText(label, PAD + 28, y + 35);
    c.font = font(400, 20); c.textAlign = 'right';
    const hint = kind === 'pdf' ? '点编号打开原文' : '编号与正文一致';
    const member = plotted.some(isMembersOnly) ? '图上金色编号需会员  ·  ' : '';
    c.fillText(`图中 ${plotted.length} 份${span ? ` · ${span}` : ''}   ${member}${hint}`, PAD + INNER - 28, y + 35);
    c.textAlign = 'left';
    c.drawImage(art, PAD, y + top, INNER, mapH);
  }};
}

// The footer's QR code opens this answer's own page when it has one, otherwise the place to ask.
function qrPainter(link) {
  const qr = qrcode(0, 'M');
  qr.addData(link || SITE);
  qr.make();
  const n = qr.getModuleCount();
  return (c, x, y, size) => {
    const cell = size / (n + 4);
    c.fillStyle = '#ffffff'; roundRect(c, x - 6, y - 6, size + 12, size + 12, 14); c.fill();
    c.fillStyle = C.ink;
    for (let r = 0; r < n; r++) {
      for (let col = 0; col < n; col++) {
        if (qr.isDark(r, col)) c.fillRect(x + (col + 2) * cell, y + (r + 2) * cell, Math.ceil(cell), Math.ceil(cell));
      }
    }
  };
}

function footerRow(link = '', paid = false, several = false) {
  const h = 260;
  const paintQr = qrPainter(link);
  return {h, link: link || SITE, footer: true, draw(c, y) {
    c.fillStyle = C.paper; c.fillRect(0, y, W, h);
    c.fillStyle = C.line; c.fillRect(0, y, W, 2);
    drawSeal(c, PAD, y + 56, 78, C.green);
    c.textBaseline = 'middle';
    c.fillStyle = C.ink; c.font = font(900, 32, SERIF); c.fillText('问问立正', PAD + 78 + 18, y + 76);
    c.fillStyle = C.ink2; c.font = font(400, 25); c.fillText(link ? link.replace(/^https:\/\//, '') : '在 ask.lizheng.ai 问你自己的问题', PAD, y + 138);
    c.fillStyle = C.muted; c.font = font(400, 19);
    c.fillText(paid ? 'AI整理，不是本人实时回复。' : 'AI根据立正公开的文章和视频整理，不是本人实时回复；', PAD, y + 182);
    c.fillText('重要的判断，请回到原文核对。', PAD, y + 210);
    const size = 168, qx = W - PAD - size, qy = y + 34;
    paintQr(c, qx, qy, size);
    c.fillStyle = C.muted; c.font = font(500, 18); c.textAlign = 'center';
    c.fillText(link ? (several ? '扫码看这段对话' : '扫码看这条回答') : '扫码提问', qx + size / 2, qy + size + 28);
    c.textAlign = 'left';
  }};
}

// The day the question was asked; an answer kept from before that was recorded has none.
const dayOf = date => (date ? `${date.getFullYear()}年${date.getMonth() + 1}月${date.getDate()}日` : '');

// One answer: its conclusion, sections and limits, then its map and its sources.
function answerRows(ctx, {result, personal, map, kind}) {
  // Never compress gaps left by a missing citation in an older answer.
  const cites = new Map((result.sources || []).map(s => [s.id, s]));
  const paid = result.sources?.some(isPaidLesson);
  const rows = [];
  for (const block of markdownBlocks(result.summary)) {
    rows.push(...textRows(ctx, inlineRuns(block.text, cites), {size: 32, lh: 1.75, weight: 600, color: C.ink, strong: C.ink}));
  }
  for (const section of result.sections || []) {
    const label = section.kind === 'application' && personal ? 'personal' : section.kind;
    rows.push(gap(46), ...headingRows(ctx, section.heading, label), gap(8));
    markdownBlocks(section.body).forEach((block, i) => {
      if (i) rows.push(gap(16));
      rows.push(...textRows(ctx, inlineRuns(block.text, cites),
        {size: 29, lh: 1.85, weight: 400, color: C.ink2, strong: C.ink},
        block.marker ? {indent: 40, marker: block.marker} : {}));
    });
    const remaining = additionalCitations(section, result.sources || []);
    if (remaining.length) rows.push(...textRows(ctx, [{text: '出处 '}, ...remaining.map(id => ({cite: cites.get(id)}))],
      {size: 23, lh: 1.8, weight: 400, color: C.muted}));
  }
  if (result.limitations) rows.push(gap(44), limitsRow(ctx, result.limitations, cites));
  const mapped = mapRow(map, result, kind);
  if (mapped) rows.push(gap(44), mapped);
  if (result.sources?.length) {
    rows.push(gap(54), {h: 52, keep: true, draw(c, y) {
      c.textBaseline = 'middle';
      c.fillStyle = C.ink; c.font = font(700, 34, SERIF); c.fillText('出处', PAD, y + 26);
      c.fillStyle = C.faint; c.font = font(400, 21);
      c.fillText(`回答依据的${result.sources.length}份${paid ? '原文' : '公开原文'}`, PAD + 88, y + 28);
    }}, gap(10));
    result.sources.forEach(source => {
      rows.push(sourceRow(ctx, source, source.id.slice(1)));
      if (isMembersOnly(source) && source.text_access === 'public' && source.public_copy_url) {
        const copyRows = textRows(ctx, [{text: `公开文字稿：${plainUrl(source.public_copy_url)}`}], {size: 19, lh: 1.5, weight: 400, color: C.greenText}, {indent: 70});
        rows.push(...copyRows.map(row => ({...row, link: source.public_copy_url})), gap(14));
      }
    });
    const join = memberJoinUrl(result.sources);
    if (join) {
      const joinRows = textRows(ctx, [{text: '观看会员完整视频：加入 YouTube 频道会员（与 Founding 提问额度不同）'}], {size: 21, lh: 1.6, weight: 600, color: C.greenText});
      rows.push(gap(12), ...joinRows.map(row => ({...row, link: join})));
    }
  }
  return rows;
}

function layout(ctx, {question, result, date, personal, link, map, kind, other, after, turns = []}) {
  const rows = [header(), gap(62)];
  // Someone else's question (別人在问什么, or an answer someone shared) is not the reader's own. A
  // follow-up saved by itself says what it followed: alone, it may not say what it is about.
  const lead = after ? `接着「${after}」追问` : other ? '有人问' : '你的问题';
  rows.push(...textRows(ctx, [{text: lead}], {size: 23, lh: 1.6, weight: 600, color: C.greenText, keep: true}), gap(6));
  rows.push(...textRows(ctx, [{text: question}], {size: 44, lh: 1.5, weight: 700, family: SERIF, color: C.ink}));
  const paid = [result, ...turns.map(turn => turn.result)].some(value => value.sources?.some(isPaidLesson));
  const label = result.status === 'sources-only' ? (paid ? '找到的材料' : '找到的公开材料') : (paid ? 'AI整理' : 'AI根据立正公开的文章和视频整理');
  const meta = [label, dayOf(date)].filter(Boolean).join(' · ');
  rows.push(gap(14), ...textRows(ctx, [{text: meta}], {size: 21, lh: 1.6, weight: 400, color: C.faint}));
  const rule = {h: 2, draw(c, y) { c.fillStyle = C.line; c.fillRect(PAD, y, INNER, 2); }};
  rows.push(gap(30), rule, gap(34), ...answerRows(ctx, {result, personal, map, kind}));
  for (const turn of turns) {
    rows.push(gap(64), {h: 3, keep: true, draw(c, y) { c.fillStyle = C.ink; c.fillRect(PAD, y, INNER, 3); }}, gap(40));
    rows.push(...textRows(ctx, [{text: '追问'}], {size: 23, lh: 1.6, weight: 600, color: C.greenText, keep: true}), gap(4));
    rows.push(...textRows(ctx, [{text: turn.question}], {size: 38, lh: 1.5, weight: 700, family: SERIF, color: C.ink}), gap(24));
    rows.push(...answerRows(ctx, {result: turn.result, personal: turn.personal, map, kind}));
  }
  rows.push(gap(56), footerRow(link, paid, turns.length > 0));
  return rows;
}

// ---------- One screen ----------

// 3:4, what a phone shows whole and chat apps do not shrink to a strip (2026-12-22): the question,
// the conclusion, the originals' names, and the code to the rest. The type steps down until it all
// fits; past the smallest size the conclusion ends in an ellipsis and the code has the rest.
const CARD_H = 1440, CARD_HEAD = 132, CARD_FOOT = 232;
function cardLines(ctx, {question, result, turns = []}, [q, a]) {
  const text = value => String(value || '').replace(/\[S\d+\](?!\()/g, '');
  const lines = (runs, style, width = INNER) => wrap(ctx, units(runs, style), width);
  const title = lines([{text: question}], {size: q, weight: 700, family: SERIF, color: C.ink});
  const answer = markdownBlocks(text(result.summary)).map(block => lines(inlineRuns(block.text, new Map()), {size: a, weight: 500, color: C.ink, strong: C.ink}));
  const small = {size: 27, weight: 400, color: C.muted, strong: C.ink2};
  const sources = result.sources || [];
  // Their numbers are those on the band over them.
  const names = sources.slice(0, 3).map(source => `${'①②③④⑤⑥⑦⑧⑨'[Number(source.id.slice(1)) - 1] || ''}${citationTitle(source)}`);
  const notes = [];
  if (sources.length) notes.push(lines([{text: `引用${sources.length}份原文：`, bold: true}, {text: names.join('；') + (sources.length > 3 ? '等' : '')}], small));
  if (turns.length) notes.push(lines([{text: turns.length > 1 ? `接着追问了${turns.length}次：` : '接着追问：', bold: true}, {text: turns.map(turn => turn.question).join('；')}], small));
  // The names and follow-ups are a taste: two or three lines, never the whole picture.
  const clipped = notes.map(note => clip(ctx, note, turns.length ? 2 : 3));
  return {title, answer: answer.flat(), notes: clipped, q, a};
}

function clip(ctx, lines, most) {
  if (lines.length <= most) return lines;
  const kept = lines.slice(0, most), end = [...kept.at(-1)];
  const mark = {...end.at(-1), text: '…', space: false};
  mark.w = measure(ctx, mark);
  while (end.length > 1 && lineWidth(end) + mark.w > INNER) end.pop();
  while (end.length > 1 && (end.at(-1).space || NO_START.has(end.at(-1).text))) end.pop();
  return [...kept.slice(0, -1), [...end, mark]];
}

// Every material in one band, those this answer draws on lit and numbered: what the page shows over
// their names. It takes the room a short conclusion leaves, and is left out where there is none.
const CARD_BAND = 168;
function drawBand(c, map, result, y) {
  const {cited, plotted} = citationMap(map, result);
  if (!plotted.length) return;
  const art = document.createElement('canvas'), width = 600, scale = W / width;
  paintAnswerMap(art, map, {live: false, done: true, stage: 'done', candidates: [], cards: [], cited,
    sources: new Map(plotted.map(source => [source.id, source])), selected: null}, {width, height: CARD_BAND / scale, scale: scale * 1.5, font: SANS, fold: 1});
  const glow = c.createLinearGradient(0, 0, W, 0);
  glow.addColorStop(0, '#0b2f1b'); glow.addColorStop(0.62, C.forest); glow.addColorStop(1, '#1a5132');
  c.fillStyle = glow; c.fillRect(0, y, W, CARD_BAND);
  c.drawImage(art, 0, y, W, CARD_BAND);
}

function renderCard(ctx, data, map) {
  const {link, other, after, result, turns = []} = data;
  const room = CARD_H - CARD_HEAD - CARD_FOOT - 72 - 44;
  const noteH = 44, heights = set => {
    const notes = set.notes.reduce((sum, note) => sum + note.length * noteH, 0) + (set.notes.length ? 36 + 26 + (set.notes.length - 1) * 8 : 0);
    const title = 46 + set.title.length * Math.round(set.q * 1.4) + 34;
    return {notes, title, answer: set.answer.length * Math.round(set.a * 1.7)};
  };
  const sizes = [[80, 50], [74, 47], [68, 44], [62, 41], [56, 38], [50, 36], [46, 34], [42, 32]];
  // The first size at which it fits, passing over one that leaves a character or two of the question
  // alone on its last line, unless none does better.
  const tried = sizes.map(size => { const lines = cardLines(ctx, data, size); return {set: lines, h: heights(lines)}; });
  const fitting = tried.filter(one => one.h.title + one.h.answer + one.h.notes <= room);
  const whole = one => one.set.title.length < 2 || lineWidth(one.set.title.at(-1)) > INNER * 0.25;
  let {set, h} = fitting.find(whole) || fitting[0] || tried.at(-1);
  if (h.title > room * 0.6) { set.title = clip(ctx, set.title, Math.floor((room * 0.6 - 80) / Math.round(set.q * 1.4))); h = heights(set); }
  const fits = Math.floor((room - h.title - h.notes) / Math.round(set.a * 1.7));
  if (set.answer.length > fits) set.answer = clip(ctx, set.answer, Math.max(1, fits));

  const {canvas, c} = canvasFor(CARD_H, 1.5);
  c.fillStyle = C.forest; c.fillRect(0, 0, W, CARD_HEAD);
  drawSeal(c, PAD, 42, 84, C.onForest);
  c.textBaseline = 'middle'; c.fillStyle = C.onForest; c.font = font(900, 38, SERIF);
  c.fillText('问问立正', PAD + 84 + 20, CARD_HEAD / 2 + 1);
  c.font = font(400, 25); c.fillStyle = 'rgba(248,241,228,0.72)'; c.textAlign = 'right';
  c.fillText('ask.lizheng.ai', W - PAD, CARD_HEAD / 2 + 1);
  c.textAlign = 'left';

  let y = CARD_HEAD + 72;
  c.font = font(600, 27); c.fillStyle = C.greenText;
  c.fillText(fitEllipsis(c, after ? `接着「${after}」追问` : other ? '有人问' : '我问', INNER), PAD, y + 14);
  y += 46;
  for (const line of set.title) { const lh = Math.round(set.q * 1.4); drawLine(c, line, PAD, y + lh / 2, set.q); y += lh; }
  y += 34;
  for (const line of set.answer) { const lh = Math.round(set.a * 1.7); drawLine(c, line, PAD, y + lh / 2, set.a); y += lh; }
  if (set.notes.length) {
    // At the foot of the page, over the code they belong with; what room is left is over them.
    y = CARD_H - CARD_FOOT - 44 - (h.notes - 36);
    const banded = map && room - h.title - h.answer - h.notes >= CARD_BAND + 24;
    if (banded) drawBand(c, map, result, y - CARD_BAND + 2);
    else { c.fillStyle = C.line; c.fillRect(PAD, y, INNER, 2); }
    y += 26;
    set.notes.forEach((note, i) => { if (i) y += 8; for (const line of note) { drawLine(c, line, PAD, y + noteH / 2, 27); y += noteH; } });
  }

  const top = CARD_H - CARD_FOOT, size = 160;
  c.fillStyle = C.paper; c.fillRect(0, top, W, CARD_FOOT);
  c.fillStyle = C.line; c.fillRect(0, top, W, 2);
  qrPainter(link)(c, W - PAD - size, top + (CARD_FOOT - size) / 2, size);
  c.textBaseline = 'middle'; c.fillStyle = C.ink; c.font = font(700, 34);
  c.fillText(!link ? '扫码问你自己的问题' : turns.length ? '扫码看完整对话和出处' : '扫码看完整回答和出处', PAD, top + 80);
  c.fillStyle = C.muted; c.font = font(400, 24);
  const paid = [result, ...turns.map(turn => turn.result)].some(value => value.sources?.some(isPaidLesson));
  c.fillText(paid ? 'AI整理，不是立正本人实时回复' : 'AI根据立正公开的文章和视频整理，', PAD, top + 130);
  c.fillText([paid ? '' : '不是本人实时回复', dayOf(data.date)].filter(Boolean).join(' · '), PAD, top + 164);
  return canvas;
}

// ---------- Rendering ----------

function canvasFor(height, scale) {
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(W * scale);
  canvas.height = Math.round(height * scale);
  const c = canvas.getContext('2d');
  c.scale(scale, scale);
  c.fillStyle = C.ivory;
  c.fillRect(0, 0, W, height);
  return {canvas, c};
}

function renderLong(rows) {
  const height = rows.reduce((sum, row) => sum + row.h, 0);
  // iOS caps canvas area near 16.7M pixels and a side at 16384; stay under both at any length.
  const scale = Math.min(2, Math.sqrt(15e6 / (W * height)), 16000 / height);
  const {canvas, c} = canvasFor(height, scale);
  let y = 0;
  for (const row of rows) { row.draw(c, y); y += row.h; }
  return canvas;
}

// Pages break between rows. A kept row (a heading) moves with the next real
// row, and gaps are never carried to the top of a page.
function paginate(rows) {
  const pages = [];
  let page = [], y = 0;
  const following = i => {
    let h = 0;
    for (let j = i + 1; j < rows.length; j++) { h += rows[j].h; if (!rows[j].gap && !rows[j].keep) break; }
    return h;
  };
  rows.forEach((row, i) => {
    if (row.gap && !page.length && pages.length) return;
    const need = row.h + (row.keep ? following(i) : 0);
    if (y + need > PAGE_BOTTOM && page.length) {
      pages.push(page); page = []; y = PAGE_TOP;
      if (row.gap) return;
    }
    page.push({row, y});
    y += row.h;
  });
  if (page.length) pages.push(page);
  return pages;
}

function renderPages(rows, question) {
  const pages = paginate(rows);
  return pages.map((items, index) => {
    const {canvas, c} = canvasFor(PAGE_H, 2);
    const links = [];
    for (const {row, y} of items) {
      row.draw(c, y);
      if (row.link) links.push(row.footer ? {x: 0, y, w: W, h: row.h, url: row.link} : {x: PAD, y, w: INNER, h: row.h, url: row.link});
      for (const link of row.links || []) links.push({...link, y: y + link.y});
    }
    c.textBaseline = 'middle'; c.font = font(400, 18); c.fillStyle = C.faint;
    if (index) c.fillText(fitEllipsis(c, `问问立正 · ${question}`, INNER - 160), PAD, 46);
    c.textAlign = 'right';
    c.fillText(`ask.lizheng.ai · ${index + 1} / ${pages.length}`, W - PAD, PAGE_H - 44);
    c.textAlign = 'left';
    return {canvas, links};
  });
}

const toBlob = (canvas, type, quality) => new Promise((resolve, reject) => {
  canvas.toBlob(blob => (blob ? resolve(blob) : reject(new Error('canvas'))), type, quality);
});

// ---------- A minimal PDF: one JPEG per A4 page, plus link annotations ----------

function latin1(text) {
  const bytes = new Uint8Array(text.length);
  for (let i = 0; i < text.length; i++) bytes[i] = text.charCodeAt(i) & 0xff;
  return bytes;
}

function utf16Hex(text) {
  let hex = 'FEFF';
  for (let i = 0; i < text.length; i++) hex += text.charCodeAt(i).toString(16).padStart(4, '0');
  return hex.toUpperCase();
}

const pdfString = url => String(url).replace(/[^\x20-\x7E]/g, ch => encodeURIComponent(ch)).replace(/([\\()])/g, '\\$1');
const num = value => String(Math.round(value * 100) / 100);

async function makePdf(pages, title) {
  const PW = 595.28, PH = 841.89, sx = PW / W, sy = PH / PAGE_H;
  const chunks = [], offsets = [];
  let offset = 0;
  const push = data => {
    const bytes = typeof data === 'string' ? latin1(data) : data;
    chunks.push(bytes);
    offset += bytes.length;
  };
  const object = (id, write) => { offsets[id] = offset; push(`${id} 0 obj\n`); write(); push('\nendobj\n'); };
  const pageId = i => 4 + i * 3, contentId = i => 5 + i * 3, imageId = i => 6 + i * 3;
  const total = 3 + pages.length * 3;
  const images = await Promise.all(pages.map(async p => new Uint8Array(await (await toBlob(p.canvas, 'image/jpeg', 0.9)).arrayBuffer())));
  push('%PDF-1.4\n%\xE2\xE3\xCF\xD3\n');
  object(1, () => push('<< /Type /Catalog /Pages 2 0 R >>'));
  object(2, () => push(`<< /Type /Pages /Kids [${pages.map((_, i) => `${pageId(i)} 0 R`).join(' ')}] /Count ${pages.length} >>`));
  object(3, () => push(`<< /Title <${utf16Hex(title)}> /Creator (ask.lizheng.ai) /Producer (ask.lizheng.ai) >>`));
  pages.forEach((page, i) => {
    const annots = page.links.map(l => `<< /Type /Annot /Subtype /Link /Rect [${num(l.x * sx)} ${num(PH - (l.y + l.h) * sy)} ${num((l.x + l.w) * sx)} ${num(PH - l.y * sy)}] /Border [0 0 0] /A << /S /URI /URI (${pdfString(l.url)}) >> >>`).join(' ');
    object(pageId(i), () => push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PW} ${PH}] /Resources << /XObject << /Im${i} ${imageId(i)} 0 R >> /ProcSet [/PDF /ImageC] >> /Contents ${contentId(i)} 0 R${annots ? ` /Annots [${annots}]` : ''} >>`));
    const content = `q ${PW} 0 0 ${PH} 0 0 cm /Im${i} Do Q`;
    object(contentId(i), () => push(`<< /Length ${content.length} >>\nstream\n${content}\nendstream`));
    object(imageId(i), () => {
      push(`<< /Type /XObject /Subtype /Image /Width ${page.canvas.width} /Height ${page.canvas.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${images[i].length} >>\nstream\n`);
      push(images[i]);
      push('\nendstream');
    });
  });
  const xref = offset;
  push(`xref\n0 ${total + 1}\n0000000000 65535 f \n`);
  for (let id = 1; id <= total; id++) push(`${String(offsets[id]).padStart(10, '0')} 00000 n \n`);
  push(`trailer\n<< /Size ${total + 1} /Root 1 0 R /Info 3 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
  return new Blob(chunks, {type: 'application/pdf'});
}

// ---------- Entry ----------

async function ensureFonts({question, result, turns = []}) {
  if (!document.fonts?.load) return;
  const headings = ['问问立正出处', ...[{question, result}, ...turns].flatMap(turn => [turn.question, ...(turn.result.sections || []).map(s => s.heading)])].join('');
  await Promise.all([
    document.fonts.load(font(700, 34, SERIF), headings),
    document.fonts.load(font(900, 40, SERIF), '问问立正'),
  ]).catch(() => {});
}

/** kind: 'card' (one screen), 'long' (the whole answer in one image) or 'pdf'. `turns`: the follow-ups
 *  after it, for a conversation; `after`: the question an answer saved by itself followed. */
export async function exportAnswer(kind, data) {
  await ensureFonts(data);
  const ctx = document.createElement('canvas').getContext('2d');
  const read = {...data, result: readerAnswer(data.result), turns: (data.turns || []).map(turn => ({...turn, result: readerAnswer(turn.result)}))};
  const base = `问问立正-${data.question.replace(/[\\/:*?"<>|\s]+/g, '').slice(0, 18) || '回答'}`;
  // Without a public layout the citation list still works.
  const map = await loadAnswerMap().catch(() => null);
  if (kind === 'card') return {blob: await toBlob(renderCard(ctx, read, map), 'image/png'), name: `${base}.png`, type: 'image/png'};
  const rows = layout(ctx, {...read, map, kind});
  if (kind === 'long') return {blob: await toBlob(renderLong(rows), 'image/png'), name: `${base}-长图.png`, type: 'image/png'};
  const pages = renderPages(rows, data.question);
  return {blob: await makePdf(pages, `问问立正：${data.question}`), name: `${base}.pdf`, type: 'application/pdf'};
}
