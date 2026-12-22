// Walks the page on the local rig (npm run dev:rig) and checks what a release must not break:
// which list opens first, asking, reading what others asked while the answer is written (the place
// held as the answer grows above, with and without the browser's own scroll anchoring, which Safari
// lacks), the word that the answer is there or failed, the answer's summary shown as soon as it is
// written and withdrawn when the answer is written again, 问个类似的 under a conversation, and
// someone else's shared page. Exits 1 with the failed checks.
//
//   ASK_RIG_OFFLINE=1 ASK_RIG_WAIT_MS=9600 npm run dev:rig  (in another terminal; note its port)
//   ASK_URL=http://127.0.0.1:5173/ node scripts/page_walkthrough.mjs [folder for screenshots]
//
// Playwright is not a dependency of this project: PLAYWRIGHT_MODULE is the path of an installed
// playwright's index.mjs when `playwright` cannot be imported, and PLAYWRIGHT_CHROMIUM the browser
// to launch when the installed one is not the version that playwright expects.
import fs from 'node:fs';
import path from 'node:path';

const {chromium} = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const URL_ = process.env.ASK_URL || 'http://127.0.0.1:5173/';
if (!['127.0.0.1', 'localhost', '[::1]'].includes(new URL(URL_).hostname)) throw new Error('Use a local page rig');
const meta = await fetch(new URL('/api/meta', URL_));
const offline = meta.headers.get('X-Ask-Rig') === 'offline';
if (process.env.ASK_RIG_OFFLINE === '1' && !offline) throw new Error('Start the rig with ASK_RIG_OFFLINE=1');
const SHOTS = process.argv[2];
if (SHOTS) fs.mkdirSync(SHOTS, {recursive: true});
const browser = await chromium.launch(process.env.PLAYWRIGHT_CHROMIUM ? {executablePath: process.env.PLAYWRIGHT_CHROMIUM} : {});
const failed = [];
const check = (name, ok, seen) => { console.log(`${ok ? '✓' : '✗'} ${name}${ok ? '' : `: ${JSON.stringify(seen)}`}`); if (!ok) failed.push(name); };
const SIZES = {desktop: {width: 1440, height: 900}, phone: {width: 390, height: 844}};

async function open(size, url = URL_) {
  const phone = size.width < 500;
  const context = await browser.newContext({viewport: size, deviceScaleFactor: 2, isMobile: phone, hasTouch: phone});
  const page = await context.newPage();
  page.errors = [];
  page.on('pageerror', error => page.errors.push(String(error)));
  await page.goto(url);
  return page;
}
const shot = (page, name) => (SHOTS ? page.screenshot({path: path.join(SHOTS, `${name}.png`)}) : null);
const ask = async (page, question) => { await page.fill('#question', question); await page.click('button.send'); };

if (offline) {
  const {checkDrafts} = await import('./page_rig_checks.mjs');
  const {checkMetrics} = await import('./page_metrics_checks.mjs');
  const settings = await meta.json();
  await checkDrafts({browser, url: URL_, check, shot, meta: settings});
  await checkMetrics({browser, url: URL_, check, meta: settings});
}

