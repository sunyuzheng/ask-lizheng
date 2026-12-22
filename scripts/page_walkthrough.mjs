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
    const cite = page.locator('.turn .summary .cite').first();
    const chip = await cite.boundingBox();
    check(`${device}: a number in the text is big enough to see and press`, chip.width >= 18 && chip.height >= 18, chip);
    const rows = page.locator('.turn .source-titles > a');
    const row = await rows.first().boundingBox();
    check(`${device}: the originals are named right under the conclusion, each a link`,
      await rows.count() > 0 && /^https:/.test(await rows.first().getAttribute('href')) && row.height >= 44
      && await page.evaluate(() => document.querySelector('.turn .answer .summary').nextElementSibling.matches('.source-titles')), row);
    const before = await page.evaluate(() => scrollY);
    await cite.click();
    const source = page.locator('.source-pop');
    await source.waitFor();
    const pop = await source.boundingBox(), at = await cite.boundingBox();
    check(`${device}: a number opens its original in place, on screen, and the page does not move`,
      await page.evaluate(() => scrollY) === before && pop.x >= 0 && pop.x + pop.width <= size.width && Math.abs(pop.y - (at.y + at.height)) < 24, {pop, at, before});
    await page.waitForTimeout(1200);
    check(`${device}: the card stays while the page re-renders`, await source.isVisible());
    await source.locator('details summary').click();
    await source.locator('.excerpt').waitFor({state: 'visible'});
    check(`${device}: the final citation opens its evidence with only that source’s alternate edition`,
      !await page.locator('.candidates').count() && (await source.locator('.source-editions a').getAttribute('href')) === 'https://example.org/alternate'
      && await page.locator('.turn .inline-sources .source-editions').count() === 1 && (await source.innerText()).includes('先核对条件')
      && !(await page.locator('.turn .inline-sources').textContent()).includes('可回到原文核对这部分判断'));
    await shot(page, `${device}-8-evidence`);
    await page.keyboard.press('Escape');
    check(`${device}: Escape closes it`, !await source.count());
    await page.locator('.turn .share-top').click();
    check(`${device}: 分享 at the top of the answer opens the share bar there`,
      await page.locator('.share-top-panel').getByRole('button', {name: '保存图片'}).isVisible());
    await page.locator('.turn .share-top').click();
    check(`${device}: editions stay out of browser history`, await page.evaluate(() => !localStorage.getItem('ask-history-v1')?.includes('alternate')));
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

// Synthetic shared pages: a lesson, which has no place on the map, beside public originals; and a
// conversation of two questions.
async function sharedPage(size, name, data, map) {
  const page = await open(size);
  const url = new URL(`/s/2026-01-01/${name}`, URL_);
  await page.route(url.href, async route => {
    const response = await route.fetch();
    const body = (await response.text()).replace(/(<script id="ask-shared"[^>]*>)[\s\S]*?<\/script>/,
      (_, start) => start + JSON.stringify({url: 'https://ask.lizheng.ai' + url.pathname, ...data}) + '</script>');
    await route.fulfill({response, body});
  });
  await page.route('**/api/answer-map', route => route.fulfill({json: map}));
  await page.route('**/api/answer-map/names', route => route.fulfill({json: strokeNames}));
  await page.goto(url.href);
  await page.waitForSelector('.turn .answer');
  return page;
}
const video = n => ({id: `S${n}`, title: `合成视频${n}`, source_type: 'video-transcript', date: `202${n + 2}-02-12`,
  url: `https://www.youtube.com/watch?v=sample0000${n}`});
const strokes = {keys: [...[1, 2, 3].map(n => `videos/202${n + 2}0212-sample0000${n}`), 'essays/4', 'essays/5'], kinds: 'vvvww', g: [0, 0, 0, 0, 0], d: [1138, 1503, 1869, 700, 1000],
  topics: [{l: '测试'}], cards: [], years: [2020, 2026], radius: [0, 100]};
