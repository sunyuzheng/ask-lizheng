import test from 'node:test';
import assert from 'node:assert/strict';
import {discoveryDetail} from '../src/discovery.js';
import {shownSpeakers, sourceAttributionLabel, sourceCredit, withoutExcerpt} from '../src/source-attribution.js';
import {editionLinks, sourceCopyText, sourceReason, sourceTypeLabel} from '../src/source-access.js';

const synthetic = {
  id:'S1', title:'Synthetic fixture', url:'https://example.org/fixture',
  data_layer:'raw', speaker_id:'guest:fixture', speaker_name:'Synthetic speaker', speaker_status:'root-reviewed',
  speaker_classification:'mixed-or-unresolved', fragment_id:'fixture#turn-1', source_snapshot_sha256:'a'.repeat(64),
  participant_names:'Synthetic speaker', participant_entity_ids:'guest:fixture; guest:other',
  participant_aliases:'Fixture; Example', participant_metadata_basis:'reviewed-public-metadata',
  speech_act:'substantive', content_origin:'speaker-attributed-speech', generation_method:'source-original',
  transcript_quality:'ai-text-reviewed',
};
test('an audio transcript is labelled as an audio source', () => {
  assert.equal(sourceTypeLabel({source_type:'audio-transcript',source_visibility:'public'}), '音频原稿');
  assert.equal(sourceTypeLabel({source_type:'guest-appearance-catalog',data_layer:'structured'}), '节目目录');
});
test('a reason adds specific information or is omitted', () => {
  assert.equal(sourceReason({reason:'可回到原文核对这部分判断'}), '');
  assert.equal(sourceReason({}), '');
  assert.equal(sourceReason({reason:'先核对条件'}), '先核对条件');
});
test('editions belong to a final source, never to an earlier candidate with the same number', () => {
  const link = {url:'https://example.org/other', platform:'YouTube', title:'Synthetic alternate'};
  const result = {sources:[synthetic], editions:{S1:[link, link, {...link,url:synthetic.url}, {...link,url:'javascript:void 0'},
    {...link,url:'https://somebody@example.org/'}, null]}};
  assert.deepEqual(editionLinks(result, synthetic), [link]);
  assert.deepEqual(editionLinks(result, {...synthetic,url:'https://example.org/candidate'}), []);
  assert.deepEqual(editionLinks(null, synthetic), []);
  assert.deepEqual(editionLinks({sources:[synthetic]}, synthetic), []);
});
async function detail(sources) {
  const prior = globalThis.fetch;
  globalThis.fetch = async (url, options) => {
    assert.equal(url, '/api/ask-lizheng/discovery/detail?public_id=fixture');
    assert.equal(options.credentials, 'omit');
    assert.equal(options.cache, 'no-store');
    return {ok:true, json:async () => ({question:'Synthetic question', answer:{summary:'Synthetic summary', sections:[], sources, limitations:'Synthetic limit'}})};
  };
  try {return await discoveryDetail('fixture');} finally {globalThis.fetch = prior;}
}
test('discovery cache retains every declared attribution field byte-for-byte', async () => {
  const actual = (await detail([synthetic])).answer.sources[0];
  for (const field of ['data_layer','speaker_id','speaker_name','speaker_status','speaker_classification','fragment_id','source_snapshot_sha256',
    'participant_names','participant_entity_ids','participant_aliases','participant_metadata_basis','speech_act','content_origin','generation_method']) {
    assert.equal(actual[field], synthetic[field], field);
  }
});
test('discovery ignores undeclared fields and non-string attribution values', async () => {
  const actual = (await detail([{...synthetic, internal_only:'excluded', participant_entity_ids:['guest:fixture'], participant_aliases:null, speech_act:42}])).answer.sources[0];
  for (const field of ['internal_only','participant_entity_ids','participant_aliases','speech_act']) assert.equal(Object.hasOwn(actual, field), false);
  assert.equal(actual.speaker_id, synthetic.speaker_id);
});
test('invalid discovery source identity or URL is rejected', async () => {
  const actual = (await detail([{...synthetic,id:'not-source'},{...synthetic,url:'http://example.org/fixture'}])).answer.sources;
  assert.equal(actual.length, 0);
});
test('named raw speaker label and copy agree after discovery sanitizing', async () => {
  const actual = (await detail([synthetic])).answer.sources[0];
  assert.equal(sourceAttributionLabel(actual), '发言：Synthetic speaker');
  assert.ok(sourceCopyText(actual).includes('发言：Synthetic speaker'));
  assert.ok(sourceCopyText(actual).includes('未逐句听校'));
});
test('unknown raw speaker remains unknown in label and copy', () => {
  const actual = {...synthetic,speaker_id:'unknown',speaker_name:''};
  assert.equal(sourceAttributionLabel(actual), '说话人待核');
  assert.ok(sourceCopyText(actual).includes('说话人待核'));
  assert.equal(sourceCopyText(actual).includes('发言：'), false);
});
test('derived AI attribution wins over an inherited named speaker', () => {
  const actual = {...synthetic,data_layer:'derived',author:'AI',speaker_id:'yuzheng',speaker_name:'Synthetic author'};
  assert.equal(sourceAttributionLabel(actual), 'AI整理');
  assert.ok(sourceCopyText(actual).includes('AI整理'));
  assert.equal(sourceCopyText(actual).includes('发言：'), false);
});
test('derived publisher adaptation uses existing presentation label', () => {
  const actual = {...synthetic,data_layer:'derived',author:'Synthetic publisher',content_origin:'published-editorial-adaptation',generation_method:'source-declared-adaptation'};
  assert.equal(sourceAttributionLabel(actual), '整理稿');
  assert.ok(sourceCopyText(actual).includes('整理稿'));
});
test('legacy mixed classification retains unresolved label without inventing a speaker', () => {
  const actual = {id:'S1',title:'Synthetic legacy',url:'https://example.org/legacy',speaker_classification:'mixed-or-unresolved'};
  assert.equal(sourceAttributionLabel(actual), '多人发言 · 说话人待核');
  assert.ok(sourceCopyText(actual).includes('多人发言 · 说话人待核'));
  assert.equal(sourceAttributionLabel({source_type:'community-post'}), '');
});