// Asking, then reading what others asked while the answer is written above.
for (const [device, size] of Object.entries(SIZES)) for (const anchoring of [true, false]) {
  const tag = `${device}, ${anchoring ? 'browser holds the place' : 'no scroll anchoring (Safari)'}`;
  const page = await open(size);
  await page.waitForSelector('.qcard');
  const views = await page.$$eval('.discovery-views button', buttons => buttons.map(b => `${b.textContent}:${b.getAttribute('aria-pressed')}`));
  check(`${tag}: the list opens on 最近问`, views[0] === '最近问:true', views);
  if (anchoring) await shot(page, `${device}-1-start`);
  if (!anchoring) await page.addStyleTag({content: 'html, body { overflow-anchor: none !important; }'});
  await ask(page, '用AI效率变高了，为什么我的工作价值没变？');
  await page.waitForSelector('.working-peek');
  await page.waitForTimeout(2500);
  if (anchoring) await shot(page, `${device}-2-waiting`);
  await page.click('.working-peek');
  await page.waitForSelector('.qcard.open .answer');
  await page.waitForTimeout(1500);
  // After each growth of the conversation above, where the opened question sits on screen.
  await page.evaluate(() => {
    window.__tops = [];
    const layout = document.querySelector('.layout');
    new ResizeObserver(() => window.__tops.push(Math.round(document.querySelector('.qcard.open').getBoundingClientRect().top))).observe(layout);
  });
  await page.waitForSelector('.arrived', {timeout: 60000});
  await page.waitForTimeout(400);
  const tops = await page.evaluate(() => window.__tops);
  check(`${tag}: the question being read stays put while the answer grows (${tops.length} times)`, tops.length >= 3 && Math.max(...tops) - Math.min(...tops) <= 2, tops);
  check(`${tag}: says the answer is there`, (await page.$eval('.arrived', node => node.textContent)).startsWith('你的回答写好了'));
  if (anchoring) await shot(page, `${device}-3-answer-arrived`);
  await page.click('.arrived');
  await page.waitForTimeout(1500);
  const back = await page.evaluate(() => ({top: Math.round(document.querySelector('.turn:last-of-type').getBoundingClientRect().top), gone: !document.querySelector('.arrived')}));
  check(`${tag}: one tap back to the answer`, back.gone && back.top > 0 && back.top < 140, back);
  check(`${tag}: no page errors`, page.errors.length === 0, page.errors);
  await page.context().close();
}

// The summary first: the answer's conclusion is there to read as soon as it is written, where the
// reader already is, with the sections arriving under it; the final answer then takes its place.
for (const [device, size] of Object.entries(SIZES)) {
  const page = await open(size);
  await page.waitForSelector('.qcard');
  await ask(page, '用AI效率变高了，为什么我的工作价值没变？');
  await page.waitForSelector('.partial .summary', {timeout: 60000});
  await page.waitForTimeout(300);
  const first = await page.evaluate(() => {
    const box = document.querySelector('.partial .summary').getBoundingClientRect();
    return {text: document.querySelector('.partial .summary').textContent.trim(), sections: document.querySelectorAll('.partial .answer-section').length,
      top: Math.round(box.top), bottom: Math.round(box.bottom), screen: innerHeight, scrolled: Math.round(scrollY)};
  });
  check(`${device}: the summary shows before any section is written`, first.text.length > 0 && first.sections === 0, first);
  check(`${device}: the summary is on screen without scrolling`, first.top >= 0 && first.bottom <= first.screen, first);
  if (offline) {
    const candidate = page.locator('.candidates .candidate').first();
    check(`${device}: the candidate shows only its supplied excerpt, speaker and timestamp, no alternate editions`,
      await candidate.locator('.excerpt-preview').isVisible() && (await candidate.innerText()).includes('Synthetic speaker')
      && (await candidate.locator('.source-time').innerText()).includes('00:00:45') && !await page.locator('.source-editions').count());
    const steps = await page.locator('.answer-map-steps li').allTextContents();
    check(`${device}: only phases reached so far are shown`, steps.join() === '查找原文,匹配材料,整理回答', steps);
  }
  await shot(page, `${device}-5-summary-first`);
  await page.waitForSelector('.partial .answer-section', {timeout: 60000});
  const order = await page.evaluate(() => {
    const summary = document.querySelector('.partial .summary'), section = document.querySelector('.partial .answer-section');
    return {summary: summary?.textContent.trim(), below: !!(summary && summary.compareDocumentPosition(section) & Node.DOCUMENT_POSITION_FOLLOWING)};
  });
  check(`${device}: the sections arrive under the summary, which stays`, order.below && order.summary === first.text, order);
  await shot(page, `${device}-6-summary-and-section`);
  await page.waitForSelector('.turn .answer', {timeout: 60000});
  const done = await page.evaluate(() => ({draft: !!document.querySelector('.partial'), summary: document.querySelector('.turn .answer .summary')?.textContent.trim()}));
  check(`${device}: the final answer takes the draft's place`, !done.draft && done.summary === first.text, done);
  if (offline) {
    await page.locator('.turn .summary .cite').first().click();
    const source = page.locator(device === 'desktop' ? '.rail .source.selected' : '.turn .inline-sources .source.selected');
    await source.locator('.excerpt').waitFor({state: 'visible'});
    check(`${device}: the final citation opens its evidence with only that source’s alternate edition`,
      !await page.locator('.candidates').count() && (await source.locator('.source-editions a').getAttribute('href')) === 'https://example.org/alternate'
      && await page.locator('.turn .inline-sources .source-editions').count() === 1 && (await source.innerText()).includes('先核对条件')
      && !(await page.locator('.turn .inline-sources').textContent()).includes('可回到原文核对这部分判断'));
    check(`${device}: editions stay out of browser history`, await page.evaluate(() => !localStorage.getItem('ask-history-v1')?.includes('alternate')));
    await page.waitForTimeout(700);
    await shot(page, `${device}-8-evidence`);
  }
  check(`${device}, summary first: no page errors`, page.errors.length === 0, page.errors);
  await page.context().close();
}

