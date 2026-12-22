// Only run on the offline rig. Synthetic WebView user agents exercise app consent and usage.
// Every /api/ask is intercepted, and the metrics endpoint is the rig's local 204 handler.
import {fixtureAnswer} from './page_rig_fixtures.mjs';

export async function checkMetrics({browser, url, check, meta}) {
  const origin = new URL(url).origin;
  const result = {status: 'answered', ...fixtureAnswer};
  const answer = {contentType: 'text/event-stream', body: `event: result\ndata: ${JSON.stringify(result)}\n\n`};
  const open = async (path, ua, respond) => {
    const page = await browser.newPage({viewport: {width: 390, height: 844}, reducedMotion: 'reduce', userAgent: 'Mozilla/5.0 ' + ua});
    page.setDefaultTimeout(5000);
    const posts = [], requests = [];
    page.on('request', request => {
      if (request.url() === origin + '/api/ask-lizheng/usage') {
        posts.push({body: request.postDataJSON(), referer: request.headers().referer});
      }
    });
    await page.route('**/api/meta', route => route.fulfill({json: {...meta, model: 'deepseek-v4-flash'}}));
    await page.route('**/api/ask', route => {
      requests.push(route.request().postDataJSON());
      return respond ? respond(route, requests.length) : route.fulfill(answer);
    });
    await page.goto(new URL(path, url).href);
    await page.waitForSelector('.qcard');
    const marks = () => posts.flatMap(row => row.body.marks);
    const waitFor = async mark => {
      const end = Date.now() + 4500;
      while (!marks().includes(mark) && Date.now() < end) await page.waitForTimeout(50);
      check('usage sent ' + mark, marks().includes(mark), marks());
    };
    async function finish(surface, required) {
      const names = marks();
      check(surface + ': one visible page and each mark once', posts.filter(row => row.body.view === 1).length === 1
        && posts.every(row => row.body.surface === surface) && new Set(names).size === names.length
        && ['ask_v2', ...required].every(name => names.includes(name)), names);
      check(surface + ': only aggregate values and the origin travel with usage', posts.every(row =>
        Object.keys(row.body).sort().join() === 'engaged_ms,marks,surface,v,view' && row.referer === origin + '/'
        && !JSON.stringify(row).includes('PRIVATE') && JSON.stringify(row.body).length <= 1024));
      await page.close();
    }
    return {page, marks, requests, waitFor, finish};
  };
  for (const [ua, client] of [['iPhone Mobile/15E148 AskLizhengApp/1', 'client_ios'],
    ['Linux Android 15 AskLizhengApp/1', 'client_android'], ['Android MicroMessenger miniProgram', 'client_mini']]) {
    const {page, marks, requests, waitFor, finish} = await open('/?q=PRIVATE', ua);
    await page.click('.send');
    await page.waitForSelector('.consent');
    await waitFor(client);
    check(client + ': no submit or edit on prefill before consent', !requests.length && !marks().includes('ask') && !marks().includes('editor'));
    await page.click('.consent-agree');
    await page.waitForSelector('.turn .answer');
    await waitFor('first');
    check(client + ': only the approved submission reached the service', requests.length === 1 && requests[0].ai_consent_model === 'deepseek-v4-flash');
    await finish('app', [client, 'ask_page', 'answer', 'ask', 'first_lt5']);
  }

  const shared = await open('/s/2026-01-01/PRIVATE?secret=PRIVATE#PRIVATE', 'Browser');
  await shared.waitFor('shared_view');
  check('reading a shared page does not create an answer or a submission', !shared.marks().some(name => ['ask', 'first', 'answer'].includes(name)));
  await shared.page.fill('#question', 'PRIVATE follow-up');
  await shared.page.click('.send');
  await shared.waitFor('first');
  await shared.finish('ask', ['editor', 'ask_typed', 'ask', 'answer', 'shared_view', 'shared_ask', 'followup']);

  const retry = await open('/', 'Browser', (route, index) => {
    if (index === 1) return route.fulfill({status: 503, json: {code: 'PRIVATE'}});
    if (index === 2) return route.fulfill({contentType: 'text/event-stream', body: 'event: error\ndata: {"code":"quota_exhausted","scope":"network"}\n\n'});
    return route.fulfill(answer);
  });
  await retry.page.fill('#question', 'PRIVATE draft');
  await retry.page.click('.send');
  await retry.page.click('.retry');
  await retry.page.waitForSelector('.turn-alert.quota');
  await retry.waitFor('quota');
  await retry.finish('ask', ['ask', 'failed', 'quota', 'retry']);

  let release;
  const gate = new Promise(resolve => { release = resolve; });
  const leaving = await open('/', 'Browser', async route => { await gate; await route.abort(); });
  await leaving.page.fill('#question', 'PRIVATE unfinished');
  await leaving.page.click('.send');
  await leaving.page.waitForSelector('.send.stop');
  await leaving.page.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pagehide', {persisted: true})));
  await leaving.waitFor('ask');
  check('back/forward caching does not abandon a question', !leaving.marks().includes('abandon'));
  await leaving.page.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pagehide')));
  await leaving.waitFor('abandon');
  release();
  await leaving.finish('ask', ['ask', 'editor', 'abandon']);
}