const talk = (...turns) => ({...synthetic, speaker_id: 'unknown', speaker_name: '', author: '说话人待核', attribution_note: '',
  excerpt: turns.map(([name, basis, text], i) => `00:00:0${i} ${name}（${basis}；${basis === '未确认' ? '未分类' : '陈述'}）：${text}`).join(' ')});
test('a conversation names whoever its excerpt attributes, as the owner decided 2026-12-21', () => {
  const one = talk(['合成主持', '来源文字归属已核对', '这一段都是同一个人在讲。']);
  assert.equal(sourceAttributionLabel(one), '发言：合成主持');
  assert.ok(sourceCopyText(one).includes('发言：合成主持'));
  assert.equal(sourceCredit(one), '');
  const two = talk(['合成主持', '声纹自动比对', '你怎么看这件事？'], ['合成嘉宾 Guest', '声纹自动比对', '我觉得先做起来。'], ['合成主持', '声纹自动比对', '好。']);
  assert.equal(sourceAttributionLabel(two), '发言：合成主持、合成嘉宾 Guest');
});
test('a short unconfirmed line leaves the names; mostly unconfirmed says so; nothing attributed names nobody', () => {
  assert.equal(sourceAttributionLabel(talk(['合成主持', '声纹自动比对', '先把条件讲清楚再下判断。'], ['说话人待定', '未确认', '对'])), '发言：合成主持');
  assert.equal(sourceAttributionLabel(talk(['合成主持', '声纹自动比对', '好'], ['说话人待定', '未确认', '这一长段没有人确认过是谁说的。'])), '发言：合成主持；多处待核');
  assert.equal(sourceAttributionLabel(talk(['说话人待定', '未确认', '不知道是谁说的。'])), '说话人待核');
  assert.deepEqual(shownSpeakers({excerpt: '没有逐句标注的一段文字（陈述）：不算。'}), {names: [], gap: false});
});
test('a page without excerpts keeps who spoke in them', () => {
  const mixed = talk(['合成老师（Synthetic Xu）', '声纹自动比对', '好'], ['说话人待定', '未确认', '这一长段没有人确认过是谁说的。']);
  const bare = withoutExcerpt(mixed);
  assert.equal('excerpt' in bare, false);
  assert.equal(sourceAttributionLabel(bare), sourceAttributionLabel(mixed));
  assert.equal(sourceAttributionLabel(bare), '发言：合成老师（Synthetic Xu）；多处待核');
  assert.deepEqual(withoutExcerpt({id: 'S1', excerpt: 'x', speaker_id: 'yuzheng', speaker_name: '立正'}), {id: 'S1', speaker_id: 'yuzheng', speaker_name: '立正'});
});