// An answer found invalid and written again: what was shown of it goes, summary included, and the
// repaired one comes back the same way.
{
  const page = await open(SIZES.desktop);
  await page.waitForSelector('.qcard');
  await ask(page, '这一条需要修正吗？');
  await page.waitForSelector('.partial .answer-section', {timeout: 60000});
  await page.waitForFunction(() => /修正/.test(document.querySelector('.working-top [role=status]')?.textContent || ''), null, {timeout: 60000});
  const withdrawn = await page.evaluate(() => ({draft: !!document.querySelector('.partial'), summary: !!document.querySelector('.turn .summary'), materials: document.querySelectorAll('.candidates .candidate').length}));
  check('repairing withdraws the summary and sections; the materials stay', !withdrawn.draft && !withdrawn.summary && withdrawn.materials > 0, withdrawn);
  await shot(page, 'desktop-7-repairing');
  await page.waitForSelector('.partial .summary', {timeout: 60000});
  check('the repaired summary shows again', (await page.$$('.partial .answer-section')).length === 0);
  await page.waitForSelector('.turn .answer', {timeout: 60000});
  check('repaired answer: no page errors', page.errors.length === 0, page.errors);
  await page.context().close();
}

// A failed answer while reading below; then 问个类似的 from there.
{
  const page = await open(SIZES.desktop);
  await page.waitForSelector('.qcard');
  await ask(page, '这一条会失败吗？');
  await page.waitForSelector('.working-peek');
  await page.click('.working-peek');
  await page.waitForSelector('.qcard.open .answer');
  await page.waitForSelector('.arrived', {timeout: 60000});
  check('a failed answer is said too', (await page.$eval('.arrived', node => node.textContent)).startsWith('你的回答没有完成'));
  await shot(page, 'desktop-4-answer-failed');
  const similar = await page.locator('.qcard.open .qcard-question').first().textContent();
  await page.click('.qcard.open .qcard-actions .pill-button:not(.qcard-like)');
  await page.waitForSelector('#keep-question:focus');
  check('a failed question stays available until its replacement is confirmed',
    await page.inputValue('#question') === '这一条会失败吗？' && await page.isDisabled('button.send'));
  await page.getByRole('button', {name: '换成这句'}).click();
  await page.waitForSelector('#question:focus');
  await page.waitForTimeout(1200);
  const box = await page.evaluate(expected => ({filled: document.getElementById('question').value.trim() === expected.trim(), focused: document.activeElement?.id === 'question',
    seen: document.getElementById('question').getBoundingClientRect().top < innerHeight}), similar);
  check('问个类似的 under a conversation fills the box and shows it', box.filled && box.focused && box.seen, box);
  check('failed answer: no page errors', page.errors.length === 0, page.errors);
  await page.context().close();
}

// Someone else's shared page: their conversation, then what others asked.
{
  const page = await open(SIZES.desktop, new URL('/s/2026-01-01/rig', URL_).href);
  await page.waitForSelector('.turn');
  await page.waitForSelector('.thread-others .qcard');
  const seen = await page.evaluate(() => ({scrollY, others: document.querySelectorAll('.thread-others .qcard').length}));
  check('a shared page opens at its top, with what others asked under it', seen.scrollY === 0 && seen.others > 0, seen);
  if (offline) check('a shared page with no excerpts or editions does not invent any', !await page.locator('.excerpt, .excerpt-preview, .source-editions').count());
  check('shared page: no page errors', page.errors.length === 0, page.errors);
  await page.context().close();
}

