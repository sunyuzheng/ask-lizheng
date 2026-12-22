import React, {useEffect, useMemo, useRef, useState} from 'react';
import {AnswerMap, loadAnswerMap, loadAnswerMapNames, membersOnly, sourceItem} from './answer-map.js';
import {citationMap} from './citation-map.js';

/**
 * What the stream has shown so far, in the map's terms: every candidate the answer may draw on,
 * and the sources it cites with the numbers its text uses. The final answer numbers its sources
 * 1 to n afresh, so a cited source finds its light by its own public copy, never by number.
 * Saved answers carry only their sources.
 */
export function answerMapState(map, message, live, selected = null) {
  const result = message.result, layout = citationMap(map, result);
  const shown = result ? layout.sources : [...(message.previewSources || []), ...(message.partial?.sources || [])];
  const sources = new Map(shown.map(source => [source.id, source]));
  const candidates = result ? [] : message.mapCandidates?.length
    ? message.mapCandidates.map(row => ({id: row.id, item: sourceItem(map, null, row.key)}))
    : (message.previewSources || []).map(source => ({id: source.id, item: sourceItem(map, source)}));
  // While it is written, the partial answer keeps the candidates' numbers; afterwards the answer's own.
  const cited = result ? layout.cited : (message.partial?.sources || [])
    .map(source => ({id: source.id, item: candidates.find(row => row.id === source.id)?.item ?? sourceItem(map, source)}));
  const cards = result ? [] : (message.approach?.cards || []).filter(card => map.cardIndex.has(card.id));
  return {
    live: live && !result, done: !!result,
    stage: result ? 'done' : message.progress?.stage || '',
    candidates, cards, cited, sources, selected,
  };
}

const KIND = {v: '视频', d: '对谈', w: '文章', r: '回复', c: '课程', b: '书', x: '对话'};
const openHeight = () => Math.round(Math.max(282, Math.min(324, innerWidth * 0.46)));
const BAND_HEIGHT = 78;
const POINTS = !!globalThis.matchMedia?.('(hover: hover)').matches;
const count = value => value.toLocaleString('en-US');

/**
 * What to read next after these originals: the materials nearest to them, those near several first.
 * It is a suggestion beside the answer, never one of its sources.
 */
export function nearOriginals(map, names, cited, most = 8) {
  const score = new Map(), taken = new Set(cited.map(row => names.get(map.keys[row.item])?.title));
  for (const {item} of cited) (names.get(map.keys[item])?.near || []).forEach((key, rank) => {
    if (map.byKey.has(key) && !taken.has(names.get(key)?.title)) score.set(key, (score.get(key) || 0) + 6 - rank);
  });
  return [...score].sort((a, b) => b[1] - a[1]).slice(0, most).map(([key]) => map.byKey.get(key));
}

/** What the finger is on: its day, form and title, the original one tap away, its neighbours either side. */
function Reading({map, names, near, item, onStep, onSource}) {
  const place = near.indexOf(item);
  const named = names?.get(map.keys[item]);
  const day = map.d?.[item] >= 0 ? new Date(Date.UTC(map.years[0], 0, 1 + map.d[item])).toISOString().slice(0, 10).replaceAll('-', '.') : '';
  return <div className="map-reading">
    <div className="map-reading-text" aria-live="polite">
      <small>{place >= 0 && <b>相近 {place + 1}/{near.length}</b>}{[day, KIND[map.kinds?.[item]]].filter(Boolean).join(' · ')}{named?.members && <em>需会员</em>}</small>
      {named?.url
        ? <a href={named.url} target="_blank" rel="noopener noreferrer" onClick={() => onSource(named.url)}><span>{named.title}</span></a>
        : <p>{names ? named?.title || '这一份暂时读不到标题' : '正在读标题…'}</p>}
    </div>
    {near.length > 1 && <div className="map-reading-step">
      <button type="button" aria-label="上一份相近的" onClick={() => onStep(-1)}>‹</button>
      <button type="button" aria-label="下一份相近的" onClick={() => onStep(1)}>›</button>
    </div>}
  </div>;
}

