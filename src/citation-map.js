import {sourceItem} from './answer-map.js';
import {isPaidLesson, readerSource} from './source-access.js';

// From how many originals on it the map says more than their names do, on the page and in what is saved.
export const MAP_MIN = 3;

// Only the public collection has timeline coordinates. Keep the answer's own
// numbering even if several citations share one stroke or the layout is offline.
export function citationMap(map, result) {
  const sources = (result?.sources || []).map(readerSource).filter(Boolean);
  const cited = [], lessons = [], unplaced = [], plotted = [];
  const used = new Set();
  for (const source of sources) {
    if (isPaidLesson(source)) {
      lessons.push(source);
      continue;
    }
    const item = map ? sourceItem(map, source) : -1;
    if (item < 0 || used.has(item)) {
      unplaced.push(source);
      continue;
    }
    used.add(item);
    cited.push({id: source.id, item});
    plotted.push(source);
  }
  const lead = result?.status === 'answered' ? '引用了' : '找到';
  const years = plotted.map(source => source.date?.slice(0, 4)).filter(year => /^\d{4}$/.test(year)).sort();
  const span = years.length && years.length === plotted.length
    ? (years[0] === years.at(-1) ? years[0] : `${years[0]}–${years.at(-1)}`) + ' 年' : '';
  return {sources, cited, plotted, lessons, unplaced, span, label: `${lead} ${sources.length} 份资料`};
}

// A section may have both inline citations and other sources supplied at section level.
export function additionalCitations(section, sources) {
  const inline = new Set(Array.from((section.body || '').matchAll(/\[(S\d+)\](?!\()/g), match => match[1]));
  return [...new Set(section.source_ids || [])].filter(id => !inline.has(id) && sources.some(source => source.id === id));
}

// Every source a section draws on, in the text's order: those marked in its lines, then the rest.
export function sectionCitations(section, sources) {
  const marked = Array.from((section.body || '').matchAll(/\[(S\d+)\](?!\()/g), match => match[1]);
  return [...new Set([...marked, ...additionalCitations(section, sources)])].filter(id => sources.some(source => source.id === id));
}

// Where the course is already above the link, lead with the lesson number.
export function citationTitle(source) {
  return isPaidLesson(source) ? source.title.replace(/^AI Builders\s*·\s*(?=\S)/, '') : source.title;
}
