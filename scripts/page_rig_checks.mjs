// Slow settings and navigation regressions. Every question is intercepted in this browser.
import {fixtureAnswer} from './page_rig_fixtures.mjs';

export async function checkDrafts({browser, url, check, shot, meta}) {
  const question = 'Home draft';
  const origin = 'https://www.lizheng.ai/';
  async function open(path = '#q=Home%20draft', referer = origin) {
    const page = await browser.newPage({viewport: {width: 360, height: 800}, isMobile: true, hasTouch: true, reducedMotion: 'reduce'});
    page.setDefaultTimeout(5000);
    const requests = [];
    let release;
    const gate = new Promise(resolve => { release = resolve; });
    await page.route('**/api/meta', async route => { await gate; await route.fulfill({json: meta}); });
    await page.route('**/api/ask', async route => {
      requests.push(route.request().postDataJSON());
      await route.fulfill({contentType: 'text/event-stream', body: `event: result\ndata: ${JSON.stringify({status: 'answered', ...fixtureAnswer})}\n\n`});
    });
    await page.goto(new URL(path, url).href, {referer});
    await page.waitForSelector('.qcard');
    const ready = async () => {
      release();
      await page.waitForFunction(() => document.querySelector('.notice')?.textContent.includes('问答会公开'));
      await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
    };
    return {page, requests, ready};
  }

  for (const mode of ['ask', 'find']) {
    const {page, requests, ready} = await open(`#q=Home%20draft&mode=${mode}`);
    await ready();
    await page.waitForSelector('.turn .answer');
    check(`untouched home handoff sends once (${mode})`, requests.length === 1 && requests[0].question === question
      && requests[0].intent === (mode === 'find' ? 'find' : 'understand') && !requests[0].context && !requests[0].history.length, requests);
    await page.close();
  }
  for (const [name, change, path, from] of [
    ['typed and restored', async page => { await page.fill('#question', 'Changed'); await page.fill('#question', question); }],
    ['situation on', async page => { await page.click('.personal-toggle'); await page.fill('#context-facts', 'A private draft'); }],
    ['situation on and off', async page => { await page.click('.personal-toggle'); await page.click('.personal-toggle'); }],
    ['different mode', page => page.click('.modes button:last-child')],
    ['reading the public feed', page => page.locator('.qcard-head').first().click()],
    ['another question', async page => { await page.locator('.qcard-head').first().click(); await page.getByRole('button', {name: '问个类似的'}).click(); }],
    ['navigation', page => page.click('.brand')],
    ['fragment navigation', page => page.evaluate(() => { location.hash = 'recent'; })],
    ['shared page', null, '/s/2026-01-01/rig#q=Home%20draft'],
    ['other referrer', null, '#q=Home%20draft', 'https://example.org/'],
    ['query parameter', null, '?q=Home%20draft'],
  ]) {
    const {page, requests, ready} = await open(path, from);
    await change?.(page);
    await ready();
    check(`no post after ${name} before metadata arrives`, !requests.length && !!await page.inputValue('#question'), requests);
    await page.close();
  }

  const {page, requests, ready} = await open('/');
  await ready();
  const ask = async text => {
    const count = await page.locator('.turn .answer').count();
    await page.fill('#question', text);
    await page.click('button.send');
    await page.locator('.turn .answer').nth(count).waitFor();
  };
  const clean = async () => !await page.inputValue('#question') && !await page.locator('#context-facts,.situation-line').count()
    && await page.getAttribute('.personal-toggle', 'aria-pressed') === 'false';
  const fits = () => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth);
  for (const [width, height] of [[320, 660], [375, 667], [1366, 768]]) {
    await page.setViewportSize({width, height});
    const visible = await page.evaluate(() => ['.identity', '.send', '.notice'].every(selector => {
      const box = document.querySelector(selector).getBoundingClientRect();
      return box.top >= 0 && box.bottom <= innerHeight;
    }));
    check(`${width}: public notice and send button visible before scrolling`, visible && await fits());
  }
  await page.setViewportSize({width: 390, height: 664});
  const glance = page.locator('.hero-live > button');
  await glance.first().waitFor(); // the width above was a desktop's
  const seen = await page.evaluate(() => ({
    questions: [...document.querySelectorAll('.hero-live > button')].map(button => Math.round(button.getBoundingClientRect().bottom)),
    composer: Math.round(document.querySelector('.composer').getBoundingClientRect().top),
    notice: Math.round(document.querySelector('.notice').getBoundingClientRect().bottom), height: innerHeight,
  }));
  check('390: two questions others asked are above the question box, and the notice still shows', seen.questions.length === 2
    && seen.questions.every(bottom => bottom <= seen.composer) && seen.notice <= seen.height, seen);
  await page.setViewportSize({width: 375, height: 553});
  check('375 short screen: the questions step aside', !await glance.first().isVisible());
  await page.setViewportSize({width: 360, height: 800});
  const examples = '.mode-example,.example-row,.next-example,.starter-grid';
  for (const [name, selector] of [
    ['find', '.modes button:last-child'],
    ['understand', '.modes button:first-child'],
    ['apply', '.personal-toggle'],
  ]) {
    await page.click(selector);
    check(`${name}: direct entry without extra examples or prefill`, await page.getAttribute(selector, 'aria-pressed') === 'true'
      && !await page.locator(examples).count() && !await page.inputValue('#question') && !requests.length && await fits());
  }
  await page.click('.personal-toggle');
  const head = page.locator('.qcard-head').first();
  const original = await head.locator('.qcard-question').textContent();
  await head.click();
  const similar = page.getByRole('button', {name: '问个类似的'});
  await similar.click();
  await page.waitForSelector('#question:focus');
  check('a real question is editable before sending', !!original && await page.inputValue('#question') === original && !requests.length);
  await page.fill('#question', 'Draft to keep');
  await similar.click();
  await page.waitForSelector('#keep-question:focus');
  check('a real question cannot overwrite the draft or accidentally submit it',
    await page.inputValue('#question') === 'Draft to keep' && await page.isDisabled('button.send') && !requests.length);
  await page.press('#question', 'Control+Enter');
  await page.click('#keep-question');
  await page.waitForSelector('#question:focus');
  check('keeping a draft returns to the input', await page.inputValue('#question') === 'Draft to keep' && !requests.length);
  await similar.click();
  await page.getByRole('button', {name: '换成这句'}).click();
  await page.waitForSelector('#question:focus');
  check('confirmed replacement fills only', await page.inputValue('#question') === original && !requests.length);
  await head.click();

  for (const kind of ['empty', 'unavailable']) {
    const fallback = await browser.newPage({viewport: {width: 375, height: 667}});
    fallback.setDefaultTimeout(5000);
    let failed = true;
    await fallback.route('**/api/ask-lizheng/discovery/lists', route => failed
      ? route.fulfill(kind === 'empty' ? {json: {recent: [], frequent: [], total: 0}} : {status: 503, body: ''})
      : route.continue());
    await fallback.goto(new URL('/#recent', url).href);
    await fallback.waitForSelector('#questions .discovery-more[href="https://www.lizheng.ai/ask"]');
    await fallback.fill('#question', 'Keep');
    check(`${kind}: the archive and composer stay available without examples`,
      !await fallback.locator(examples + ',.discovery-list').count() && await fallback.isEnabled('button.send'));
    failed = false;
    await fallback.click('#questions .discovery-refresh');
    await fallback.waitForSelector('.qcard-head');
    check(`${kind}: the feed can recover without losing the draft`, await fallback.inputValue('#question') === 'Keep');
    await fallback.close();
  }
  await ask('First question');
  await page.fill('#question', 'Unsent follow-up');
  for (const button of await page.locator('.situation-prompts button').all()) await button.click();
  await page.locator('.situation-prompts button').first().click();
  const draft = await page.inputValue('#context-facts');
  check('the optional prompts append once, keep the question editable and never send',
    draft === '我现在做什么：\n我最担心什么：\n我每周能投入多少时间：' && await page.inputValue('#question') === 'Unsent follow-up'
      && requests.length === 1 && await fits(), draft);
  await shot(page, 'phone-9-situation');
  await page.setViewportSize({width: 320, height: 720});
  check('320px: the header and situation controls stay on a single line', await fits() && await page.evaluate(() =>
    document.querySelector('.brand').offsetHeight <= 44 && document.querySelector('.header-nav').offsetHeight <= 44
      && document.querySelector('.personal-toggle').offsetHeight <= 44));
  await page.setViewportSize({width: 360, height: 800});
  await page.click('.personal-toggle');
  await ask('No situation');
  check('closing the situation excludes all context from the payload', requests[1].intent === 'understand' && !requests[1].context);
  await page.click('.new-chat');
  await page.click('.personal-toggle');
  await page.fill('#context-goal', 'Unrelated context');
  await page.fill('#question', 'Unrelated draft');
  await page.getByRole('button', {name: '我的提问'}).click();
  await page.locator('.history-item').first().click();
  check('reopened history clears the previous draft and situation', await clean());
  await ask('Follow-up');
  check('history keeps its own thread, never the situation from another page',
    requests[2].conversation_id === requests[0].conversation_id && requests[2].history[0]?.question === requests[0].question
    && requests[2].intent === 'understand' && !requests[2].context, requests[2]);
  await page.goBack();
  await page.waitForSelector('.home');
  check('Back starts with a clean composer', await clean());
  if (await page.getAttribute('.personal-toggle', 'aria-pressed') === 'false') await page.click('.personal-toggle');
  await page.fill('#context-facts', 'Back-page private context');
  await page.fill('#question', 'Unsaved question');
  await page.goForward();
  await page.waitForSelector('.turn .answer');
  check('Forward clears the previous draft and situation', await clean());
  await page.click('.personal-toggle');
  check('the cleared situation remains empty when reopened', await page.inputValue('#context-facts') === ''
    && await page.inputValue('#context-goal') === '');
  await page.fill('#context-facts', 'Explicit current context');
  await ask('Apply');
  check('explicit send includes only this conversation’s new context', requests[3].intent === 'apply'
    && requests[3].context === '目前的情况与限制：Explicit current context'
    && !await page.evaluate(() => localStorage.getItem('ask-history-v1')?.includes('Explicit current context')));
  let releaseAsk;
  const waiting = new Promise(resolve => { releaseAsk = resolve; });
  await page.route('**/api/ask', async route => { await waiting; await route.abort(); });
  await page.click('.new-chat');
  await page.fill('#question', 'Stop on back');
  await page.click('button.send');
  await page.waitForSelector('.working');
  check('no stage is reported before any server progress', await page.locator('.answer-map-steps').count() === 0
    && await page.locator('.working-top [role=status]').textContent() === '正在连接服务…');
  await page.goBack();
  releaseAsk();
  await page.waitForSelector('.home');
  check('an aborted request does not restore the old question or error on Back', await clean() && !await page.locator('.form-error').count());
  await page.close();
}
