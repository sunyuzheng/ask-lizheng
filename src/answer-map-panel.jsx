import React, {useEffect, useMemo, useRef, useState} from 'react';
import {AnswerMap, loadAnswerMap, membersOnly, sourceItem} from './answer-map.js';
import {citationMap, MAP_MIN} from './citation-map.js';

/**
 * What the stream has shown so far, in the map's terms: every candidate the answer may draw on,
 * and the sources it cites with the numbers its text uses. The final answer numbers its sources
 * 1 to n afresh, so a cited source finds its light by its own public copy, never by number.
 * Saved answers carry only their sources.
 */
export function answerMapState(map, message, live, selected = null, layout = citationMap(map, message.result)) {
  const result = message.result;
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

/**
 * The answer map with what it means: steps while the answer is found, then what the answer
 * used. `live` while the stream runs; afterwards the cited sources keep their numbers, and a
 * number opens the same card as a citation in the text. `selected` is the source opened last,
 * whichever way; its light is marked.
 *
 * Under a finished answer it comes after the text, and only when it has something to show
 * (2026-12-22, the owner: 往后放): with one or two originals on it, their names under the
 * conclusion say as much in less room.
 */
export function AnswerMapPanel({message, live = false, selected = null, onSelect}) {
  const canvas = useRef(null);
  const view = useRef(null);
  const select = useRef(onSelect);
  select.current = onSelect;
  const [map, setMap] = useState(null);
  const [failed, setFailed] = useState(false);
  const layout = useMemo(() => citationMap(map, message.result), [map, message.result]);
  const showMap = live || layout.plotted.length >= MAP_MIN;
  const other = !!(message.shared || message.public);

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
    view.current = new AnswerMap(canvas.current, map, {onSelect: (id, options) => select.current?.(id, options), reduce, words});
    return () => { view.current?.destroy(); view.current = null; };
  }, [map, showMap, other]);

  const state = useMemo(() => (map ? answerMapState(map, message, live, selected, layout) : null),
    [map, layout, message.previewSources, message.mapCandidates, message.approach, message.partial, message.result, message.progress?.stage, live, selected]);
  useEffect(() => { if (state) view.current?.update(state); }, [state, showMap, other]);

  const step = (message.steps?.length || 0) - 1;
  const steps = step >= 0 && <ol className="answer-map-steps" aria-label="处理步骤">
    {message.steps.map((label, index) => <li key={index} className={index < step ? 'done' : 'current'} aria-current={index === step ? 'step' : undefined}>{label}</li>)}
  </ol>;
  if (live && failed) return <div className="answer-map-fallback">{steps}</div>;
  const found = message.mapCandidates?.length || message.previewSources?.length || 0;
  const cards = state?.cards || [];
  const {plotted, span, label} = layout;
  if (!showMap) return null;
  return <figure className={`answer-map ${live ? 'answer-map-live' : 'answer-map-done'}`}>
    {!live && <div className="map-top"><strong>{label}</strong></div>}
    <div className="answer-map-stage">
      <canvas ref={canvas} aria-hidden="true"/>
    </div>
    <figcaption>
      {live ? steps : <p className="answer-map-legend">图中 {plotted.length} 份{span && ` · ${span}`}　点编号看是哪份原文
        {plotted.some(membersOnly) && <span className="answer-map-member">图中金色编号需会员</span>}
      </p>}
      {live && (found > 0 || cards.length > 0) && <p className="answer-map-counts">
        {found > 0 && <span>{found}份候选材料</span>}
        {cards.map(card => <span key={card.id} className="answer-map-card"><i aria-hidden="true"/>判断卡：{card.title}</span>)}
      </p>}
      {live && <p className="answer-map-legend">每道细线是一份资料，越往右越新。</p>}
    </figcaption>
  </figure>;
}

/**
 * The start screen's map: every material, turning slowly, with the sources of one recent public
 * answer lit (`sources`, null while it loads). Not pointed at; the list beside it chooses.
 */
export function AmbientMap({sources}) {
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
    view.current = new AnswerMap(canvas.current, map, {ambient: true, reduce});
    return () => { view.current?.destroy(); view.current = null; };
  }, [map]);

  useEffect(() => {
    if (!map || !view.current) return;
    const candidates = citationMap(map, {sources}).cited;
    view.current.update({live: false, done: false, stage: 'ambient', candidates, cards: [], cited: [], sources: new Map(), selected: null});
  }, [map, sources]);

  return <div className="ambient-map"><canvas ref={canvas} aria-hidden="true"/></div>;
}