// A shared answer can cite both a public stroke and a lesson which is
// deliberately absent from the public index. Use synthetic data only.
if (offline) {
  const page = await open(SIZES.phone);
  const lesson = {id: 'S4', title: 'AI Builders · 3.4｜合成课节', source_type: 'course-lesson',
    url: 'https://www.superlinear.academy/c/ai/sections/123/lessons/456',
    source_visibility: 'members-only', membership_platform: 'circle', text_access: 'excerpt-only'};
  const video = {id: 'S1', title: '合成视频', source_type: 'video-transcript', date: '2025-02-12',
    url: 'https://www.youtube.com/watch?v=sample00001'};
  const url = new URL('/s/2026-01-01/rig-lessons', URL_);
  const answer = {status: 'answered', summary: '测试摘要', sources: [video, lesson],
    sections: [{heading: '测试', body: '测试视频[S1]', source_ids: ['S1', 'S4']}]};
  const data = {url: 'https://ask.lizheng.ai' + url.pathname, question: '测试引用', answer};
  await page.route(url.href, async route => {
    const response = await route.fetch();
    const body = (await response.text()).replace(/(<script id="ask-shared"[^>]*>)[\s\S]*?<\/script>/,
      (_, start) => start + JSON.stringify(data) + '</script>');
    await route.fulfill({response, body});
  });
  await page.route('**/api/answer-map', route => route.fulfill({json: {keys: ['videos/20250212-sample00001'],
    g: [0], d: [1869], topics: [{l: '测试'}], cards: [], years: [2020, 2026], radius: [0, 100]}}));
  await page.goto(url.href);
  const panel = page.locator('.turn .answer-map-done');
  const link = panel.locator('.map-lesson a');
  await panel.locator('canvas').waitFor({timeout: 5000});
  check('shared map keeps paid title, access and original number alongside a public stroke',
    (await panel.innerText()).includes('引用了 2 份资料') && (await panel.innerText()).includes('已购课可读')
    && await link.getAttribute('href') === lesson.url && await link.locator('b').innerText() === '4'
    && (await link.boundingBox()).height >= 44 && !await panel.locator('.excerpt,.public-copy').count());
  check('a section keeps the extra citation when one source is already marked inline',
    await page.locator('.turn .section-sources button').allTextContents().then(ids => ids.join() === '4'));
  await panel.getByRole('button', {name: '看标题'}).tap();
  check('titles make both sources reachable without hitting canvas markers',
    await panel.locator('a').count() === 2 && await panel.locator('.map-other a').getAttribute('href') === video.url);
  await panel.getByRole('button', {name: '看时间线'}).tap();
  check('returning to the timeline restores the canvas', await panel.locator('canvas').isVisible());
  const lessonLinks = await page.evaluate(async () => {
    const {exportAnswer} = await import('/src/share.js');
    const {question, answer} = JSON.parse(document.getElementById('ask-shared').textContent);
    const {blob} = await exportAnswer('pdf', {question, result: answer, date: new Date(), other: true});
    return (await blob.text()).split(answer.sources[1].url).length - 1;
  });
  check('PDF links the lesson in both the map and source card', lessonLinks === 2);
  await page.route('**/api/answer-map', route => route.abort());
  await page.reload();
  await link.waitFor();
  check('map fetch failure leaves all titles accessible', await panel.locator('a').count() === 2 && !await panel.locator('canvas').count());
  answer.sources = [lesson];
  await page.reload();
  await link.waitFor();
  check('lesson-only answers have a numbered link without a blank chart or member label',
    !await panel.locator('canvas').count() && await link.locator('b').innerText() === '4' && !(await panel.innerText()).includes('会员'));
  check('lesson pages: no page errors', page.errors.length === 0, page.errors);
  await page.context().close();
}

await browser.close();
if (failed.length) { console.error(`\n${failed.length} failed`); process.exit(1); }
console.log('\nall passed');
