import test from 'node:test';
import assert from 'node:assert/strict';
import {readerSource, readerAnswer, sourceTypeLabel, sourceAccessNote, sourceCopyText, editionLinks} from '../src/source-access.js';
import {discoveryDetail} from '../src/discovery.js';
import {keepConversation, readHistory} from '../src/history.js';
import {afterPartial} from '../src/answer-draft.js';
import {additionalCitations, citationMap, citationTitle} from '../src/citation-map.js';

// Only synthetic metadata. No lesson or network access.
const lesson = {
  id: 'S1', title: 'AI Builders · 测试课节', date: '2026-12-01', author: 'AI Builders 课程团队',
  url: 'https://www.superlinear.academy/c/ai/sections/123/lessons/456',
  source_type: 'course-lesson', source_visibility: 'members-only', text_access: 'excerpt-only',
  membership_platform: 'circle', excerpt: '合成节选',
};
const extra = {
  public_copy_url: 'https://example.test/PRIVATE', membership_url: 'https://example.test/PRIVATE',
  source_path: 'PRIVATE', source_snapshot_sha256: 'PRIVATE', fragment_id: 'PRIVATE',
  reason: 'PRIVATE', speaker_name: 'PRIVATE', attribution_note: 'PRIVATE', full_text: 'PRIVATE',
};
const dirty = {...lesson, ...extra};
const answer = {status: 'answered', summary: '合成摘要[S1]', sections: [], sources: [dirty],
  editions: {S1: [{url: extra.public_copy_url, platform: 'Other'}]}};

test('the page and exports count all four citations while only public strokes enter the timeline', () => {
  const map = {byKey: new Map([['articles/sample', 9]]), byVideo: new Map([['sample00001', 0]])};
  const video = {id: 'S1', url: 'https://youtu.be/sample00001', date: '2024-02-02'};
  const article = {id: 'S2', public_copy_url: 'https://example.org/blob/main/corpus/articles/sample.md', date: '2026-01-01'};
  const last = {...lesson, id: 'S4', url: lesson.url + '7'};
  const layout = citationMap(map, {status: 'answered', sources: [video, article, {...dirty, id: 'S3'}, last]});
  assert.equal(layout.label, '引用了 4 份资料');
  assert.deepEqual(layout.cited, [{id: 'S1', item: 0}, {id: 'S2', item: 9}]);
  assert.equal(layout.span, '2024–2026 年');
  assert.deepEqual(layout.lessons, [{...lesson, id: 'S3'}, last]);
  assert.equal(citationTitle(last), '测试课节');
  assert.deepEqual(layout.unplaced, []);
  assert.equal(map.byKey.size, 1);
  assert.ok(!JSON.stringify(layout).includes('PRIVATE'));
});

test('section-level citations fill gaps without duplicating inline or discarded sources', () => {
  const section = {body: '合成文字[S3]', source_ids: ['S3', 'S1', 'S1', 'S5']};
  assert.deepEqual(additionalCitations(section, [lesson, {id: 'S3'}]), ['S1']);
  assert.deepEqual(additionalCitations({body: '[S1]', source_ids: ['S1']}, [lesson]), []);
});

test('map fallback preserves gaps, missing copies, repeated strokes and membership distinctions', () => {
  const map = {byKey: new Map(), byVideo: new Map([['sample00001', 2]])};
  const member = {...lesson, id: 'S6', text_access: 'public', url: 'https://example.org/old', public_copy_url: 'https://example.org/blob/x/corpus/%XY.md'};
  const video = {id: 'S3', url: 'https://youtu.be/sample00001'};
  const otherTime = {...video, id: 'S11', url: video.url + '?t=10'};
  const result = {status: 'sources-only', sources: [lesson, video, member, otherTime, {...lesson, url: 'http://example.org'}]};
  const layout = citationMap(map, result);
  assert.equal(layout.label, '找到 4 份资料');
  assert.deepEqual(layout.lessons, [lesson]);
  assert.deepEqual(layout.cited, [{id: 'S3', item: 2}]);
  assert.deepEqual(layout.unplaced, [member, otherTime]);
  assert.equal(citationTitle(member), member.title);
  assert.equal(layout.span, '');
  assert.deepEqual(citationMap(null, result).unplaced, [video, member, otherTime]);
  assert.deepEqual(citationMap(null, answer).lessons, [lesson]);
  assert.deepEqual(citationMap(map, answer).cited, []);
});

