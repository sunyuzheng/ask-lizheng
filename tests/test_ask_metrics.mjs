import test from 'node:test';
import assert from 'node:assert/strict';
import {analyticsRoute, askMetrics, waitBucket, whenVisible} from '../src/ask-metrics.js';
import {appClient} from '../src/in-app.js';

const metrics = () => {
  const marks = [], events = [];
  const page = askMetrics({surface: 'app', mark: m => marks.push(m), track: (name, data) => events.push({name, data})});
  return {page, marks, events};
};

test('only shell tokens distinguish app surfaces, including mini program on Android', () => {
  assert.equal(appClient('Android 16 Chrome/140'), '');
  assert.equal(appClient('iPhone Mobile/15E148 Safari'), '');
  assert.equal(appClient('iPhone Mobile/15E148 AskLizhengApp/1.2'), 'ios');
  assert.equal(appClient('Macintosh Mobile/15E148 AskLizhengApp/1.2'), 'ios');
  assert.equal(appClient('Android 16 Chrome/140 AskLizhengApp/1.3'), 'android');
  assert.equal(appClient('Android MicroMessenger miniProgram'), 'mini');
  assert.equal(appClient('AskLizhengApp/4'), 'unknown');
});

test('analytics receives only a bounded route on initial handoff and after URL changes', () => {
  const origin = 'https://ask.lizheng.ai';
  globalThis.location = {origin};
  try {
    for (const type of ['pageview', 'event']) {
      for (const [url, path] of [['/?q=PRIVATE#q=PRIVATE', '/'], ['/s/date/PRIVATE?token=PRIVATE', '/shared'],
        ['/q/PRIVATE#q=PRIVATE', '/shared'], ['/unexpected/PRIVATE', '/']]) {
        assert.deepEqual(analyticsRoute({type, url: origin + url}), {type, url: origin + path});
      }
    }
  } finally { delete globalThis.location; }
});

test('first-visible buckets are half-open and only one bucket enters the page counts', () => {
  assert.deepEqual([0, 4999, 5000, 14999, 15000, 29999, 30000].map(waitBucket),
    ['lt5', 'lt5', '5_15', '5_15', '15_30', '15_30', 'ge30']);
  const {page, marks, events} = metrics();
  page.sharedVisible(); page.sharedVisible();
  page.edit(); page.edit();
  const turn = page.submit({from: 'typed', shared: true, followup: true, started: performance.now() - 8_000});
  turn.result('answered'); // The result came in while it was off screen.
  assert.ok(!marks.includes('first'));
  turn.visible(); turn.visible(); turn.abandon('navigation');
  const next = page.submit({from: 'followup', followup: true, started: performance.now() - 40_000});
  next.visible(); next.visible(); next.result('answered'); next.error('connection_lost');
  assert.deepEqual(marks.filter(name => name.startsWith('first')), ['first', 'first_5_15']);
  assert.deepEqual(events.filter(e => e.name === 'Ask First Visible').map(e => e.data.wait), ['5_15', 'ge30']);
  for (const name of ['editor', 'shared_view', 'shared_ask', 'ask_typed', 'ask_followup']) {
    assert.equal(marks.filter(mark => mark === name).length, 1);
  }
  assert.equal(marks.filter(m => m === 'answer').length, 2);
  assert.ok(!marks.includes('failed') && !marks.includes('abandon'));
});

test('each attempt has one terminal outcome and never forwards untrusted values', () => {
  const {page, marks, events} = metrics();
  const send = (from, retry = false) => page.submit({started: 0, from, retry});
  const stopped = send('home');
  stopped.abandon('pagehide'); stopped.abandon('navigation'); stopped.error('invalid_stream');
  send('home', true).error('relay_timeout');
  send('page').error('network_quota');
  send('clarify').error('quota_exhausted');
  send('card').result('sources-only', true);
  send('PRIVATE').error('PRIVATE');
  send('PRIVATE').result('PRIVATE');
  send('PRIVATE').abandon('PRIVATE');
  page.emptyQuota(); page.emptyQuota();
  assert.equal(marks.filter(m => m === 'abandon').length, 2);
  assert.equal(marks.filter(m => m === 'retry').length, 1);
  assert.equal(marks.filter(m => m === 'ask_home').length, 1);
  assert.equal(marks.filter(m => m === 'failed').length, 4);
  assert.equal(marks.filter(m => m === 'quota').length, 3);
  assert.ok(events.every(e => e.data.surface === 'app' && Object.keys(e.data).length <= 2));
  assert.ok(!JSON.stringify({events, marks}).includes('PRIVATE'));
});

test('offscreen and background summaries cannot count, including after a repair or unmount', () => {
  const document = globalThis.document = new EventTarget();
  document.visibilityState = 'hidden';
  let observe = 0, seen = 0, callback;
  globalThis.IntersectionObserver = class {
    constructor(fn) { callback = fn; }
    observe() { observe++; }
    disconnect() {}
  };
  try {
    const enter = () => callback([{isIntersecting: true, intersectionRect: {height: 30, width: 100}}]);
    const stop = whenVisible({}, () => seen++);
    enter();
    assert.equal(observe, 0);
    document.visibilityState = 'visible';
    document.dispatchEvent(new Event('visibilitychange'));
    assert.equal(observe, 1);
    callback([{isIntersecting: false}]);
    callback([{isIntersecting: true, intersectionRect: {height: 0, width: 100}}]);
    assert.equal(seen, 0);
    enter(); enter(); stop();
    const cancel = whenVisible({}, () => seen++);
    cancel(); enter();
    assert.equal(seen, 1);
  } finally {
    delete globalThis.document;
    delete globalThis.IntersectionObserver;
  }
});