/**
 * The map an answer came from, one object from the question to the originals (2026-12-22, the
 * owner: 又觉得很惊艳，又觉得很有用). Asking opens the band of the start screen into its rows, where
 * the search is seen; as the conclusion arrives it folds into a band again, now with the numbers
 * of the originals, over their names. Opened there, every stroke tells what it is and leads to its
 * original: the rest of what he has said, beside what this answer used.
 *
 * `live` while the stream runs. A number opens the same card as a citation in the text.
 */
export function AnswerMapPanel({message, live = false, selected = null, onSelect, onEvent}) {
  const canvas = useRef(null);
  const view = useRef(null);
  const calls = useRef({});
  const [map, setMap] = useState(null);
  const [failed, setFailed] = useState(false);
  const [open, setOpen] = useState(false);
  const [names, setNames] = useState(null);
  const [item, setItem] = useState(-1);
  const figure = useRef(null);
  const layout = useMemo(() => citationMap(map, message.result || {sources: message.partial?.sources}), [map, message.result, message.partial?.sources]);
  const written = live && !!(message.partial?.summary || message.partial?.sections?.length);
  const folded = live ? written : !open;
  const showMap = live || layout.plotted.length > 0;
  const other = !!(message.shared || message.public);
  const near = useMemo(() => (map && names ? nearOriginals(map, names, layout.cited) : []), [map, names, layout.cited]);
  const original = url => onEvent?.('original', url);
  calls.current = {
    select: onSelect,
    open: i => {
      if (i < 0) { if (!live) unfold(); return; }
      const url = names?.get(map.keys[i])?.url;
      if (url) { original(url); window.open(url, '_blank', 'noopener'); }
    },
  };

  useEffect(() => {
    let alive = true;
    loadAnswerMap().then(data => { if (alive) setMap(data); }, () => { if (alive) setFailed(true); });
    return () => { alive = false; };
  }, []);

  useEffect(() => {
    if (!map || !canvas.current) return undefined;
    const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    // The question at the timeline's right end: the reader's own, or someone else's (a shared or a public answer).
    const words = {question: other ? '这个问题' : '你的问题'};
    // It starts as the band, wherever it is first seen: under a question it opens from there.
    view.current = new AnswerMap(canvas.current, map, {reduce, words, fold: 1, heights: {open: openHeight(), band: BAND_HEIGHT},
      onSelect: (id, options) => calls.current.select?.(id, options), onPick: setItem, onOpen: i => calls.current.open(i)});
    return () => { view.current?.destroy(); view.current = null; };
  }, [map, showMap, other]);

  useEffect(() => { view.current?.setFold(folded ? 1 : 0); }, [folded, map, showMap, other]);
  useEffect(() => {
    if (!view.current) return;
    view.current.names = names;
    view.current.setExplore(open && !live);
    if (open && !live) {
      view.current.setNear(near);
      if (item >= 0) view.current.pick(item);
    }
  }, [open, live, names, near, item, map, showMap]);
  // The first thing to read is one of those near, once they are known and nothing was picked yet.
  useEffect(() => { if (open && item < 0 && names) setItem(near[0] ?? layout.cited[0]?.item ?? -1); }, [open, names, near]);
  // Opened, all of it is on screen: over the question box where that stays at the foot of the page.
  useEffect(() => {
    if (!open) return undefined;
    const timer = setTimeout(() => {
      const box = figure.current?.getBoundingClientRect();
      if (!box) return;
      const foot = document.querySelector('.dock');
      const floor = foot && getComputedStyle(foot).position === 'sticky' ? foot.getBoundingClientRect().top : innerHeight;
      const by = Math.min(box.bottom + 12 - floor, box.top - 72);
      if (by > 0) window.scrollBy({top: by, behavior: window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth'});
    }, 740);
    return () => clearTimeout(timer);
  }, [open]);

  const state = useMemo(() => (map ? answerMapState(map, message, live, selected) : null),
    [map, message.previewSources, message.mapCandidates, message.approach, message.partial, message.result, message.progress?.stage, live, selected]);
  useEffect(() => { if (state) view.current?.update(state); }, [state, showMap, other]);

  // While there is no conclusion yet, what was found is read out one by one, each at its stroke:
  // the wait shows what the answer will stand on.
  const [turn, setTurn] = useState(0);
  const finds = live && !written ? (message.previewSources || []).filter(source => source.title) : [];
  const find = finds.length ? finds[turn % finds.length] : null;
  useEffect(() => {
    if (finds.length < 2) return undefined;
    const timer = setInterval(() => setTurn(value => value + 1), 1300);
    return () => clearInterval(timer);
  }, [finds.length > 1]);
  useEffect(() => { if (live && map) view.current?.pick(find ? sourceItem(map, find) : -1); }, [live, map, find?.url]);

  function unfold() {
    if (!open) {
      onEvent?.('open');
      loadAnswerMapNames().then(setNames, () => setNames(new Map()));
    }
    setOpen(!open);
  }
  const step = by => { const from = near.indexOf(item); setItem(near[from < 0 ? 0 : (from + by + near.length) % near.length]); };

  const at = (message.steps?.length || 0) - 1;
  const steps = at >= 0 && <ol className="answer-map-steps" aria-label="处理步骤">
    {message.steps.map((label, index) => <li key={index} className={index < at ? 'done' : 'current'} aria-current={index === at ? 'step' : undefined}>{label}</li>)}
  </ol>;
  if (live && failed) return <div className="answer-map-fallback">{steps}</div>;
  if (!showMap) return null;
  const found = message.mapCandidates?.length || message.previewSources?.length || 0;
  const cards = state?.cards || [];
  const {plotted, lessons} = layout;
  const total = map ? count(map.keys.length) : '';
  return <figure ref={figure} className={`answer-map ${folded ? 'answer-map-band' : 'answer-map-open'} ${live ? 'answer-map-live' : 'answer-map-done'}`}>
    {(!live || (written && plotted.length > 0)) && <div className="map-top">
      <p><b>{total} 份</b>资料里的 <b>{plotted.length} 份</b>{lessons.length > 0 && `，另有 ${lessons.length} 节课`}</p>
      {!live && <button type="button" aria-expanded={open} onClick={unfold}>{open ? '收起' : '看他还讲过什么'}<i className={open ? 'up' : undefined} aria-hidden="true"/></button>}
    </div>}
    {open && !live && <Reading map={map} names={names} near={near} item={item} onStep={step} onSource={original}/>}
    <div className="answer-map-stage" style={{height: BAND_HEIGHT}}>
      <canvas ref={canvas} aria-hidden="true"/>
    </div>
    <figcaption className={folded ? 'folded' : undefined}><div>
      {live && steps}
      {live && <p className="map-find" key={find ? find.url : 'none'}>{find && <><b>找到</b>{find.title}</>}</p>}
      {live && <p className="answer-map-counts">
        <span>{found > 0 ? `${total} 份资料，找到 ${found} 份候选` : `正在翻 ${total} 份资料，每道细线是一份，越往右越新`}</span>
        {cards.map(card => <span key={card.id} className="answer-map-card"><i aria-hidden="true"/>判断卡：{card.title}</span>)}
      </p>}
      {!live && <p className="answer-map-legend">亮着的几份和这条回答相近，用箭头逐份看。{POINTS ? '在图上移动能看到每一份的标题，点一下打开。' : '手指在图上左右滑，看别的。'}
        {plotted.some(membersOnly) && <span className="answer-map-member">图中金色编号需会员</span>}
      </p>}
    </div></figcaption>
  </figure>;
}

/**
 * The start screen's map: every material, with the sources of one recent public answer lit
 * (`sources`, null while it loads). In its rows beside the list on a wide screen; on a phone the
 * band, which opens when a question is asked.
 */
export function AmbientMap({sources, band = false}) {
  const canvas = useRef(null);
  const view = useRef(null);
  const [map, setMap] = useState(null);

  useEffect(() => {
    let alive = true;
    loadAnswerMap().then(data => { if (alive) setMap(data); }, () => {});
    return () => { alive = false; };
  }, []);

  useEffect(() => {
    if (!map || !canvas.current) return undefined;
    const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    view.current = new AnswerMap(canvas.current, map, {ambient: true, reduce, fold: band ? 1 : 0});
    return () => { view.current?.destroy(); view.current = null; };
  }, [map, band]);

  useEffect(() => {
    if (!map || !view.current) return;
    const candidates = citationMap(map, {sources}).cited;
    view.current.update({live: false, done: false, stage: 'ambient', candidates, cards: [], cited: [], sources: new Map(), selected: null});
  }, [map, sources, band]);

  return <div className={band ? 'ambient-map ambient-band' : 'ambient-map'}><canvas ref={canvas} aria-hidden="true"/></div>;
}