test('paid lessons have their own access label, a canonical lesson link and no alternate or public copy', () => {
  assert.deepEqual(readerSource(dirty), lesson);
  assert.equal(sourceTypeLabel(lesson), 'AI Builders · 付费课程');
  assert.equal(sourceAccessNote(lesson), '已购课的同学可以打开本节，查看完整讲解。');
  assert.deepEqual(editionLinks(answer, dirty), []);
  const text = sourceCopyText(dirty);
  assert.ok(text.includes(lesson.url) && text.includes(sourceTypeLabel(lesson)));
  assert.doesNotMatch(text, /PRIVATE|会员|公开文字稿/);
  const shared = {...dirty, excerpt: undefined};
  assert.deepEqual(readerAnswer({...answer, sources: [shared]}).sources, [readerSource(shared)]);
  assert.equal(readerSource(shared).excerpt, undefined);
});

test('broken lesson identity or access never falls through to the public source renderer', () => {
  for (const url of [
    lesson.url + '?copy=1', lesson.url + '#copy', lesson.url + '/', lesson.url + '/other',
    lesson.url.replace('https:', 'http:'), lesson.url.replace('www.', 'user@www.'),
    lesson.url.replace('academy/', 'academy.example.org/'), lesson.url.replace('/ai/', '/elsewhere/'),
    lesson.url.replace('123', '../123'), lesson.url.replace('456', 'abc'), extra.public_copy_url,
  ]) {
    assert.equal(readerSource({...dirty, url}), null);
    assert.equal(sourceCopyText({...dirty, url}), '');
  }
  for (const invalid of [{id: 'raw'}, {title: extra.public_copy_url}, {source_visibility: 'public'},
    {membership_platform: 'youtube'}, {source_type: 'video'}, {text_access: 'public'}, {text_access: undefined}]) {
    assert.equal(readerSource({...dirty, ...invalid}), null);
  }
});

test('display only a short supplied excerpt by Unicode code point, with no substitute for an invalid one', () => {
  const excerpt = '🧪'.repeat(180);
  assert.equal(readerSource({...lesson, excerpt}).excerpt, excerpt);
  for (const value of [excerpt + '长', extra.public_copy_url, null, {text: 'PRIVATE'}, ['PRIVATE']]) {
    assert.equal(readerSource({...dirty, excerpt: value}).excerpt, undefined);
  }
  assert.doesNotMatch(JSON.stringify(readerSource({...dirty, author: 'PRIVATE', date: 'PRIVATE'})), /PRIVATE/);
});

test('candidate, draft, final and discovery including follow-ups agree on the paid source fields', async t => {
  const raw = {...answer, candidates: [{id: 'S1', key: 'PRIVATE'}, {id: 'S2', key: 'fixture'}]};
  const projected = readerAnswer(raw);
  assert.deepEqual(projected.candidates, [{id: 'S2', key: 'fixture'}]);
  assert.deepEqual(afterPartial({previewSources: projected.sources}, readerAnswer(answer)).previewSources, [lesson]);
  assert.doesNotMatch(JSON.stringify(projected), /PRIVATE/);
  const turn = {question: '合成问题', answer};
  t.mock.method(globalThis, 'fetch', async () => Response.json({...turn, turns: [turn]}));
  const detail = await discoveryDetail('fixture');
  assert.deepEqual(detail.answer.sources, [lesson]);
  assert.deepEqual(detail.turns[0].answer.sources, [lesson]);
  assert.doesNotMatch(JSON.stringify(detail), /PRIVATE/);
});

test('browser history reads and writes only the paid source projection', t => {
  const item = {id: 'fixture', asked_at: '2026-12-01T00:00:00Z', question: '合成问题', result: answer};
  let stored = JSON.stringify([item]);
  const previous = globalThis.localStorage;
  t.after(() => { globalThis.localStorage = previous; });
  globalThis.localStorage = {getItem: () => stored, setItem: (_key, value) => { stored = value; }};
  assert.deepEqual(readHistory()[0].turns[0].result.sources, [lesson]);
  keepConversation(item);
  assert.doesNotMatch(stored, /PRIVATE/);
  assert.deepEqual(readHistory()[0].turns[0].result.sources, [lesson]);
});

test('an open transcript and its alternate edition are unchanged in a mixed answer', () => {
  const course = {...lesson, id: 'S2', url: 'https://example.test/course', text_access: 'public',
    public_copy_url: 'https://example.test/open'};
  const video = {...course, id: 'S3', source_type: 'video-transcript', membership_platform: 'youtube'};
  const alternate = {url: 'https://example.test/other', platform: 'Other'};
  const result = readerAnswer({...answer, sources: [dirty, course, video], editions: {...answer.editions, S3: [alternate]}});
  assert.deepEqual(result.sources, [lesson, course, video]);
  assert.deepEqual(editionLinks(result, video), [alternate]);
  assert.equal(sourceTypeLabel(course), '会员课程');
  assert.match(sourceAccessNote(course), /文字稿已公开/);
  assert.match(sourceCopyText(video), /会员视频/);
  assert.ok(sourceCopyText(video).includes(video.public_copy_url));
});