const strokeNames = {k: strokes.keys, t: ['合成视频1', '合成视频2', '合成视频3', '合成文章4', '合成文章5'], u: strokes.keys.map((_, i) => `https://example.org/${i}`),
  m: '00001', n: [[3, 1, 4], [3, 0], [0, 3], [4], [3]]};
if (offline) {
  const lesson = {id: 'S4', title: 'AI Builders · 3.4｜合成课节', source_type: 'course-lesson',
    url: 'https://www.superlinear.academy/c/ai/sections/123/lessons/456',
    source_visibility: 'members-only', membership_platform: 'circle', text_access: 'excerpt-only'};
  const answer = {status: 'answered', summary: '测试摘要[S1]', sources: [video(1), video(2), video(3), lesson],
    sections: [{heading: '测试', body: '测试视频[S1]', source_ids: ['S1', 'S4']}]};
  const page = await sharedPage(SIZES.phone, 'rig-lessons', {question: '测试引用', answer}, strokes);
  const panel = page.locator('.turn .answer-map-done');
  await panel.locator('canvas').waitFor({timeout: 5000});
  const seen = await page.evaluate(() => [...document.querySelectorAll('.turn .answer > *')].map(node => node.className || node.id));
  const place = name => seen.findIndex(value => value.includes(name));
  check('the map is a band between the conclusion and the names it numbers',
    place('answer-map') < place('source-titles') && place('source-titles') < place('answer-section') && place('answer-section') < place('inline-sources'), seen);
  check('the band counts the originals on it, and lessons beside them', (await panel.innerText()).includes('3 份') && (await panel.innerText()).includes('另有 1 节课')
    && (await panel.boundingBox()).height < 150, await panel.innerText());
  const row = page.locator('.source-titles a').last();
  check('a paid lesson is named under the conclusion with its number, access and lesson link',
    await row.getAttribute('href') === lesson.url && await row.locator('b').innerText() === '4' && (await row.innerText()).includes('付费课程')
    && (await row.boundingBox()).height >= 44);
  check('a section ends with the names of all it draws on, those marked inline first',
    await page.locator('.turn .section-sources b').allTextContents().then(ids => ids.join() === '1,4'));
  // A number on the map opens the same card as one in the text.
  await panel.scrollIntoViewIfNeeded();
  await page.waitForTimeout(1500);
  const box = await panel.locator('canvas').boundingBox();
  // Where a number is: the first run of its flat colour over the band. Anywhere else on it opens the map.
  const number = await panel.locator('canvas').evaluate(node => {
    const scale = node.width / node.getBoundingClientRect().width, y = Math.round(9 * scale);
    const {data} = node.getContext('2d').getImageData(0, y, node.width, 1);
    for (let x = 0, run = 0; x < node.width; x++) {
      const same = x > 0 && data[x * 4 + 3] === 255 && [0, 1, 2].every(c => data[x * 4 + c] === data[x * 4 - 4 + c]);
      run = same ? run + 1 : 0;
      if (run >= 3 * scale) return {x: x / scale, y: 9};
    }
    return null;
  });
  if (number) await page.touchscreen.tap(box.x + number.x, box.y + number.y);
  await page.waitForTimeout(200);
  const mapped = await page.locator('.source-pop').count() === 1;
  check('a number on the map opens the original in place, as in the text', mapped && await page.context().pages().length === 1);
  await page.keyboard.press('Escape');
  // Opened, it names what is close to the answer, then any stroke a finger passes; closed, it is the band again.
  const toggle = panel.locator('.map-top button');
  await toggle.click();
  await panel.locator('.map-reading a').waitFor();
  const suggested = await panel.locator('.map-reading').innerText();
  check('opened, the map names something close to these originals that is not one of them',
    suggested.includes('相近 1/2') && suggested.includes('合成文章4'), suggested);
  await page.waitForTimeout(1600);
  await panel.locator('.map-reading-step button').last().click();
  check('the arrows go through what is close', (await panel.locator('.map-reading').innerText()).includes('合成文章5'));
  const field = await panel.locator('canvas').boundingBox();
  const finger = await page.context().newCDPSession(page);
  const touch = (type, x, y) => finger.send('Input.dispatchTouchEvent', {type, touchPoints: type === 'touchEnd' ? [] : [{x, y}]});
  const lane = field.y + field.height / 2, before = await panel.locator('.map-reading').innerText(), top = await page.evaluate(() => scrollY);
  await touch('touchStart', field.x + 110, lane);
  for (let x = 114; x < 170; x += 6) await touch('touchMove', field.x + x, lane);
  await touch('touchEnd');
  check('a finger along the map names the strokes it passes, and the page stays', await panel.locator('.map-reading').innerText() !== before
    && await page.evaluate(() => scrollY) === top);
  await toggle.click();
  await page.waitForTimeout(1000);
  check('closed, it is the band again', (await panel.boundingBox()).height < 150 && !await panel.locator('.map-reading').count());
  const exported = await page.evaluate(async () => {
    const {exportAnswer} = await import('/src/share.js');
    const {question, answer} = JSON.parse(document.getElementById('ask-shared').textContent);
    const data = {question, result: answer, date: new Date('2026-01-02T12:00:00'), other: true};
    const {blob} = await exportAnswer('pdf', data);
    const card = await createImageBitmap((await exportAnswer('card', {...data, question: '很长的问题'.repeat(30), result: {...answer, summary: '很长的结论。'.repeat(80)}})).blob);
    return {lesson: (await blob.text()).split(answer.sources[3].url).length - 1, card: card.width / card.height};
  });
  check('the PDF links the lesson; the picture is one 3:4 screen however long the answer', exported.lesson === 1 && exported.card === 0.75, exported);
  check('lesson pages: no page errors', page.errors.length === 0, page.errors);
  await page.context().close();

  // One original on it is enough: where in the years it is from.
  const two = await sharedPage(SIZES.phone, 'rig-two', {question: '测试引用', answer: {...answer, sources: [video(1), lesson]}}, strokes);
  await two.locator('.answer-map-done canvas').waitFor();
  check('one original and a lesson still show where in the years they are', (await two.locator('.answer-map-done').innerText()).includes('1 份')
    && await two.locator('.source-titles a').count() === 2);
  await two.context().close();

  // Two questions: the sources beside them are those of the one being read, and what is saved is both.
  const long = n => Array.from({length: 6}, (_, i) => ({heading: `要点${i}`, body: '测试正文。'.repeat(60) + `[S${n}]`, source_ids: [`S${n}`]}));
  const talk = await sharedPage(SIZES.desktop, 'rig-talk', {question: '第一个问题', created_at: '2026-01-02T12:00:00Z',
    answer: {status: 'answered', summary: '第一个结论[S1]', sources: [video(1)], sections: long(1)},
    turns: [{question: '第二个问题', created_at: '2026-01-02T12:05:00Z', answer: {status: 'answered', summary: '第二个结论[S2]', sources: [video(2)], sections: long(2)}}]}, strokes);
  await talk.waitForTimeout(500);
  const rail = async () => (await talk.locator('.rail .source-title').allInnerTexts()).join();
  const atFirst = await rail();
  await talk.locator('#turn-2').evaluate(node => node.scrollIntoView());
  await talk.waitForTimeout(500);
  const atSecond = await rail();
  await talk.evaluate(() => scrollTo(0, 0));
  await talk.waitForTimeout(500);
  check('the sources beside a conversation follow the question being read',
    atFirst.includes('合成视频1') && atSecond.includes('合成视频2') && (await rail()).includes('合成视频1'), {atFirst, atSecond});
  check('a conversation can be shared from its first answer', await talk.locator('#turn-1 .share-top').count() === 1);
  check('two questions: no page errors', talk.errors.length === 0, talk.errors);
  await talk.context().close();
}

await browser.close();
if (failed.length) { console.error(`\n${failed.length} failed`); process.exit(1); }
console.log('\nall passed');
