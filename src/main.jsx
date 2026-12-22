import React, {useEffect, useLayoutEffect, useMemo, useRef, useState} from 'react';
import {createRoot} from 'react-dom/client';
import ReactMarkdown from 'react-markdown';
import {LoaderCircle, Share, X} from 'lucide-react';
import './style.css';
import {askLoginHere, beginAskLogin, finishAskLogin, logoutAsk, readAskAccount, takeAskDraft} from './account-client.js';
import {askedAgo, discoveryDetail, discoveryLink, discoveryLists, discoveryPage, discoveryView, glanceCards, likeState, readLikes, rememberLike, voteDiscovery} from './discovery.js';
import {changedDiscoveryIds, watchDiscoveryLists} from './discovery-refresh.js';
import {conversationAt, forgetAll, forgetAsked, keepConversation, readHistory} from './history.js';
import {homeQuestion} from './home-question.js';
import {IN_APP} from './in-app.js';
import {analyticsRoute, askMetrics, whenVisible} from './ask-metrics.js';
import {answerPage, copyWhenReady, createShareLink, IN_WECHAT, shareDisplay} from './share-link.js';
import {markUsage, startUsage, watchUsage} from './usage.js';
import {MARK_PATHS} from './mark.js';
import playLogo from './badges/google-play-logo.png';
import {answerService, PUBLIC_QA, publicQaCopy} from './public-qa.js';
import {REPORT_COPY, REPORT_TEXT_MAX, reportCopy, reportPayload, sendReport} from './report.js';
import {editionLinks, isMembersOnly, isPaidLesson, memberJoinUrl, memberVideoUrl, readerAnswer, sourceAccessNote, sourceCopyText, sourceReason, sourceTypeLabel, transcriptQualityNote} from './source-access.js';
import {sourceAttributionLabel, sourceCredit} from './source-attribution.js';
import {citationTitle, sectionCitations} from './citation-map.js';
import {openableUrl} from './answer-map.js';
import {AmbientMap, AnswerMapPanel} from './answer-map-panel.jsx';
import {afterPartial, afterProgress} from './answer-draft.js';

// Every user-facing mode, label and message lives here, so the wording can be reviewed in one place.
// Two ways to ask. 想明白 explains (intent understand); with the user's situation switched on it
// applies the material to them (intent apply). 从哪读起 picks what to read first (intent find).
const MODES = [
  {id: 'ask', label: '想明白', placeholder: '有什么你一直想弄明白的问题？',
    personalPlaceholder: '说说你在做的事，以及卡在哪里。'},
  {id: 'find', label: '从哪读起', placeholder: '想找哪一期，或者想从哪个话题读起？'},
];
const intentOf = (mode, personal) => (mode === 'find' ? 'find' : personal ? 'apply' : 'understand');
const SITUATION_PROMPTS = ['我现在做什么', '我最担心什么', '我每周能投入多少时间'];
const BACKGROUND = [
  {key: 'goal', label: '希望达到什么结果', prompt: '希望达到的结果', placeholder: '例如：让产品有第一批持续使用的用户', max: 700},
  {key: 'facts', label: '现在的情况、卡点或限制', prompt: '目前的情况与限制', placeholder: '发生了什么？你觉得卡在哪？有哪些不能忽略的条件？', max: 1000, multiline: true},
  {key: 'tried', label: '已经试过什么', prompt: '已经试过的办法', placeholder: '做过哪些尝试，得到什么反馈？', max: 700},
];
const EMPTY_BACKGROUND = {goal: '', facts: '', tried: ''};
const FACTS_MAX = BACKGROUND.find(field => field.key === 'facts').max;
// Every answer is labeled as AI-written at the top, so only the sections that differ say so:
// a faithful paraphrase of the material, or the AI applying it (to the reader's situation when given).
const kindLabel = (kind, personal) => kind === 'source' ? '材料里的观点'
  : kind === 'application' ? (personal === 'asker' ? '结合提问者的处境' : personal ? '结合你的处境' : 'AI推演') : '';
const NOTICE = '提问会保存30天，用于改进回答。请勿填写私密信息。';
// v4, public Q&A: the notice, 说明 and the situation note come from public-qa.js, shared with
// lizheng.ai. The situation is not kept since 2026-10-04 (/api/meta says context_archive: false).
const publicQa = (meta, contextKept) => publicQaCopy('zh', {owner: '立正', self: '他', answerer: answerService(meta?.model), contextKept});
// v3, today's notice: answers are kept to improve them and only 立正 sees the records. Purpose first, in the same four parts.
const V3_PARTS = [
  ['为什么保存', '看哪些问题答得不好、缺哪些材料，把回答做得更好；也让立正知道大家关心什么。'],
  ['保存什么', '提问、完整回答和所用出处，以及匿名的使用统计。记录只有立正能看到。'],
  ['你的隐私', '提问记录不关联邮箱、账号或IP；但输入文字仍可能识别个人，发给AI前不会自动去掉。登录只用来核验Founding身份，不会和提问记在一起，也不交给模型。「结合我的处境」里填的内容不单独保存，但回答可能会提到它，所以请别填写私密信息。'],
  ['另外', '回答由AI根据立正公开的文章和视频整理，不是立正本人回复。提问和必要背景会发给Builder Space的模型服务处理。当前对话只在这个页面里，刷新就会清除。'],
];
const OPS_NOTICE = '问答会保存下来，用来改进回答；请勿填写私密信息。';
const LINKS = {
  context: 'https://github.com/sunyuzheng/lizheng-open-context',
  site: 'https://www.lizheng.ai/',
  community: 'https://www.superlinear.academy/c/tools/lizheng-context',
  // Feedback and reports, in the open (2026-10-06, the user): comments under the community post
  // that introduced the Ask.
  feedback: 'https://www.superlinear.academy/c/tools/ask-lizheng',
  stay: 'https://stay.superlinear.academy/',
  privacy: 'https://www.lizheng.ai/ask/privacy',
  // The apps: the App Store, Google Play, and the APK on lizheng.ai that mainland China installs
  // from (its page tells WeChat users to open it in a browser first).
  ios: 'https://apps.apple.com/app/id6818687873',
  play: 'https://play.google.com/store/apps/details?id=ai.lizheng.ask',
  apk: 'https://www.lizheng.ai/ask/android/ask-lizheng.apk',
  android: 'https://www.lizheng.ai/ask/android',
};
// 下载App under the question box (2026-10-07, the user: the stores' logos, somewhere easy to see).
// An iPhone sees the App Store; an Android phone Google Play and the APK (in WeChat, which blocks APK
// downloads, only the APK's page); a computer all three. Inside the apps there are none.
const APP_BADGES = (() => {
  if (IN_APP || typeof navigator === 'undefined') return [];
  const ua = navigator.userAgent;
  const ios = /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
  const store = {key: 'ios', href: LINKS.ios}, play = {key: 'play', href: LINKS.play};
  const apk = {key: 'apk', href: IN_WECHAT ? LINKS.android : LINKS.apk};
  return ios ? [store] : /Android/.test(ua) ? (IN_WECHAT ? [apk] : [play, apk]) : [store, play, apk];
})();
// Where a link to the membership page sits, so its visits can be told apart there.
const stayLink = medium => `${LINKS.stay}?utm_source=ask-lizheng&utm_medium=${medium}`;
// Both native apps and the mini program use the app surface.
const SURFACE = IN_APP ? 'app' : 'ask';
// The subtitle names the source material; the detailed layers and attribution are below.
const START = {
  title: ['卡住的时候', '问问立正'],
  identity: '回答由 AI 生成，立正本人不实时回复。',
};
// Questions others asked, published as they were asked (2026-10-05; before, with personal details removed).
const DISCOVERY = {
  title: '别人在问什么',
  note: '真实的提问和回答。你想问的，可能已经有人问过。',
  attribution: 'AI整理，不是立正本人回复。',
  live: '别人正在问',
  liveMore: '看看他们得到的回答',
  // Under the start screen's map (AmbientMap), above the questions it lights in turn.
  liveMap: '亮起的是这条回答引用的公开资料，越往右越新。打开问题看全部出处。',
  total: n => `已有${n}个公开问答`,
  similar: n => `另外${n}个类似提问`,
  feedback: '反馈或举报',
  feedbackCopied: '这条问答的链接已复制，留言时贴上就行。',
  // While an answer is being written (Working): the newest question someone else asked, one line
  // under the progress, which opens it in the list below; and the word that brings a reader of that
  // list back once their own answer is there (2026-11-10).
  waiting: '等的时候，看看别人刚问的',
  arrived: '你的回答写好了',
  unfinished: '你的回答没有完成',
};
// 我的提问 (history.js): what was asked on this device. Its note is where the page says what the
// privacy policy means for the person: we cannot tell which questions were theirs.
const HISTORY = {
  title: '我的提问',
  note: '只保存在这台设备上。提问不和账号、邮箱或IP记在一起，我们不知道哪个问题是谁问的，所以这份记录只在你手里。换了设备或浏览器，或者清除了浏览器数据，就看不到了。',
  empty: '还没有提问。',
  clear: '全部清除',
  confirm: n => `清除这台设备上的${n}条提问？`,
};
// The numbers come from the deployed release: the sources an ordinary answer may cite, and the programmes.
const count = (counts, key) => (Number.isInteger(counts?.[key]) ? counts[key] : null);
function introSource(counts) {
  const words = count(counts, 'corpus_zi');
  const size = words >= 10000 ? `约${Math.floor(words / 10000)}万字` : '';
  return `从立正的文章、课程和访谈里找答案，每段都能点回原文。${size ? `共${size}。` : ''}`;
}
function inventoryText(counts) {
  const n = key => count(counts, key);
  const parts = [
    n('yuzheng_solo_transcripts') !== null && `${n('yuzheng_solo_transcripts')}份主讲文字稿`,
    n('yuzheng_articles') !== null && `${n('yuzheng_articles')}篇文章`,
    n('yuzheng_comments') && `${n('yuzheng_comments')}条公开回复`,
    n('yuzheng_course_lessons') && `《真本事》${n('yuzheng_course_lessons')}讲`,
    n('structured_public_dialogues') && `${n('structured_public_dialogues')}份结构化文字稿（含不同版本）`,
  ].filter(Boolean);
  return parts.length ? `现在收录${parts.join('、')}\u2060。` : '';
}
// How much there is to answer from (2026-10-15, the owner: say how much, and let readers draw the
// conclusion; never say it is a lot). Counted when the release was built (server/retrieval.py,
// corpus_figures): 字数 as Chinese word processors count it, over the original texts; the dialogue
// lines whose speaker was recognised by voice; the guests and their programmes.
function figuresOf(counts) {
  const n = key => count(counts, key);
  const zi = n('corpus_zi'), lines = n('dialogue_lines_attributed'), year = n('corpus_first_year');
  return [
    zi >= 10000 && {key: 'zi', value: Math.floor(zi / 10000), unit: '万字',
      note: `文章、讲课和对谈的原文${year >= 2000 ? `，${year}年到现在` : ''}`},
    lines >= 10000 && {key: 'lines', value: Math.floor(lines / 10000), unit: '万句', note: '对谈里的话，按声音认出了是谁说的'},
    n('guest_entities') && {key: 'guests', value: n('guest_entities'), unit: '位',
      note: `对谈嘉宾${n('guest_sources') ? `，${n('guest_sources')}期节目` : ''}`},
  ].filter(Boolean);
}
function refinedText(counts) {
  const cards = count(counts, 'reasoning_cards');
  return `还有${cards ? `${cards}张` : ''}判断卡和几份阅读地图，帮回答找到相关的思路。它们由AI整理，每一张都连着原文。`;
}
const MATERIALS = {
  title: '回答从哪里来',
  own: '问立正怎么看，回答会回到他的文章、讲课和访谈原话。引用嘉宾的看法时，会标出是谁说的。',
  guests: '想找某位嘉宾聊过什么，可以选「从哪读起」。问现在的课程和会员权益，可以点开回答引用的官网说明。',
  how: '文章附原文链接，带时间码的视频可以跳到对应片段。需要会员才能观看的原视频会标明。',
  open: '在 Open Context 查看公开原稿、人物目录和提炼',
};
const MESSAGES = {
  quota: '今天的3次已经用完。北京时间每天0点恢复；Founding Member验证后不限次。',
  networkQuota: '今天来自这个网络的免费提问已经很多了，北京时间每天0点恢复；Founding Member验证后不限次。',
  membership: '暂时无法核验Founding Member身份，请稍后再试。这次不扣次数。',
  busy: '现在提问的人有点多，请稍等一会儿再试。',
  unreachable: '暂时连不上，请稍后再试。',
  stream: '回答没能完整读到，可以重新生成。',
  failed: '回答没有完成。问题和已找到的材料都还在，可以重新生成。',
  lost: '连接中断了。问题和已找到的材料都还在，可以重新生成。',
  timeout: '这次等得太久，已经停止等待。问题和材料都还在，可以重新生成。',
  stopped: '已停止。问题还在，可以改一改再发。',
  copy: '浏览器没有允许复制，可以直接选中文字复制。',
  export: '这次没能生成文件，可以稍后再试。',
};

// 分享这条回答: an answered question gets its own public page (share-link.js); the long image and
// the PDF are saved from the same place. Sharing may give back one of today's questions; that offer
// never shows inside WeChat or the iPhone app.
const SHARE = {
  label: '分享这条回答',
  // A conversation of several questions shares one page (2026-10-15), under its latest answer; each
  // answer before it can still be saved as an image or a PDF.
  conversation: '分享这段对话',
  save: '保存这条回答',
  quota: '分享上面的回答，今天多问一次',
  what: PUBLIC_QA.zh.share,
  create: '复制分享链接',
  creating: '正在生成链接…',
  copied: '链接已复制。',
  select: '没能自动复制，长按或选中链接就能复制。',
  bonus: '今天多了一次提问机会。',
  send: '发给朋友…',
  top: '分享',
  card: '保存图片',
  whole: '保存完整回答：',
  long: '长图',
  press: '长按图片，保存或发给朋友',
  copy: '复制链接',
  copiedAgain: '已复制',
  failed: '这次没能生成链接，可以稍后再试。',
  wechat: '打开链接后，点右上角「···」就能发给朋友。',
  // The bar under an answer (ShareBar): the answer's own page, ready as soon as it is written.
  qr: '二维码',
  qrNote: '用手机扫一扫，打开这条回答。',
  qrConversation: '用手机扫一扫，打开这段对话。',
  bonusHint: '分享出去，今天多问一次。',
};

// Visits and a few clicks are counted by Vercel Web Analytics, which lizheng.ai's hosts serve;
// the counts carry no question text. Elsewhere, such as a local build, nothing loads.
function loadAnalytics() {
  if (!/(^|\.)lizheng\.ai$/.test(location.hostname)) return false;
  try {
    window.va = window.va || function () { (window.vaq = window.vaq || []).push(arguments); };
    window.va('beforeSend', analyticsRoute);
    document.head.append(Object.assign(document.createElement('script'), {defer: true, src: '/_vercel/insights/script.js'}));
    return true;
  } catch { return false; }
}
const analytics = loadAnalytics();
const track = (name, data) => {
  if (!analytics) return;
  try { window.va('event', {name, data}); } catch { /* A blocked event must never interrupt a question. */ }
};
const metrics = askMetrics({surface: SURFACE, mark: markUsage, track});
const sourceKind = url => {
  try {
    const host = new URL(url).hostname;
    return /(^|\.)lizheng\.ai$/.test(host) ? 'article' : /youtube\.com$|youtu\.be$|bilibili\.com$/.test(host) ? 'video'
      : /superlinear\.academy$|circle\.so$/.test(host) ? 'community' : 'other';
  } catch { return 'other'; }
};
const trackSource = url => { markUsage('source'); track('Ask Source Click', {surface: SURFACE, kind: sourceKind(url)}); };

// The map (answer-map-panel.jsx): opened to look around, or one of its originals opened from there.
const trackMap = (action, url) => { track('Ask Map', {surface: SURFACE, action}); if (url) trackSource(url); };

const reducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;
const scrollBehavior = () => (reducedMotion() ? 'auto' : 'smooth');
const isMac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);
const contextText = background => BACKGROUND
  .filter(field => background[field.key].trim())
  .map(field => `${field.prompt}：${background[field.key].trim()}`)
  .join('\n');

function Mark({className = ''}) {
  return <svg className={`mark ${className}`} viewBox="0 0 1219.044577 649.234004" aria-hidden="true" focusable="false">
    <g transform="translate(-17.980429,953.72375) scale(0.1,-0.1)" fill="currentColor">{MARK_PATHS.map(d => <path key={d.slice(0, 16)} d={d}/>)}</g>
  </svg>;
}

// Type, not icons: ↗ marks a link that leaves the page, a small chevron what opens in place.
const Ext = () => <span className="ext" aria-hidden="true">↗</span>;
// One black button per place to get the app: the store's logo and its name, without 下载, which
// the label in front already says (2026-10-07, the user: everyone knows these logos). The Apple glyph
// and the Play logo are cut from the stores' own Chinese badges.
const APP_BUTTONS = {
  ios: {name: 'App Store', label: '在 App Store 下载', icon: <svg viewBox="8.6 8.5 18.9 23.2" aria-hidden="true" fill="currentColor">
    <path d="M24.76888,20.30068a4.94881,4.94881,0,0,1,2.35656-4.15206,5.06566,5.06566,0,0,0-3.99116-2.15768c-1.67924-.17626-3.30719,1.00483-4.1629,1.00483-.87227,0-2.18977-.98733-3.6085-.95814a5.31529,5.31529,0,0,0-4.47292,2.72787c-1.934,3.34842-.49141,8.26947,1.3612,10.97608.9269,1.32535,2.01018,2.8058,3.42763,2.7533,1.38706-.05753,1.9051-.88448,3.5794-.88448,1.65876,0,2.14479.88448,3.591.8511,1.48838-.02416,2.42613-1.33124,3.32051-2.66914a10.962,10.962,0,0,0,1.51842-3.09251A4.78205,4.78205,0,0,1,24.76888,20.30068Z"/>
    <path d="M22.03725,12.21089a4.87248,4.87248,0,0,0,1.11452-3.49062,4.95746,4.95746,0,0,0-3.20758,1.65961,4.63634,4.63634,0,0,0-1.14371,3.36139A4.09905,4.09905,0,0,0,22.03725,12.21089Z"/>
  </svg>},
  play: {name: 'Google Play', label: '在 Google Play 下载', icon: <img src={playLogo} alt="" width="20" height="22"/>},
  apk: {name: '安卓安装包', label: '下载安卓安装包', icon: <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3v11m0 0-4.5-4.5M12 14l4.5-4.5M4.5 15.5V19a1.5 1.5 0 0 0 1.5 1.5h12a1.5 1.5 0 0 0 1.5-1.5v-3.5" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round"/></svg>},
};
function AppBadges() {
  const open = key => track('Ask App Link', {surface: SURFACE, app: key});
  return <div className="apps">
    <span className="apps-label">下载App</span>
    {APP_BADGES.map(({key, href}) => {
      const {name, label, icon} = APP_BUTTONS[key];
      // The APK downloads from lizheng.ai; the stores open in a new tab.
      const away = key === 'apk' ? {} : {target: '_blank', rel: 'noopener noreferrer'};
      return <a key={key} className={`app-badge ${key}`} href={href} aria-label={label} {...away} onClick={() => open(key)}>
        {icon}<b>{name}</b>
      </a>;
    })}
  </div>;
}
const Chev = () => <span className="chev" aria-hidden="true"/>;

// Chinese text may break anywhere; keep each phrase together and break after punctuation.
function Phrases({text}) {
  const parts = String(text).match(/[^，。：；、？！]+[，。：；、？！]*/g) || [text];
  return parts.length < 2 ? text : parts.map((part, index) => <span key={index} className="phrase">{part}</span>);
}

function Kind({kind, personal}) {
  const label = kindLabel(kind, personal);
  return label ? <span className={`kind kind-${kind}`}>{label}</span> : null;
}
const isVideo = source => source.source_type?.includes('video');
const sourceLabel = sourceTypeLabel;
const sourceDate = source => source.date?.slice(0, 10) || '日期未标明';

function SourceCard({source, selected, onOpen, prefix, candidate, result}) {
  const member = isMembersOnly(source);
  const lesson = isPaidLesson(source);
  const editions = editionLinks(result, source);
  const attributed = sourceAttributionLabel(source);
  const reason = sourceReason(source);
  return <article id={`${prefix}-source-${source.id}`} className={`source ${candidate ? 'candidate' : ''} ${member ? 'source-member' : ''} ${selected ? 'selected' : ''}`}>
    <div className="source-meta">
      <span className={`source-num ${member ? 'member' : ''}`}>{source.id.slice(1)}</span>
      <span className={member ? 'member-video-badge' : undefined}>{sourceLabel(source)}</span>
      <time>{sourceDate(source)}</time>
    </div>
    <a className={lesson ? 'source-title lesson-title' : 'source-title'} aria-label={lesson ? `查看课节，${source.title}` : undefined} href={source.url} target="_blank" rel="noreferrer" onClick={() => trackSource(source.url)}>{citationTitle(source)}<Ext/></a>
    {attributed && <p className="source-reason">{attributed}</p>}
    {member && <p className="source-access-note">{sourceAccessNote(source)}</p>}
    {member && !lesson && <div className="source-access-links">
      {source.text_access === 'public' && source.public_copy_url && <a className="public-copy" href={source.public_copy_url} target="_blank" rel="noopener noreferrer">阅读公开文字稿<Ext/></a>}
      {memberVideoUrl(source) && <a className="source-video-cta" href={memberVideoUrl(source)} target="_blank" rel="noopener noreferrer" onClick={() => trackSource(source.url)}>观看会员完整视频<Ext/></a>}
    </div>}
    {memberJoinUrl([source]) && <p className="source-join">
      <a href={memberJoinUrl([source])} target="_blank" rel="noopener noreferrer">加入 YouTube 频道会员<Ext/></a>
      <span>与 Founding Member 的提问次数无关</span>
    </p>}
    {source.timecode && <a className="source-time" href={source.url} target="_blank" rel="noreferrer" onClick={() => trackSource(source.url)}>{source.timecode}</a>}
    {editions.length > 0 && <p className="source-editions">同一作品{editions.map(link =>
      <a key={link.url} className="inline-link" href={link.url} title={link.title} target="_blank" rel="noreferrer" onClick={() => trackSource(link.url)}>{link.platform}<Ext/></a>)}</p>}
    {reason && <p className="source-reason">{reason}</p>}
    {(!lesson || source.excerpt) && <details onToggle={event => { if (event.currentTarget.open) onOpen?.(source.id); }}>
      {/* A shared answer's page carries no excerpts (pages search engines read never do): its note only. */}
      <summary>{source.excerpt ? '看片段' : '看说明'}<Chev/>{source.excerpt && <span className="excerpt-preview" aria-hidden="true">{source.excerpt}</span>}</summary>
      {source.excerpt && <p className="excerpt">{source.excerpt}</p>}
      <p className="attribution">{sourceCredit(source)}</p>
      {transcriptQualityNote(source) && <p className="source-quality-note">{transcriptQualityNote(source)}</p>}
      {source.public_copy_url && !(isMembersOnly(source) && source.text_access === 'public') && <a className="public-copy" href={source.public_copy_url} target="_blank" rel="noreferrer">阅读公开资料副本<Ext/></a>}
    </details>}
  </article>;
}

// The numbers keep their elements while the page around them re-renders (a second counted, a share
// link ready): the card open at one is placed by it.
function Markdown({text, sources, onSelect}) {
  // A space before a number would let it start a line, apart from the words it marks.
  const content = String(text || '').replace(/(\S)[ \t]+(?=\[S\d+\](?!\())/g, '$1').replace(/\[(S\d+)\](?!\()/g, '[$1](#cite-$1)');
  const select = useRef(onSelect);
  select.current = onSelect;
  const components = useMemo(() => ({a: ({href, children}) => {
    if (href?.startsWith('#cite-')) {
      const id = href.slice(6);
      const source = sources.find(item => item.id === id);
      return source
        // A footnote mark: an inline link (a button would sit apart in the line), joined to the word it marks.
        ? <>{'\u2060'}<a className={`cite ${isMembersOnly(source) ? 'member' : ''}`} href={`#source-${id}`} aria-haspopup="dialog" onClick={event => { event.preventDefault(); select.current(id, {at: event.currentTarget}); }} title={`${sourceLabel(source)} · ${citationTitle(source)}`} aria-label={`查看出处${id.slice(1)}`}>{id.slice(1)}</a></>
        : null;
    }
    return <span>{children}</span>;
  }}), [sources]);
  return <ReactMarkdown components={components}>{content}</ReactMarkdown>;
}

// A source named in the boundary note shows as its number, like in the text.
function Limits({text, sources, onSelect}) {
  return <div className="limits"><div><b>这个回答的边界</b><Markdown text={text.replace(/\[?\b(S\d+)\b\]?/g, '[$1]')} sources={sources} onSelect={onSelect}/></div></div>;
}

// The originals by name, each opening at a tap (2026-12-22, the owner: many readers do not see the
// numbers). Right under the conclusion, so whoever came for the article itself has it at once; the
// numbers are the text's own. Three show, the rest at a tap.
const TITLES_SHOWN = 3;
function SourceTitles({sources}) {
  const [all, setAll] = useState(false);
  const listed = sources.filter(source => openableUrl(source.url));
  if (!listed.length) return null;
  const shown = all || listed.length <= TITLES_SHOWN + 1 ? listed : listed.slice(0, TITLES_SHOWN);
  return <nav className="source-titles" aria-label="这条回答用到的原文">
    {shown.map(source => <a key={source.id} className={isMembersOnly(source) ? 'member' : undefined} href={source.url} target="_blank" rel="noopener noreferrer" onClick={() => trackSource(source.url)}>
      <b aria-hidden="true">{source.id.slice(1)}</b>
      <span className="source-titles-name"><strong>{citationTitle(source)}</strong>
        <small>{[sourceLabel(source), sourceDate(source)].join(' · ')}</small></span>
      <span className="source-titles-open">{openLabel(source)}<Ext/></span>
    </a>)}
    {shown.length < listed.length && <button type="button" onClick={() => setAll(true)}>还有{listed.length - shown.length}份<Chev/></button>}
  </nav>;
}
const openLabel = source => (source.timecode && isVideo(source) ? '观看' : '打开');

// The original a number stands for, opened where the number is (2026-12-22): from the text and from
// the map alike, so nobody is taken away from the line they were reading. `at` is the number, or
// the spot on the map; the card stays with it as the page grows, under it or, near the bottom, over it.
function SourcePopover({source, result, at, onClose}) {
  const box = useRef(null);
  const [place, setPlace] = useState(null);
  const close = useRef(onClose);
  close.current = onClose;
  useLayoutEffect(() => {
    const put = () => {
      const node = box.current;
      if (!node) return;
      // Its number was written again (an answer still arriving): the card stays where it is.
      const spot = at.getRect ? at.getRect() : at.isConnected ? at.getClientRects()[0] : null;
      if (!spot) return;
      const width = document.documentElement.clientWidth, edge = 12, height = node.offsetHeight;
      // On a wide screen the card keeps to the column of the text.
      const column = width > 640 && at.closest?.('.answer, .partial')?.getBoundingClientRect();
      const from = column ? column.left : edge, to = column ? column.right : width - edge;
      const left = Math.max(from, Math.min(spot.left + spot.width / 2 - node.offsetWidth / 2, to - node.offsetWidth));
      const above = spot.bottom + 10 + height > innerHeight - edge && spot.top - 10 - height > 72;
      setPlace({left: left + scrollX, top: (above ? spot.top - 10 - height : spot.bottom + 10) + scrollY});
    };
    put();
    const watch = new ResizeObserver(put);
    watch.observe(document.body);
    watch.observe(box.current);
    window.addEventListener('resize', put);
    return () => { watch.disconnect(); window.removeEventListener('resize', put); };
  }, [at, source]);
  useEffect(() => {
    box.current?.focus({preventScroll: true});
    const outside = event => { if (!box.current?.contains(event.target) && !event.target.closest?.('.cite')) close.current(); };
    const key = event => {
      if (event.key !== 'Escape') return;
      close.current();
      at.focus?.({preventScroll: true});
    };
    document.addEventListener('pointerdown', outside);
    document.addEventListener('keydown', key);
    return () => { document.removeEventListener('pointerdown', outside); document.removeEventListener('keydown', key); };
  }, [at]);
  return <div className="source-pop" ref={box} role="dialog" aria-label={`出处${source.id.slice(1)}`} tabIndex={-1}
    style={place ? {left: place.left, top: place.top} : {visibility: 'hidden', left: 0, top: 0}}>
    <button type="button" className="icon-button source-pop-close" aria-label="关闭" onClick={onClose}><X size={18}/></button>
    <SourceCard source={source} result={result} prefix="pop"/>
    {openableUrl(source.url) && <a className="pill-button source-pop-open" href={source.url} target="_blank" rel="noopener noreferrer" onClick={() => trackSource(source.url)}>
      {source.timecode && isVideo(source) ? `从 ${source.timecode} 看原视频` : isPaidLesson(source) ? '打开课节' : '打开原文'}<Ext/></a>}
  </div>;
}

// A section ends with the names of the originals it draws on, unless the whole answer has only one,
// which is already named under the conclusion.
function SectionBlock({section, sources, onSelect, personal}) {
  const ids = sources.length > 1 ? sectionCitations(section, sources) : [];
  return <section className="answer-section">
    <div className="section-head"><h3>{section.heading}</h3><Kind kind={section.kind} personal={personal}/></div>
    <Markdown text={section.body} sources={sources} onSelect={onSelect}/>
    {ids.length > 0 && <ul className="section-sources" aria-label="这一段的出处">
      {ids.map(id => {
        const source = sources.find(item => item.id === id), url = openableUrl(source.url);
        const inner = <><b>{id.slice(1)}</b><span>{citationTitle(source)}{url && <Ext/>}</span></>;
        const kind = isMembersOnly(source) ? 'member' : undefined;
        return <li key={id}>{url
          ? <a className={kind} href={url} target="_blank" rel="noopener noreferrer" onClick={() => trackSource(url)}>{inner}</a>
          : <button type="button" className={kind} onClick={event => onSelect(id, {at: event.currentTarget})}>{inner}</button>}</li>;
      })}
    </ul>}
  </section>;
}

function Summary({onVisible, children}) {
  const ref = useRef(null);
  useEffect(() => whenVisible(ref.current, onVisible), [onVisible]);
  return <div className="summary" ref={ref}>{children}</div>;
}

function Working({message, elapsed, other, onStop, onSelect, onReport, onOther}) {
  const candidates = message.previewSources || [];
  const stale = message.lastActivity && Date.now() - message.lastActivity > 12000;
  // Said once, at the top: what there is to read already, or what is being done.
  const status = message.partial && message.progress?.stage === 'drafting'
    ? message.partial.sections.length ? `写好${message.partial.sections.length}段了，还在写…` : '先看结论，后面还在写…'
    : message.progress?.message || '正在连接服务…';
  return <section className="working" aria-label="回答进度">
    <div className="working-top">
      <LoaderCircle size={18} className="spin" aria-hidden="true"/>
      <p role="status">{status}</p>
      <button type="button" className="ghost-button" onClick={onReport}>{REPORT_COPY.zh.button}</button>
      <button type="button" className="ghost-button" onClick={onStop}>停止</button>
    </div>
    {/* The conclusion as soon as it is checked, where the reader already is; the map opens under the
        question while there is nothing to read, then folds in under the conclusion with the numbers
        of what it draws on. It is one figure all along: keep it in this place. */}
    {message.partial && <div className="partial">
      {message.partial.summary && <Summary onVisible={message.onVisible}><Markdown text={message.partial.summary} sources={message.partial.sources} onSelect={onSelect}/></Summary>}
    </div>}
    <AnswerMapPanel message={message} live onSelect={onSelect}/>
    {message.partial?.sections.length > 0 && <div className="partial partial-more">
      {message.partial.sections.map((section, index) => <SectionBlock key={index} section={section} sources={message.partial.sources} onSelect={onSelect} personal={!!message.context}/>)}
    </div>}
    {/* Something else to read meanwhile: it opens in 别人在问什么 below. */}
    {other && <button type="button" className="working-peek" onClick={() => onOther(other)}>
      <span className="working-peek-label">{DISCOVERY.waiting}</span>
      <span className="working-peek-question">{other.question}</span>
      <span className="working-peek-go" aria-hidden="true">↓</span>
    </button>}
    <p className="working-note">
      <span>{message.model} · 已用{elapsed}秒</span>
      <span>{stale ? '有一会儿没收到新进展了，还在等。' : candidates.length ? '回答还在整理，可以先读找到的材料。' : '找到材料后，会先在这里给你看。'}</span>
    </p>
    {elapsed >= 30 && <p className="working-note">这次整理得久一些。可以先读原文；停止也会保留问题和已找到的材料。</p>}
    {message.approach && <div className="approach">
      <h3>回答思路</h3>
      <p>{message.approach.summary}</p>
      {message.approach.questions?.length > 0 && <ul>{message.approach.questions.map(item => <li key={item}>{item}</li>)}</ul>}
      {message.approach.note && <small>{message.approach.note}</small>}
    </div>}
    {candidates.length > 0 && <Candidates sources={candidates} turnId={message.id} onSelect={onSelect}/>}
  </section>;
}

function Candidates({sources, turnId, onSelect}) {
  const card = source => <SourceCard key={`${source.id}-${source.url}`} source={source} candidate prefix={`turn-${turnId}`} onOpen={onSelect}/>;
  return <div className="candidates">
    <div className="candidates-head"><h3>已找到的材料</h3><span>候选，不一定都会用上</span></div>
    {sources.slice(0, 2).map(card)}
    {sources.length > 2 && <details className="candidates-all">
      <summary>看全部{sources.length}份候选材料<Chev/></summary>
      {sources.slice(2).map(card)}
    </details>}
  </div>;
}

// `step` is where a Founding verification stands, so it never looks like nothing happened.
function AccountLine({account, waking, busy, step, foundingOpen, onToggleFounding, onLogin, onLoginHere, onLogout, onRetry}) {
  if (!account && waking) return <p className="account" aria-live="polite"><span className="account-pending">正在唤醒问答服务…</span></p>;
  if (!account?.enabled) return null;
  if (account.unavailable) return <p className="account" aria-live="polite"><span>暂时读不到今天的次数。</span><button type="button" className="text-button" onClick={onRetry}>重试</button></p>;
  if (account.founding) return <p className="account" aria-live="polite">{step === 'verified' ? <b className="account-verified">验证成功 · Founding Member · 不限次</b> : <span className="account-strong">Founding Member · 不限次</span>}<button type="button" className="text-button" disabled={busy} onClick={onLogout}>退出</button></p>;
  const remaining = account.remaining ?? 3;
  const howToJoin = IN_APP ? null : <button type="button" className="text-button account-toggle" aria-expanded={foundingOpen} aria-controls="founding-info" onClick={onToggleFounding}>如何成为</button>;
  return <p className="account" aria-live="polite">
    <span className={remaining === 0 ? 'account-empty' : 'account-strong'}>{remaining === 0 ? '今天的3次已用完，北京时间0点恢复' : `今天还能问${remaining}次`}</span>
    {account.authenticated
      ? <><span className={step === 'member' ? 'account-notice' : undefined}>已登录，未核验到Founding资格</span>{howToJoin}<button type="button" className="text-button" disabled={busy} onClick={onLogout}>退出</button></>
      : step === 'pending'
        ? <><span className="account-pending">请在弹出的窗口里完成验证</span><button type="button" className="text-button" onClick={onLoginHere}>没看到窗口？在本页验证</button></>
        : account.login_ready && <>{step === 'incomplete' && <span>这次没有完成验证</span>}<span className="account-offer">Founding Member不限次：<button type="button" className="text-button" disabled={busy} onClick={onLogin}>验证身份</button>{howToJoin && <><span className="account-sep" aria-hidden="true">·</span>{howToJoin}</>}</span></>}
  </p>;
}

// The QR code of an answer's page, drawn when asked for (qrcode-generator, as the saved image's).
function QrCode({url, note = SHARE.qrNote}) {
  const [svg, setSvg] = useState('');
  useEffect(() => {
    let alive = true;
    import('qrcode-generator').then(({default: qrcode}) => {
      if (!alive) return;
      const qr = qrcode(0, 'M');
      qr.addData(url);
      qr.make();
      setSvg(qr.createSvgTag({cellSize: 4, margin: 2, scalable: true}));
    }, () => {});
    return () => { alive = false; };
  }, [url]);
  return <figure className="share-qr">
    <div className="share-qr-code" aria-hidden="true" dangerouslySetInnerHTML={{__html: svg}}/>
    <figcaption>{note}</figcaption>
  </figure>;
}

// 分享这条回答, under every finished answer: its own page as soon as it is written, with what to
// do with it. An answer to a question with the situation gets its page only when asked for, after
// saying what the page shows; so does one whose page could not be made at once. In a conversation
// the page is the conversation's, under its latest answer; the answers before it only save.
function ShareBar({state = {}, label = SHARE.label, link, bonus, exporting, onCreate, onCopy, onSend, onQr, onExport}) {
  const ready = link && state.phase === 'ready';
  const saving = (kind, text) => (exporting === kind ? '正在生成…' : text);
  return <div className="share-bar">
    <p className="share-label">{label}</p>
    {ready ? <a className="share-url" href={state.url} target="_blank" rel="noopener">{shareDisplay(state.url)}<Ext/></a>
      : link && state.phase !== 'working' && <p className="share-note">{SHARE.what}</p>}
    {state.error && <p className="share-error" role="alert">{state.error}</p>}
    <div className="share-actions">
      {ready ? <button type="button" className="pill-button share-primary" onClick={onCopy}>{state.copied ? SHARE.copiedAgain : SHARE.copy}</button>
        : link && <button type="button" className="pill-button share-primary" disabled={state.phase === 'working'} onClick={onCreate}>{state.phase === 'working' ? SHARE.creating : SHARE.create}</button>}
      <button type="button" className="pill-button" disabled={!!exporting} onClick={() => onExport('card')}>{saving('card', SHARE.card)}</button>
      {ready && typeof navigator.share === 'function' && <button type="button" className="pill-button" onClick={onSend}>{SHARE.send}</button>}
      {ready && <button type="button" className="pill-button" aria-expanded={!!state.qr} onClick={onQr}>{SHARE.qr}</button>}
    </div>
    {/* 保存图片 is one screen: the question, the conclusion and the originals' names (2026-12-22, the
        owner: 更短). The whole answer is still a tap away. */}
    <p className="share-whole">{SHARE.whole}
      <button type="button" className="text-button" disabled={!!exporting} onClick={() => onExport('long')}>{saving('long', SHARE.long)}</button>
      <button type="button" className="text-button" disabled={!!exporting} onClick={() => onExport('pdf')}>{saving('pdf', 'PDF')}</button>
    </p>
    {ready && (state.copied === false || state.copied || state.bonus === 'granted') && <p className="share-status" role="status">
      {state.copied ? SHARE.copied : state.copied === false ? SHARE.select : ''}{state.bonus === 'granted' && <b>{SHARE.bonus}</b>}
    </p>}
    {ready && bonus && state.bonus !== 'granted' && <p className="share-bonus">{SHARE.bonusHint}</p>}
    {ready && state.qr && <QrCode url={state.url} note={label === SHARE.conversation ? SHARE.qrConversation : SHARE.qrNote}/>}
    {ready && IN_WECHAT && <p className="share-hint">{SHARE.wechat}</p>}
  </div>;
}

// The line an answer opens with, and 分享 at its end: a reader who wants to pass it on need not read
// to the bottom first (2026-12-22). It opens the same share bar as the one under the answer.
function AnswerTop({children, open, onToggle, bar}) {
  return <>
    <div className="answer-top">
      <p className="answer-meta">{children}</p>
      {bar && <button type="button" className="share-top" aria-expanded={open} onClick={onToggle}><Share size={15} aria-hidden="true"/>{SHARE.top}</button>}
    </div>
    {bar && open && <div className="share-top-panel">{bar}</div>}
  </>;
}

// A saved picture inside WeChat, which neither downloads nor passes on a page's files: shown whole,
// to be kept with a long press.
function SavedImage({image, onClose}) {
  const ref = useRef(null);
  useEffect(() => {
    ref.current?.focus();
    const key = event => { if (event.key === 'Escape') onClose(); };
    document.addEventListener('keydown', key);
    return () => document.removeEventListener('keydown', key);
  }, []);
  return <div className="backdrop saved-image" onClick={onClose}>
    <section role="dialog" aria-modal="true" aria-label="保存图片" tabIndex={-1} ref={ref} onClick={event => event.stopPropagation()}>
      <p>{SHARE.press}<button type="button" className="icon-button" aria-label="关闭" onClick={onClose}><X size={20}/></button></p>
      <img src={image} alt="这条回答的图片"/>
    </section>
  </div>;
}

// What a Founding Member is and how to become one, opened from the count line.
function FoundingInfo({account, busy, step, onLogin}) {
  return <div className="founding-info" id="founding-info">
    <p className="founding-title">什么是Founding Member</p>
    <p>Stay Superlinear前3,000位新年费会员是Founding Member，一年$149/¥999。AI Builder、AI Architect的老学员也是。</p>
    <p>会员每年有12+场嘉宾大师课，每个月和鸭哥与立正直播答疑，问问立正也不限次。</p>
    <p className="founding-actions">
      <a className="founding-join" href={stayLink('founding_panel')} target="_blank" rel="noopener noreferrer" onClick={() => track('Ask Membership Click', {surface: SURFACE, location: 'founding_panel'})}>了解会员<Ext/></a>
      {!account.authenticated && account.login_ready && step !== 'pending' && <button type="button" className="text-button" disabled={busy} onClick={onLogin}>已经是？验证身份</button>}
    </p>
  </div>;
}

// One published question. Its answer opens in place and reads like one in a conversation.
// In 最常问 a card leads with how many similar askings it stands for; in 最近问 with when it was
// asked, showing that count below when it says more than one.
const DISCOVERY_VIEWS = [['recent', '最近问'], ['frequent', '最常问']];

// A like, as Product Hunt and Reddit show one: an arrow over the count, beside the question. Anyone
// may like, counted by browser (2026-10-05); green once liked, and no count until someone has.
function Upvote({like, nested, onLike}) {
  return <button type="button" className={`upvote ${like.voted ? 'on' : ''} ${nested ? 'nested' : ''}`} aria-pressed={like.voted}
    aria-label={like.likes > 0 ? `有帮助，${like.likes}人` : '有帮助'} title={like.voted ? '取消' : '有帮助'} onClick={onLike}>
    <span className="upvote-arrow" aria-hidden="true"/>
    {like.likes > 0 && <span className="upvote-count">{like.likes}</span>}
  </button>;
}

function QuestionCard({card, open, detail, like, share, exporting, feedback, selected, nested, children, onToggle, onSimilar, onLike, onQr, onExport, onCopy, onSend, onSelect, onFeedback, shareTop, onShareTop}) {
  const prefix = `q-${card.public_id}`;
  const similar = card.similar_count ?? card.topic_question_count;
  const often = card.role === 'common' && similar >= 2;
  const meta = !often && similar >= 2 ? `${similar}次类似提问` : '';
  const answer = detail && typeof detail === 'object' ? detail.answer : null;
  const turns = answer ? detail.turns || [] : [];
  const select = (id, options) => onSelect(prefix, id, answer, options);
  const shareBar = answer && <ShareBar state={share} link bonus={false} label={turns.length ? SHARE.conversation : SHARE.label} exporting={exporting}
    onCopy={onCopy} onSend={onSend} onQr={onQr} onExport={kind => onExport(kind, answer, turns)}/>;
  const mapMessage = useMemo(() => (answer ? {id: card.public_id, public: true, result: {...answer, status: 'answered'}} : null), [answer, card.public_id]);
  return <article className={`qcard ${open ? 'open' : ''} ${nested ? 'nested' : ''}`} id={nested ? undefined : `qcard-${card.public_id}`}>
    <div className="qcard-row">
      <button type="button" className="qcard-head" aria-expanded={open} onClick={onToggle}>
        {often ? <span className="qcard-time often">{similar}次类似提问</span>
          : card.asked_at
          ? <time className={`qcard-time ${Date.now() - Date.parse(card.asked_at) < 3600000 ? 'fresh' : ''}`} dateTime={card.asked_at}
            title={new Date(card.asked_at).toLocaleString('zh-CN', {dateStyle: 'long', timeStyle: 'short'})}>{askedAgo(card.asked_at)}</time>
          : <span className="qcard-time common">常被问到</span>}
        <span className="qcard-question">{card.question}</span>
        {!open && !nested && card.summary && <span className="qcard-summary">{card.summary}</span>}
        {meta && <span className="qcard-meta">{meta}</span>}
      </button>
      <Upvote like={like} nested={nested} onLike={onLike}/>
    </div>
    {open && <div className="qcard-body">
      {answer ? <div className="answer">
        <AnswerTop open={shareTop} onToggle={onShareTop} bar={shareBar}><span>{answer.sources.some(isPaidLesson) ? 'AI整理' : 'AI根据公开材料整理'}</span></AnswerTop>
        <div className="summary"><Markdown text={answer.summary} sources={answer.sources} onSelect={select}/></div>
        <AnswerMapPanel message={mapMessage} onSelect={select} onEvent={trackMap}
          selected={selected?.startsWith(`${prefix}:`) ? selected.slice(prefix.length + 1) : null}/>
        <SourceTitles sources={answer.sources}/>
        {answer.sections.map((section, index) => <SectionBlock key={index} section={section} sources={answer.sources} onSelect={select}/>)}
        {answer.limitations && <Limits text={answer.limitations} sources={answer.sources} onSelect={select}/>}
        {answer.sources.length > 0 && <details className="inline-sources">
          <summary>回到{answer.sources.length}份原文<Chev/></summary>
          <div>{answer.sources.map(source => <SourceCard key={source.id} source={source} prefix={prefix} selected={selected === `${prefix}:${source.id}`}/>)}</div>
        </details>}
        {/* The rest of the conversation (2026-10-15): each follow-up after the answer, as on its page. */}
        {turns.map((turn, index) => {
          const turnPrefix = `${prefix}-t${index + 2}`;
          const pick = (id, options) => onSelect(turnPrefix, id, turn.answer, options);
          return <section className="qcard-turn" key={turnPrefix} aria-label={`追问：${turn.question}`}>
            <p className="qcard-turn-label">追问</p>
            <h3 className="qcard-turn-question"><Phrases text={turn.question}/></h3>
            <div className="summary"><Markdown text={turn.answer.summary} sources={turn.answer.sources} onSelect={pick}/></div>
            <SourceTitles sources={turn.answer.sources}/>
            {turn.answer.sections.map((section, i) => <SectionBlock key={i} section={section} sources={turn.answer.sources} onSelect={pick}/>)}
            {turn.answer.limitations && <Limits text={turn.answer.limitations} sources={turn.answer.sources} onSelect={pick}/>}
            {turn.answer.sources.length > 0 && <details className="inline-sources">
              <summary>回到{turn.answer.sources.length}份原文<Chev/></summary>
              <div>{turn.answer.sources.map(source => <SourceCard key={source.id} source={source} prefix={turnPrefix} selected={selected === `${turnPrefix}:${source.id}`}/>)}</div>
            </details>}
          </section>;
        })}
        {shareBar}
        <p className="qcard-attribution">{DISCOVERY.attribution}</p>
      </div> : <p className="qcard-note">{detail === 'failed' ? '这条回答暂时打不开，请稍后再试。' : '正在打开…'}</p>}
      <div className="qcard-actions">
        {/* Where reading an answer ends, the same like as beside the question. */}
        <button type="button" className={`pill-button qcard-like ${like.voted ? 'on' : ''}`} aria-pressed={like.voted} onClick={onLike}>
          <span className="upvote-arrow" aria-hidden="true"/>有帮助{like.likes > 0 && <span className="qcard-like-count">{like.likes}</span>}
        </button>
        <button type="button" className="pill-button" onClick={onSimilar}>问个类似的</button>
        {/* Feedback and reports go to the community post, with this answer's link on the clipboard. */}
        <a className="qcard-feedback" href={LINKS.feedback} target="_blank" rel="noopener noreferrer" onClick={onFeedback}>{DISCOVERY.feedback}<Ext/></a>
      </div>
      {feedback && <p className="qcard-feedback-note" role="status">{DISCOVERY.feedbackCopied}</p>}
    </div>}
    {children}
  </article>;
}

// A shared answer's page (ask.lizheng.ai/s/<date>/<word>, made by lizheng.ai's shared/ask-share-page.ts)
// is this page with that answer in it (#ask-shared): it opens as the conversation, as its asker saw
// it, and can be followed up. Since 2026-10-13 (the owner: the link should show what the asker sees).
// So is a public question's shared link, ask.lizheng.ai/q/<id> (2026-10-14: 别人在问什么's links look
// like this page too). A page is a whole conversation (2026-10-15): its first question, then `turns`,
// the follow-ups answered after it.
const answeredResult = answer => answer?.status === 'answered' && typeof answer.summary === 'string'
  && Array.isArray(answer.sections) && Array.isArray(answer.sources);
const SHARED = (() => {
  try {
    const value = JSON.parse(document.getElementById('ask-shared')?.textContent || 'null');
    if (!value || typeof value.question !== 'string' || !value.question.trim() || typeof value.url !== 'string'
      || !/^https:\/\/ask\.lizheng\.ai\/[sq]\//.test(value.url) || !answeredResult(value.answer)) return null;
    const turns = Array.isArray(value.turns)
      ? value.turns.filter(turn => turn && typeof turn.question === 'string' && turn.question.trim() && answeredResult(turn.answer)) : [];
    return {...value, answer: readerAnswer(value.answer), turns: turns.map(turn => ({...turn, answer: readerAnswer(turn.answer)}))};
  } catch { return null; }
})();
// A shared page this device asked: its asker goes on in the same conversation, on the same page.
const SHARED_OWN = SHARED ? conversationAt(SHARED.url) : null;
// The conversation on screen when the page opens: a shared page's, each question as its asker saw it.
const SHARED_TURNS = SHARED ? [SHARED, ...SHARED.turns].map((turn, index) => ({id: index + 1, question: turn.question.trim(),
  intent: turn.intent || 'understand', context: '', personal: turn.intent === 'apply', shared: !SHARED_OWN, followUp: index > 0, model: '',
  result: turn.answer, askedAt: turn.created_at || ''})) : [];
// The address bar follows the conversation's latest answer: its own page once it has one, else the
// start. Only where /s/… is this page (ask.lizheng.ai, the app, a local build).
const SHARE_PATHS = location.hostname === 'ask.lizheng.ai' || /^(localhost|127\.0\.0\.1)$/.test(location.hostname);

// When a question on this device was asked: 今天 14:32, 10月3日 9:05, then the year when it is not this one.
function askedOn(iso, now = new Date()) {
  const date = new Date(iso);
  const time = date.toLocaleTimeString('zh-CN', {hour: 'numeric', minute: '2-digit'});
  if (date.toDateString() === now.toDateString()) return `今天 ${time}`;
  return `${date.getFullYear() === now.getFullYear() ? '' : `${date.getFullYear()}年`}${date.getMonth() + 1}月${date.getDate()}日 ${time}`;
}

// 我的提问: the conversations asked on this device, the latest first, each titled by its first
// question. Opening one shows the conversation, where it can be followed up and shared; each can be
// deleted, or all of them.
function MyQuestions({items, busy, close, onOpen, onForget, onForgetAll}) {
  const ref = useRef(null);
  const [confirming, setConfirming] = useState(false);
  useEffect(() => {
    const previous = document.activeElement;
    ref.current?.focus();
    const handler = event => {
      if (event.key === 'Escape') close();
      if (event.key !== 'Tab') return;
      const all = ref.current?.querySelectorAll('button:not(:disabled),a');
      const first = all?.[0], last = all?.[all.length - 1];
      if (event.shiftKey && (document.activeElement === first || document.activeElement === ref.current)) { event.preventDefault(); last?.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
    };
    document.addEventListener('keydown', handler);
    return () => { document.removeEventListener('keydown', handler); previous?.focus(); };
  }, []);
  return <div className="backdrop" onClick={close}>
    <section className="dialog history" role="dialog" aria-modal="true" aria-labelledby="history-title" tabIndex={-1} ref={ref} onClick={event => event.stopPropagation()}>
      <button type="button" className="icon-button dialog-close" aria-label="关闭" onClick={close}><X size={20}/></button>
      <h2 id="history-title">{HISTORY.title}</h2>
      <p className="dialog-intro">{HISTORY.note}<a className="inline-link" href={LINKS.privacy} target="_blank" rel="noopener noreferrer">隐私政策<Ext/></a></p>
      {items.length ? <ol className="history-list">{items.map(item => <li key={item.id}>
        <button type="button" className="history-item" disabled={busy} onClick={() => onOpen(item)}>
          <time dateTime={item.asked_at}>{askedOn(item.asked_at)}{item.turns.length > 1 ? ` · 追问${item.turns.length - 1}次` : ''}</time>
          <span>{item.question}</span>
        </button>
        <button type="button" className="icon-button history-forget" aria-label={`删除这条提问：${item.question.slice(0, 30)}`} title="删除" onClick={() => onForget(item.id)}><X size={16}/></button>
      </li>)}</ol> : <p className="history-empty">{HISTORY.empty}</p>}
      {items.length > 0 && <div className="history-foot">
        {confirming ? <p role="alert">{HISTORY.confirm(items.length)}
          <button type="button" className="text-button" onClick={() => { setConfirming(false); onForgetAll(); }}>清除</button>
          <button type="button" className="text-button" onClick={() => setConfirming(false)}>取消</button>
        </p> : <button type="button" className="text-button" onClick={() => setConfirming(true)}>{HISTORY.clear}</button>}
      </div>}
    </section>
  </div>;
}

// The iPhone app asks once before the first question goes to the AI service, as App Store rules
// require explicit permission before sharing personal data with a third-party AI.
const CONSENT_KEY = 'ask-app-ai-consent';
// Retire earlier permission when recipients, public-use disclosure or archive mode change.
// There is no backup model since 2026-11-22. `no-backup:none` stays in the scope: it is what pages
// from before that day compute once /api/meta stops naming one, so nobody is asked twice.
const courseEnabled = meta => typeof meta?.paid_course_ready === 'boolean';
const consentScope = meta => (courseEnabled(meta) ? 'paid-course-v1:' : '') + `v4:${meta?.model || 'AI'}:${answerService(meta?.model) || 'unknown'}:no-backup:none:OpenAI:${meta?.ops_logging?.enabled === true}:${meta?.ops_logging?.notice || 'v1'}:${meta?.ops_logging?.answer_archive === true}:${meta?.ops_logging?.public_display || 'none'}:${meta?.ops_logging?.context_archive === true}`;
const readConsent = scope => { try { return localStorage.getItem(CONSENT_KEY) === scope; } catch { return false; } };
const saveConsent = scope => { try { localStorage.setItem(CONSENT_KEY, scope); } catch { /* asked again next visit */ } };
const clearConsent = () => {
  try { localStorage.setItem(CONSENT_KEY, 'revoked'); return true; } catch {}
  try { localStorage.removeItem(CONSENT_KEY); return true; } catch { return false; }
};

function AppConsent({meta, publicArchive, contextKept, onAgree, onCancel}) {
  const ref = useRef(null);
  const recipient = answerService(meta?.model);
  useEffect(() => {
    const previousOverflow = document.documentElement.style.overflow;
    document.documentElement.style.overflow = 'hidden';
    ref.current?.focus();
    const handler = event => {
      if (event.key === 'Escape') onCancel();
      if (event.key !== 'Tab') return;
      const items = ref.current?.querySelectorAll('button:not(:disabled),a');
      const first = items?.[0], last = items?.[items.length - 1];
      if (event.shiftKey && (document.activeElement === first || document.activeElement === ref.current)) { event.preventDefault(); last?.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
    };
    document.addEventListener('keydown', handler);
    return () => {
      document.removeEventListener('keydown', handler);
      document.documentElement.style.overflow = previousOverflow;
    };
  }, []);
  return <div className="backdrop" onClick={onCancel}>
    <section className="dialog consent" role="dialog" aria-modal="true" aria-labelledby="consent-title" tabIndex={-1} ref={ref} onClick={event => event.stopPropagation()}>
      <h2 id="consent-title">{publicArchive ? '参与公开问答' : '同意AI处理你的输入'}</h2>
      <p>{publicArchive ? `${PUBLIC_QA.zh.notice} 同意后保存问题、完整回答与出处，用于帮助别人、改进回答和内容选题。` : '提问按输入旁的说明和隐私政策保存，用于改进回答及内容选题。'}</p>
      <p><b>AI处理</b><br/>Builder Space转交输入给{recipient || '待确认的服务商'}生成回答、OpenAI匹配资料。回答AI接收问题、选填处境、最多6轮问题与回答摘要及公开资料{courseEnabled(meta) && '，也可能收到相关的 AI Builders 付费教材片段'}；OpenAI接收用于匹配的问题、处境及必要时的上一轮问题。{recipient === 'DeepSeek' && 'DeepSeek可能保留输入并用于改进模型，没有训练退出选项。'}</p>
      <p><b>公开范围</b><br/>{publicArchive ? `每个问答都原样放进「别人在问什么」。一段对话一个网页，标题是第一个问题，接着问的也在里面，显示问题、完整回答与出处，可被搜索找到。${contextKept ? '处境原文只用于分析。' : '不保存处境原文。'}回答引用的细节也可能公开。` : '当前保存说明不包含公开使用。'}</p>
      <p>发送前不会自动去掉个人信息；邮箱和登录信息不交给AI。<a className="inline-link" href={LINKS.privacy} target="_blank" rel="noopener noreferrer">隐私政策<Ext/></a> · <a className="inline-link" href="https://space.ai-builders.com/privacy" target="_blank" rel="noopener noreferrer">服务商数据说明<Ext/></a></p>
      {!recipient && <p role="alert">回答服务商尚未确认，暂时不能发送。你仍可浏览公开问答。</p>}
      <p className="consent-choice">不同意也能浏览问答；可在「说明」里撤回AI同意。</p>
      <div className="consent-actions">
        <button type="button" className="ghost-button" onClick={onCancel}>不同意</button>
        <button type="button" className="consent-agree" disabled={!recipient} onClick={onAgree}>{publicArchive ? '同意AI处理与公开使用' : '同意AI处理并提问'}</button>
      </div>
    </section>
  </div>;
}

function About({close, meta, account, focusInput, publicArchive, contextKept, onRevokeConsent}) {
  const ref = useRef(null);
  useEffect(() => {
    const previous = document.activeElement;
    ref.current?.focus();
    if (focusInput) requestAnimationFrame(() => document.getElementById('about-input')?.scrollIntoView({block: 'start'}));
    const handler = event => {
      if (event.key === 'Escape') close();
      if (event.key !== 'Tab') return;
      const items = ref.current?.querySelectorAll('button,a');
      const first = items?.[0], last = items?.[items.length - 1];
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
    };
    document.addEventListener('keydown', handler);
    return () => { document.removeEventListener('keydown', handler); previous?.focus(); };
  }, []);
  return <div className="backdrop" onClick={close}>
    <section className="dialog" role="dialog" aria-modal="true" aria-labelledby="about-title" tabIndex={-1} ref={ref} onClick={event => event.stopPropagation()}>
      <button type="button" className="icon-button dialog-close" aria-label="关闭说明" onClick={close}><X size={20}/></button>
      <p className="eyebrow">关于问问立正</p>
      <h2 id="about-title">怎样用好它</h2>
      <p className="dialog-intro">它根据立正公开的文章、视频和《真本事》，帮你找到相关内容、理解观点，再联系自己的处境往下想。{courseEnabled(meta) && '回答也可能引用 AI Builders 教材，已购课的同学可以点课节名看完整讲解。'}回答由AI生成，立正本人没有实时参与。</p>
      <div className="about-row"><h3>两种问法</h3><p><b>想明白</b>：解释一个观点、一个判断背后的关系，以及它在什么条件下成立。打开「结合我的处境」，回答会落到你的目标和卡点上。</p><p><b>从哪读起</b>：说一个话题，AI挑出最值得先读的文章和视频，说明各讲什么、从哪篇开始。记得标题或关键词时，直接在lizheng.ai搜索更快。</p></div>
      <div className="about-row"><h3>问得具体一点</h3><p>与其问「我该怎么办」，不如打开「结合我的处境」，说清想达到什么、发生了什么、试过什么，以及你觉得卡在哪里。不用先把问题想得很完美。</p></div>
      <div className="about-row"><h3>把答案带回现实</h3><p>AI可以整理材料、提出假设，但你的具体情况未必在材料里。建议是否适用，要靠你的行动和反馈来判断。也可以直接追问：这个判断成立的条件是什么？</p></div>
      <div className="about-row"><h3>随时回到出处</h3><p>文章保留日期，视频尽量链接到具体时间点。嘉宾的观点归嘉宾，AI的整理和推断也会标出来。AI可能读错或漏掉条件，重要的判断请打开原文核对；材料里没有的内容，它会说明材料不足。</p></div>
      {publicArchive ? <div className="about-row" id="about-input"><h3>{PUBLIC_QA.zh.title}</h3>
        {publicQa(meta, contextKept).about.map(text => <p key={text}>{text}</p>)}
      </div> : meta?.ops_logging?.enabled ? <div className="about-row" id="about-input"><h3>你的提问会怎么用</h3>
        {V3_PARTS.map(([title, text]) => <p key={title}><b>{title}</b>　{text}</p>)}
      </div> : <div className="about-row" id="about-input"><h3>关于你的输入</h3><ul>
        <li>提问文本会保存30天，用于改进回答，同时记录提问时间、模型、回答状态和耗时，30天后自动删除。</li>
        <li>不保存补充背景和对话历史原文、模型内部推理；提问记录不关联邮箱、账号或IP。完整回答可能概括你提供的处境。</li>
        <li>当前对话只在这个页面里，刷新就会清除。</li>
        <li>提问和必要的上下文会发送给Builder Space的模型服务处理，处理规则由该服务管理。请只写愿意交给AI处理的内容。</li>
        <li>账号只用于登录和Founding资格核验，不交给模型。如果浏览器拦截了登录窗口，未发送的输入会在本机临时保留，恢复后清除，最长10分钟。</li>
      </ul></div>}
      {account?.enabled && <div className="about-row"><h3>次数</h3><p>每天可以问3次，北京时间0点恢复。Superlinear的Founding Member用邮箱验证后不限次。没有完成的回答不扣次数。</p>{!IN_APP && <p>Stay Superlinear前3,000位新年费会员，以及AI Builder、AI Architect的老学员，都是Founding Member。<a className="inline-link" href={stayLink('about')} target="_blank" rel="noopener noreferrer" onClick={() => track('Ask Membership Click', {surface: SURFACE, location: 'about'})}>了解会员<Ext/></a></p>}</div>}
      {IN_APP && <div className="about-row"><h3>AI处理与公开问答</h3><p>Builder Space转发输入给{answerService(meta?.model) || '待确认的回答服务商'}生成回答（{meta?.model || 'AI'}），给OpenAI匹配资料（text-embedding-3-small）。回答AI接收问题、选填处境及最近最多6轮问题与回答摘要；OpenAI接收问题、处境及上一轮问题的文本。发送前不会自动去掉个人信息；邮箱和登录信息不交给AI。</p><p>提问前会明确征求同意。撤回后，新提问和重新生成都需要再次同意。已经发出的内容和已公开的页面不会因此收回；删除记录或撤下页面请按隐私政策联系我们。</p><button type="button" className="pill-button" onClick={onRevokeConsent}>撤回AI数据发送同意</button></div>}
      <div className="dialog-foot">
        <span>材料更新于{meta?.context_date || '…'}</span>
        <a href={LINKS.context} target="_blank" rel="noreferrer">Open Context<Ext/></a>
        <a href={LINKS.site} target="_blank" rel="noreferrer">lizheng.ai<Ext/></a>
        <a href={LINKS.privacy} target="_blank" rel="noopener noreferrer">隐私政策<Ext/></a>
        <a href={LINKS.feedback} target="_blank" rel="noopener noreferrer">反馈或举报<Ext/></a>
      </div>
    </section>
  </div>;
}

// 反馈问题 (report.js): a line, or nothing, goes to the owner with what the page saw when the
// person opened this: the question, how long it had waited, the stage, the error; never the situation.
function Report({report, onClose}) {
  const copy = reportCopy('zh', '立正');
  const ref = useRef(null);
  const [text, setText] = useState('');
  const [state, setState] = useState('idle');
  const turn = report.place !== 'page';
  useEffect(() => {
    const previous = document.activeElement;
    const previousOverflow = document.documentElement.style.overflow;
    document.documentElement.style.overflow = 'hidden';
    ref.current?.focus();
    const handler = event => {
      if (event.key === 'Escape') onClose();
      if (event.key !== 'Tab') return;
      const items = ref.current?.querySelectorAll('button:not(:disabled),a,textarea');
      const first = items?.[0], last = items?.[items.length - 1];
      if (event.shiftKey && (document.activeElement === first || document.activeElement === ref.current)) { event.preventDefault(); last?.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
    };
    document.addEventListener('keydown', handler);
    return () => {
      document.removeEventListener('keydown', handler);
      document.documentElement.style.overflow = previousOverflow;
      previous?.focus?.();
    };
  }, []);
  async function send() {
    setState('sending');
    const result = await sendReport(reportPayload({surface: SURFACE, place: report.place, text, turn: report.turn}));
    track('Ask Report', {surface: SURFACE, step: result});
    setState(result);
  }
  return <div className="backdrop" onClick={onClose}>
    <section className="dialog report" role="dialog" aria-modal="true" aria-labelledby="report-title" tabIndex={-1} ref={ref} onClick={event => event.stopPropagation()}>
      <button type="button" className="icon-button dialog-close" aria-label={copy.close} onClick={onClose}><X size={20}/></button>
      <h2 id="report-title">{copy.title}</h2>
      {state === 'sent' ? <>
        <p className="report-done" role="status">{copy.sent}</p>
        <div className="report-actions"><button type="button" className="consent-agree" onClick={onClose}>{copy.close}</button></div>
      </> : <>
        <p>{turn ? copy.introTurn : copy.introPage}</p>
        <label className="report-field"><span className="sr-only">{copy.label}</span>
          <textarea rows={3} maxLength={REPORT_TEXT_MAX} value={text} placeholder={copy.placeholder} onChange={event => setText(event.target.value)}/>
        </label>
        <p className="report-attached">{turn ? copy.withTurn : copy.withPage}</p>
        {(state === 'failed' || state === 'limited') && <p className="report-error" role="alert">{copy[state]}</p>}
        <div className="report-actions">
          <button type="button" className="ghost-button" onClick={onClose}>{copy.cancel}</button>
          <button type="button" className="consent-agree" disabled={state === 'sending' || (!turn && !text.trim())} onClick={send}>{state === 'sending' ? copy.sending : copy.send}</button>
        </div>
      </>}
      <p className="report-community">{copy.community}<a className="inline-link" href={LINKS.feedback} target="_blank" rel="noopener noreferrer">{copy.communityLink}<Ext/></a></p>
    </section>
  </div>;
}

function App() {
  const [meta, setMeta] = useState(null);
  const [mode, setMode] = useState('ask');
  const [question, setQuestion] = useState('');
  const [replacement, setReplacement] = useState(null);
  const [personal, setPersonal] = useState(false);
  const [editingSituation, setEditingSituation] = useState(false);
  const [background, setBackground] = useState(EMPTY_BACKGROUND);
  const [messages, setMessages] = useState(SHARED_TURNS);
  const [busy, setBusy] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  const [error, setError] = useState('');
  const [about, setAbout] = useState(null);
  const [asking, setAsking] = useState(null);
  const consented = useRef('');
  const revokedConsent = useRef(false);
  const [selected, setSelected] = useState('');
  const [sourceTurn, setSourceTurn] = useState(null);
  const [copied, setCopied] = useState(null);
  // Each answer's share, by turn: whether its panel is open, and how far it got.
  const [shares, setShares] = useState(() => Object.fromEntries(SHARED_TURNS.map(m => [m.id, {phase: 'ready', url: SHARED.url}])));
  // 反馈问题 (Report): what the page saw of the question when the person opened it.
  const [reporting, setReporting] = useState(null);
  const openReport = (place, m) => {
    const waiting = place === 'waiting';
    const turn = m && {question: m.question, askedAt: m.askedAt || (typeof m.id === 'number' ? m.id : undefined),
      elapsed: waiting ? elapsed : m.elapsed ?? m.waited, quiet: waiting && m.lastActivity ? (Date.now() - m.lastActivity) / 1000 : undefined,
      stage: waiting ? m.progress?.stage : undefined, error: m.errorCode || m.result?.failure_code, status: m.result?.status,
      model: m.model, share: answerPage(m.result?.share) || shares[m.id]?.url};
    track('Ask Report Open', {surface: SURFACE, place});
    setReporting({place, turn});
  };
  const [exporting, setExporting] = useState('');
  const [savedImage, setSavedImage] = useState('');
  // Whose 分享 at the top is open: a turn's id, or q-<id> for a question in the list.
  const [shareTop, setShareTop] = useState('');
  const toggleShareTop = id => setShareTop(value => (value === id ? '' : id));
  // The original open beside its number, in the text or on the map.
  const [peek, setPeek] = useState(null);
  // The turn on screen, for the sources beside the conversation.
  const [readingTurn, setReadingTurn] = useState(null);
  const [account, setAccount] = useState(null);
  const [loginStep, setLoginStep] = useState('');
  const [foundingOpen, setFoundingOpen] = useState(false);
  // Questions others asked: 最近问 and 最常问, the same lists for everyone; each answer once opened,
  // and this visit's likes and shares.
  const [questionLists, setQuestionLists] = useState(null);
  const listsNow = useRef(null), pendingLists = useRef(null), listWatcher = useRef(null);
  const [listsPending, setListsPending] = useState(false);
  const firstLists = useRef(true);
  // Empty and unavailable lists leave the composer usable and link to the public archive.
  const [discoveryState, setDiscoveryState] = useState('loading');
  // Anonymous usage of this page view for the owner's dashboard (usage.js): reading time, scroll
  // depth, whether the list of questions others asked was seen, and what was used.
  // A shared document is a visit too. The separate shared_view mark requires the embedded
  // summary to enter a visible viewport. The server's share_view counts GETs independently.
  useEffect(() => startUsage(SURFACE), []);
  // Which list shows (最近问, unless only common questions exist yet or a link asked for 最常问),
  // its first four or all of it.
  const [view, setView] = useState('recent');
  const [expanded, setExpanded] = useState(false);
  const shownList = useMemo(() => (questionLists ? discoveryView(questionLists, view) : []), [questionLists, view]);
  const discovery = expanded ? shownList : shownList.slice(0, 4);
  // 别人正在问: the three newest questions people really asked (not the common ones written fresh),
  // as many as sit beside the question box.
  const recentCards = useMemo(() => (questionLists ? discoveryView(questionLists, 'recent').filter(card => card.asked_at) : []), [questionLists]);
  const liveCards = useMemo(() => recentCards.slice(0, 3), [recentCards]);
  // The newest question someone else asked, shown while an answer is written: never one of this
  // conversation's own, which reach the list a minute after they are answered.
  const peekCard = recentCards.slice(0, 4).find(card => !messages.some(m => m.question === card.question.trim()));
  const hasDiscovery = discovery.length > 0;
  // The list sits on the start page and under a conversation: seen in either place counts once.
  const inThread = messages.length > 0;
  useEffect(() => {
    if (!hasDiscovery) return;
    markUsage('d_shown');
    watchUsage(document.getElementById('questions'), 'd_seen');
  }, [hasDiscovery, inThread]);
  const [publicTotal, setPublicTotal] = useState(null);
  const [openCard, setOpenCard] = useState('');
  // In 最常问: whose similar questions are open (any number), and which of those shows its answer.
  const [openSimilar, setOpenSimilar] = useState(() => new Set());
  const [openNested, setOpenNested] = useState('');
  const [cardDetails, setCardDetails] = useState({});
  // Only one question is open at a time, so opening one below an open one folds the one above:
  // the question tapped stays where it was on screen, its answer starting under the finger, not
  // the page scrolled to its end (2026-10-13, the owner's recording).
  const keptHead = useRef(null);
  useLayoutEffect(() => {
    const kept = keptHead.current;
    keptHead.current = null;
    if (!kept?.head.isConnected) return;
    const moved = kept.head.getBoundingClientRect().top - kept.top;
    if (Math.abs(moved) > 1) window.scrollBy(0, moved);
  }, [openCard, openNested]);
  // 别人正在问 on a wide screen: the map above it lights one of these answers' sources at a time,
  // each in turn, or the one pointed at. Their answers are read once, as an opened card's are.
  const [wideStage, setWideStage] = useState(() => !!window.matchMedia?.('(min-width: 1100px)').matches);
  const [liveIndex, setLiveIndex] = useState(0);
  const livePaused = useRef(false);
  const liveRead = useRef(new Set());
  useEffect(() => {
    const query = window.matchMedia?.('(min-width: 1100px)');
    if (!query) return undefined;
    const change = () => setWideStage(query.matches);
    query.addEventListener('change', change);
    return () => query.removeEventListener('change', change);
  }, []);
  useEffect(() => {
    for (const card of wideStage ? liveCards : liveCards.slice(0, 1)) {
      if (liveRead.current.has(card.public_id)) continue;
      liveRead.current.add(card.public_id);
      void discoveryDetail(card.public_id).then(detail => {
        if (!listsNow.current || changedDiscoveryIds([card], listsNow.current).size) return;
        setCardDetails(prev => (prev[card.public_id] && prev[card.public_id] !== 'loading' ? prev : {...prev, [card.public_id]: detail || 'failed'}));
      });
    }
  }, [wideStage, liveCards]);
  useEffect(() => {
    if (!wideStage || liveCards.length < 2 || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return undefined;
    const timer = setInterval(() => {
      if (!livePaused.current && document.visibilityState === 'visible') setLiveIndex(index => (index + 1) % liveCards.length);
    }, 5200);
    return () => clearInterval(timer);
  }, [wideStage, liveCards.length]);
  const liveDetail = cardDetails[liveCards[(wideStage ? liveIndex : 0) % Math.max(1, liveCards.length)]?.public_id];
  const liveSources = liveDetail && typeof liveDetail === 'object' ? liveDetail.answer.sources : null;
  const pointLive = index => { livePaused.current = true; setLiveIndex(index); };
  // Likes: what this browser liked (kept on this device), and the votes on their way, shown at once.
  const [likes, setLikes] = useState(readLikes);
  const [voting, setVoting] = useState({});
  const votingNow = useRef(new Set());
  // 我的提问: the questions asked on this device (history.js).
  const [askedHere, setAskedHere] = useState(readHistory);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [cardShares, setCardShares] = useState({});
  // Which answers' links were copied on the way to the community post for feedback.
  const [cardFeedback, setCardFeedback] = useState({});
  const [cardSource, setCardSource] = useState('');
  // 别人在问什么 also sits under a conversation (2026-11-10, the owner), to read while one's own
  // answer is written above. Someone is reading it once its heading is in the upper half of the
  // screen. What is written above must not move the page under them: where the browser does not
  // hold the place itself (Safari), the page scrolls by as much as the list moved. And when the
  // answer comes, or fails, while they read, a word at the bottom of the screen takes them back.
  const layoutRef = useRef(null);
  const readingOthers = () => {
    const top = document.getElementById('questions')?.getBoundingClientRect().top;
    return top !== undefined && top < window.innerHeight / 2;
  };
  const [arrived, setArrived] = useState(null);
  useEffect(() => {
    const layout = layoutRef.current;
    if (!inThread || !layout || typeof ResizeObserver === 'undefined') return undefined;
    const place = () => document.getElementById('questions')?.getBoundingClientRect().top;
    let top = place();
    const note = () => { top = place(); };
    const observer = new ResizeObserver(() => {
      const now = place();
      if (top !== undefined && now !== undefined && top < window.innerHeight / 2 && Math.abs(now - top) > 1)
        window.scrollBy({top: now - top, behavior: 'instant'});
      note();
    });
    observer.observe(layout);
    window.addEventListener('scroll', note, {passive: true});
    return () => { observer.disconnect(); window.removeEventListener('scroll', note); };
  }, [inThread]);
  useEffect(() => {
    if (!arrived) return undefined;
    const check = () => { if (!readingOthers()) setArrived(null); };
    window.addEventListener('scroll', check, {passive: true});
    return () => window.removeEventListener('scroll', check);
  }, [arrived]);
  const arrivedTurn = arrived && messages.some(m => m.id === arrived.id) ? arrived : null;
  // Waiting in another tab or app: the tab's title says the answer is there, until it is looked at.
  const titleBefore = useRef(null);
  const sayInTitle = text => {
    if (document.visibilityState !== 'hidden') return;
    if (titleBefore.current === null) titleBefore.current = document.title;
    document.title = `${text} · 问问立正`;
  };
  useEffect(() => {
    const restore = () => {
      if (document.visibilityState !== 'visible' || titleBefore.current === null) return;
      document.title = titleBefore.current;
      titleBefore.current = null;
    };
    document.addEventListener('visibilitychange', restore);
    return () => document.removeEventListener('visibilitychange', restore);
  }, []);
  const toArrived = () => {
    document.getElementById(`turn-${arrived.id}`)?.scrollIntoView({behavior: scrollBehavior(), block: 'start'});
    setArrived(null);
  };
  // The count comes from Builder, which sleeps when idle: say so while it wakes.
  const [accountWaking, setAccountWaking] = useState(false);
  const input = useRef(null), abort = useRef(null), loginCleanup = useRef(null);
  const questionFrom = useRef('typed');
  // A home handoff is a single permission for exactly that question on this page. Cancel it
  // synchronously on edits and actions, even if the person later undoes the change.
  const pendingHome = useRef(null);
  const cancelHome = () => { pendingHome.current = null; };
  const cancelOnAction = event => { if (event.target.closest('a, button, select, summary')) cancelHome(); };
  const resetComposer = () => {
    cancelHome();
    questionFrom.current = 'typed';
    setReplacement(null);
    setQuestion(''); setMode('ask'); setPersonal(false); setBackground(EMPTY_BACKGROUND); setEditingSituation(false);
    setSelected(''); setSourceTurn(null); setError(''); setAsking(null); setArrived(null);
  };
  // Back and Forward (2026-10-14, the owner: after 问问立正 at the top left there was no way back).
  // A conversation and the start page are each a page of their own in the tab's history: asking from
  // the start, opening a question from 我的提问, 新问题 and 问问立正 each add one, and Back and
  // Forward move between them, a conversation coming back as it was left, scrolled where it was. The
  // address of a conversation's page still follows its latest answer (it replaces, it never adds).
  // A conversation being written when Back is pressed stops, as with 停止. Pages are kept in memory;
  // after a reload, an answer's own address loads it again from lizheng.ai.
  const pageKey = useRef(Math.random().toString(36).slice(2));
  const pages = useRef(new Map());
  const messagesNow = useRef(messages);
  messagesNow.current = messages;
  const leavePage = () => {
    cancelHome();
    const stopping = !!abort.current;
    if (stopping) {
      abort.current.abort();
      abort.current = null;
      setBusy(false);
    }
    pages.current.set(pageKey.current, {
      scrollY: window.scrollY,
      messages: messagesNow.current.map(m => (stopping && !m.result && !m.error ? {...m, error: MESSAGES.stopped, errorCode: 'stopped'} : m)),
      // Coming back to it goes on in the same conversation.
      conversation: conversationId.current, thread: threadKey.current,
    });
  };
  const enterPage = view => {
    leavePage();
    pageKey.current = Math.random().toString(36).slice(2);
    window.history.pushState({ask: {key: pageKey.current, view}}, '', view === 'start' ? '/' : location.pathname + location.search);
  };
  useEffect(() => {
    window.history.scrollRestoration = 'manual';
    window.history.replaceState({...window.history.state, ask: {key: pageKey.current, view: SHARED ? 'thread' : 'start'}}, '');
    const onPop = event => {
      cancelHome();
      const page = event.state?.ask;
      if (!page) return;   // an entry the page did not make
      leavePage();
      pageKey.current = page.key;
      const saved = pages.current.get(page.key);
      // A conversation this tab no longer holds (the page was reloaded since): its own address loads it.
      if (page.view === 'thread' && !saved?.messages.length && /^\/[sq]\//.test(location.pathname)) { location.reload(); return; }
      setMessages(page.view === 'thread' ? saved?.messages || [] : []);
      resetComposer();
      setHistoryOpen(false); setAbout(null); setReporting(null);
      conversationId.current = page.view === 'thread' ? saved?.conversation ?? null : null;
      threadKey.current = page.view === 'thread' ? saved?.thread ?? null : null;
      requestAnimationFrame(() => requestAnimationFrame(() => window.scrollTo(0, saved?.scrollY || 0)));
    };
    window.addEventListener('popstate', onPop);
    window.addEventListener('hashchange', cancelHome);
    window.addEventListener('pagehide', cancelHome);
    return () => {
      window.removeEventListener('popstate', onPop);
      window.removeEventListener('hashchange', cancelHome);
      window.removeEventListener('pagehide', cancelHome);
    };
  }, []);
  // The conversation on screen, as Builder knows it (its follow-ups go on the same page), and as
  // 我的提问 keeps it (history.js): its asker's own shared page goes on where it was.
  const conversationId = useRef(SHARED_OWN?.conversation_id ?? null);
  const threadKey = useRef(SHARED_OWN?.id ?? null);
  const metadataAbort = useRef(null);
  // The page loads from lizheng.ai at once, but the settings come from Builder, which sleeps when
  // idle and takes up to half a minute to wake: say so while it wakes, and keep asking.
  const [metaWaking, setMetaWaking] = useState(false);
  const metaTimers = useRef([]);
  // The page shows v4's notice only once the service says it keeps to v4.
  const knownNotice = ops => ops.answer_archive === true && (ops.notice === 'v3'
    || (ops.notice === 'v4' && ops.retention === 'until_deleted' && typeof ops.context_archive === 'boolean'
      && (ops.public_display === 'as_asked' || ops.public_display === 'deidentified')));
  const storageConfirmed = value => value?.query_logging?.enabled === true && typeof value?.ops_logging?.enabled === 'boolean'
    && (!value.ops_logging.enabled || knownNotice(value.ops_logging));
  const storageReady = storageConfirmed(meta) && !meta?.settings_error;
  const publicArchive = storageReady && meta.ops_logging.enabled && meta.ops_logging.notice === 'v4';
  const contextKept = publicArchive && meta.ops_logging.context_archive === true;
  // Asks for up to a minute, 20 seconds a try, then offers 重试.
  const refreshMeta = () => {
    metadataAbort.current?.abort();
    metaTimers.current.forEach(clearTimeout);
    setMeta(null);
    setMetaWaking(false);
    const started = Date.now();
    metaTimers.current = [setTimeout(() => setMetaWaking(true), 3000)];
    const attempt = () => {
      const controller = new AbortController();
      metadataAbort.current = controller;
      const deadline = setTimeout(() => controller.abort(), 20000);
      fetch('/api/meta', {signal: controller.signal, cache: 'no-store', credentials: 'same-origin'})
        .then(response => response.ok ? response.json() : Promise.reject())
        .then(value => {
          if (metadataAbort.current !== controller) return;
          metadataAbort.current = null;
          metaTimers.current.forEach(clearTimeout);
          setMetaWaking(false);
          const ready = storageConfirmed(value);
          setMeta(ready ? value : {...value, settings_error: true});
        })
        .catch(() => {
          if (metadataAbort.current !== controller) return;
          if (Date.now() - started < 60000) { metaTimers.current.push(setTimeout(attempt, 2000)); return; }
          metadataAbort.current = null;
          metaTimers.current.forEach(clearTimeout);
          setMetaWaking(false);
          setMeta({settings_error: true});
        })
        .finally(() => clearTimeout(deadline));
    };
    attempt();
  };
  const refreshAccount = () => { void readAskAccount().then(setAccount); };
  const showLoginResult = next => {
    setAccount(next);
    const step = !next?.enabled || next.unavailable ? '' : next.founding ? 'verified' : next.authenticated ? 'member' : 'incomplete';
    setLoginStep(step);
    if (step) track('Ask Verify Result', {surface: SURFACE, result: step});
  };

  useEffect(() => {
    const signedIn = finishAskLogin();
    // A draft means this tab is back from signing in on this page.
    const draft = takeAskDraft();
    if (draft) {
      setQuestion(draft.question);
      setMode(draft.intent === 'find' ? 'find' : 'ask');
      setPersonal(draft.intent === 'apply' || !!draft.context);
      if (draft.context) setBackground({goal: '', facts: draft.context, tried: ''});
    }
    // A question brought from another page (a public answer, ?q=; a guest page adds &mode=find for
    // 从哪读起): in the box, not sent.
    const params = new URLSearchParams(location.search);
    if (params.has('q')) {
      const brought = (params.get('q') || '').trim().slice(0, 300);
      if (!draft && brought) {
        setQuestion(brought); questionFrom.current = 'page';
        if (params.get('mode') === 'find') setMode('find');
      }
      history.replaceState(history.state, '', location.pathname + location.hash);
    }
    // A question from the homepage's box (#q=): sent as soon as the page can, when it came from there.
    const home = homeQuestion(location.hash, document.referrer);
    if (location.hash.startsWith('#q=')) {
      if (!draft && home) {
        setQuestion(home.question); questionFrom.current = 'home';
        setMode(home.mode);
        if (home.send && !params.has('q') && !SHARED) pendingHome.current = home;
      }
      history.replaceState(history.state, '', location.pathname + location.search);
    }
    let stopped = false;
    const slow = setTimeout(() => setAccountWaking(true), 1500);
    // A read that times out while Builder wakes gets one more try a second later.
    const load = again => void readAskAccount().then(next => {
      if (stopped) return;
      if (next?.unavailable && again) { setTimeout(() => load(false), 1000); return; }
      clearTimeout(slow);
      setAccountWaking(false);
      (signedIn || draft ? showLoginResult : setAccount)(next);
    });
    load(true);
    const onFocus = () => { if (!abort.current) refreshAccount(); };
    window.addEventListener('focus', onFocus);
    return () => { stopped = true; clearTimeout(slow); window.removeEventListener('focus', onFocus); loginCleanup.current?.(); };
  }, []);
  useEffect(() => {
    refreshMeta();
    return () => { metadataAbort.current?.abort(); metadataAbort.current = null; metaTimers.current.forEach(clearTimeout); };
  }, []);
  const applyLists = lists => {
    const previous = listsNow.current ? [...listsNow.current.recent, ...listsNow.current.frequent] : [];
    const stale = changedDiscoveryIds(previous.flatMap(card => [card, ...(card.similar || [])]), lists);
    if (firstLists.current && (lists.recent.length || lists.frequent.length)) {
      firstLists.current = false;
      // Until someone has asked, the common questions written fresh are all there is. Otherwise the
      // list opens on 最近问 at every width (2026-11-10, the owner: the newest first, not the most
      // asked), also on a wide screen, where 别人正在问 beside the question box shows its first three.
      if (!openList.current && !discoveryView(lists, 'recent').length) setView('frequent');
    }
    listsNow.current = lists;
    pendingLists.current = null;
    setListsPending(false);
    setPublicTotal(lists.total);
    setQuestionLists(lists);
    setDiscoveryState(lists.recent.length || lists.frequent.length ? 'ready' : 'none');
    if (stale.size) {
      setCardDetails(prev => Object.fromEntries(Object.entries(prev).filter(([id]) => !stale.has(id))));
      for (const id of stale) liveRead.current.delete(id);
      if (stale.has(openCard)) setOpenCard('');
      if (stale.has(openNested)) setOpenNested('');
      setOpenSimilar(prev => new Set([...prev].filter(id => !stale.has(id))));
    }
  };
  const receiveLists = useRef(null);
  receiveLists.current = (lists, {manual = false} = {}) => {
    const top = document.getElementById('questions')?.getBoundingClientRect().top;
    const reading = openCard || openNested || (top !== undefined && top < window.innerHeight);
    const shown = [...discovery, ...liveCards, ...discovery.filter(card => openSimilar.has(card.public_id)).flatMap(card => card.similar || [])];
    if (!manual && listsNow.current && reading && !changedDiscoveryIds(shown, lists).size && JSON.stringify(listsNow.current) !== JSON.stringify(lists)) {
      pendingLists.current = lists;
      setListsPending(true);
    } else applyLists(lists);
  };
  // Read on the start page and under a conversation alike (2026-11-10, the owner: while asking, and
  // above all while waiting, what others asked should still be there to read).
  useEffect(() => {
    const watcher = watchDiscoveryLists({read: discoveryLists,
      onLists: (...args) => receiveLists.current(...args),
      // A failed background refresh keeps the questions already on screen.
      onUnavailable: () => { if (!listsNow.current) setDiscoveryState('none'); },
    });
    listWatcher.current = watcher;
    return () => { watcher.stop(); listWatcher.current = null; };
  }, []);
  // Read again on entering and on leaving a conversation, as coming back to the start page did
  // before: the question just asked reaches 最近问 about a minute after its answer.
  useEffect(() => { listWatcher.current?.refresh(); }, [inThread]);
  const refreshLists = () => {
    if (pendingLists.current) applyLists(pendingLists.current);
    else listWatcher.current?.refresh();
  };
  // lizheng.ai links here to see a whole list: #recent (or the older #questions) or #frequent.
  // Once it is in and the page is long enough, scroll to it.
  const openList = useRef({'#questions': 'recent', '#recent': 'recent', '#frequent': 'frequent'}[location.hash] || '');
  useEffect(() => { if (openList.current) { setView(openList.current); setExpanded(true); } }, []);
  useLayoutEffect(() => {
    if (!openList.current || discoveryState === 'loading') return;
    openList.current = '';
    document.getElementById('questions')?.scrollIntoView({block: 'start'});
  }, [discoveryState]);
  useEffect(() => {
    if (!busy) return;
    const started = Date.now();
    setElapsed(0);
    const timer = setInterval(() => setElapsed(Math.floor((Date.now() - started) / 1000)), 1000);
    return () => clearInterval(timer);
  }, [busy]);
  useEffect(() => () => abort.current?.abort(), []);
  // The question box grows with its text, up to a third of the screen.
  useLayoutEffect(() => {
    const box = input.current;
    if (!box) return;
    box.style.height = 'auto';
    box.style.height = `${Math.min(box.scrollHeight, Math.max(160, window.innerHeight / 3))}px`;
  }, [question, messages.length > 0]);
  // The iPhone app's pull-to-refresh brings a new set of questions; it is offered only while
  // nothing on screen would be lost: no conversation, no unsent question or situation.
  const canRefresh = messages.length === 0 && !question.trim() && !Object.values(background).some(value => value.trim());
  useEffect(() => {
    if (IN_APP) window.webkit?.messageHandlers?.askApp?.postMessage({canRefresh});
  }, [canRefresh]);

  const intent = intentOf(mode, personal);
  const situation = mode === 'ask' && personal ? contextText(background) : '';
  const login = () => {
    loginCleanup.current?.();
    track('Ask Verify Start', {surface: SURFACE});
    setLoginStep('pending');
    loginCleanup.current = beginAskLogin({question, context: situation, intent}, () => { void readAskAccount().then(showLoginResult); });
  };
  const loginHere = () => {
    loginCleanup.current?.(true);
    askLoginHere({question, context: situation, intent});
  };
  const logout = () => { setLoginStep(''); void logoutAsk().then(refreshAccount); };
  const openAbout = (focusInput = false) => setAbout({focusInput});
  // The sources beside the conversation are those of the answer being read (2026-12-22): with several
  // turns they used to stay the last one's, whatever was on screen.
  useEffect(() => {
    if (messages.length < 2) { setReadingTurn(null); return undefined; }
    const line = new IntersectionObserver(entries => {
      const on = entries.find(entry => entry.isIntersecting);
      const turn = on && messages.find(m => `turn-${m.id}` === on.target.id);
      if (turn) setReadingTurn(turn.id);
    }, {rootMargin: '-30% 0px -69% 0px'});
    for (const m of messages) { const node = document.getElementById(`turn-${m.id}`); if (node) line.observe(node); }
    return () => line.disconnect();
  }, [messages.map(m => m.id).join()]);
  const withSources = messages.filter(m => m.result || m.previewSources?.length);
  const latestWithSources = busy ? messages.at(-1) : withSources.find(m => m.id === readingTurn) || withSources.at(-1);
  const railSources = latestWithSources?.result?.sources || latestWithSources?.previewSources || [];
  const provisional = !!latestWithSources && !latestWithSources.result;
  const sourcesOnly = latestWithSources?.result?.status !== 'answered';

  // A number, in the text or on the map, opens its original where it is; pressed again, it closes.
  const openPeek = (key, id, result, sources, options) => {
    const source = sources.find(item => item.id === id);
    if (!options?.at || !source) return;
    track('Ask Source Peek', {surface: SURFACE, from: options.at.getRect ? 'map' : 'text'});
    setPeek(open => (open?.key === `${key}:${id}` && open.at === options.at ? null : {key: `${key}:${id}`, source, result, at: options.at}));
  };
  const closePeek = () => setPeek(null);
  useEffect(closePeek, [messages.length, openCard, openNested, view]);
  const selectSource = (id, turnId, options) => {
    setSourceTurn(turnId);
    setSelected(id);
    const turn = messages.find(m => m.id === turnId);
    openPeek(turnId, id, turn?.result, turn?.result?.sources || [...(turn?.partial?.sources || []), ...(turn?.previewSources || [])], options);
    requestAnimationFrame(() => {
      const rail = document.getElementById(`rail-source-${id}`);
      if (!rail?.getClientRects().length) return;
      const box = rail.closest('.rail');
      box?.scrollTo({top: rail.offsetTop - box.clientHeight / 2 + rail.clientHeight / 2, behavior: scrollBehavior()});
    });
  };
  const focusInput = () => requestAnimationFrame(() => {
    input.current?.focus();
    input.current?.scrollIntoView({behavior: scrollBehavior(), block: 'nearest'});
  });
  // Reuse a public question or a follow-up in the current mode. Protect any unsent text.
  const offerReplacement = candidate => {
    setReplacement(candidate);
    requestAnimationFrame(() => document.getElementById('keep-question')?.focus());
  };
  const prefill = (value, from = 'followup', confirmed = false) => {
    cancelHome();
    if (!confirmed && question.trim() && value !== question) return offerReplacement({value, from});
    setReplacement(null);
    questionFrom.current = from;
    setQuestion(value); setError(''); focusInput();
  };
  const promptSituation = (prompt, original, confirmed = false) => {
    cancelHome();
    if (!confirmed && original && question.trim() && original !== question) return offerReplacement({value: original, prompt});
    setReplacement(null);
    setMode('ask'); setPersonal(true); setEditingSituation(true);
    if (original) {
      setQuestion(original);
      questionFrom.current = 'clarify';
    }
    setBackground(prev => {
      const line = `${prompt}：`;
      const facts = prev.facts ? `${prev.facts}\n${line}` : line;
      if (prev.facts.split('\n').some(row => row.startsWith(line)) || facts.length > FACTS_MAX) return prev;
      return {...prev, facts};
    });
    requestAnimationFrame(() => document.getElementById('context-facts')?.focus());
  };
  const toggleCard = (card, from = view, nested = false, head = null) => {
    const [shown, show] = nested ? [openNested, setOpenNested] : [openCard, setOpenCard];
    if (head) keptHead.current = {head, top: head.getBoundingClientRect().top};
    if (shown === card.public_id) { show(''); return; }
    show(card.public_id);
    markUsage('d_open');
    track('Ask Discovery Open', {surface: SURFACE, view: nested ? 'similar' : from});
    const known = cardDetails[card.public_id];
    if (known && known !== 'failed') return;
    setCardDetails(prev => ({...prev, [card.public_id]: 'loading'}));
    void discoveryDetail(card.public_id).then(detail => {
      if (!listsNow.current || changedDiscoveryIds([card], listsNow.current).size) return;
      setCardDetails(prev => ({...prev, [card.public_id]: detail || 'failed'}));
    });
  };
  const askSimilar = card => {
    markUsage('d_similar');
    track('Ask Discovery Similar', {surface: SURFACE, view});
    prefill(card.question, 'card');
  };
  const likeOf = card => voting[card.public_id] || likeState(likes, card.public_id, card.likes);
  // A like shows at once; if it does not go through, it goes back.
  const likeCard = async card => {
    const id = card.public_id;
    if (votingNow.current.has(id)) return;
    votingNow.current.add(id);
    const shown = likeOf(card), vote = !shown.voted;
    setVoting(prev => ({...prev, [id]: {voted: vote, likes: Math.max(0, shown.likes + (vote ? 1 : -1))}}));
    const result = await voteDiscovery(id, card.revision, vote);
    votingNow.current.delete(id);
    if (result) { setLikes(prev => rememberLike(prev, id, result)); track('Ask Discovery Vote', {surface: SURFACE, vote}); }
    setVoting(prev => { const next = {...prev}; delete next[id]; return next; });
  };
  const feedbackCard = card => {
    track('Ask Feedback', {surface: SURFACE, location: 'card'});
    void copyWhenReady(discoveryPage(card.public_id)).then(copied => { if (copied) setCardFeedback(prev => ({...prev, [card.public_id]: true})); });
  };
  const toggleSimilar = card => {
    const open = !openSimilar.has(card.public_id);
    setOpenSimilar(prev => { const next = new Set(prev); if (open) next.add(card.public_id); else next.delete(card.public_id); return next; });
    if (open) track('Ask Discovery Similar List', {surface: SURFACE});
  };
  // 别人正在问, beside the question box, and the questions shown while an answer is written: a
  // question there opens in the list below, among the newest.
  function openFromLive(card, from = 'live') {
    setView('recent');
    if (openCard !== card.public_id) toggleCard(card, from);
    requestAnimationFrame(() => document.getElementById(`qcard-${card.public_id}`)?.scrollIntoView({block: 'start', behavior: scrollBehavior()}));
  }
  function toQuestions(event) {
    event.preventDefault();
    document.getElementById('questions')?.scrollIntoView({block: 'start', behavior: scrollBehavior()});
  }
  function showView(target) {
    refreshLists();
    if (view === target) return;
    setView(target);
    setOpenCard(''); setOpenNested(''); setOpenSimilar(new Set());
    const top = document.getElementById('questions');
    if (top && top.getBoundingClientRect().top < 0) top.scrollIntoView({block: 'start', behavior: scrollBehavior()});
    track('Ask Discovery Sort', {surface: SURFACE, sort: target});
  }
  function showMore() {
    setExpanded(true);
    markUsage('d_more');
    track('Ask Discovery More', {surface: SURFACE, view});
  }
  // A question others asked already has its public page. Opened, it shows the same 分享这条回答 as
  // an answer here, under its map (2026-10-14, the owner: once opened, it should be shareable): the
  // page's link to copy, send or scan, and the answer as an image or a PDF.
  const setCardShare = (id, next) => setCardShares(prev => ({...prev, [id]: {...prev[id], ...next}}));
  // Its own page, as its answer (or, before that is read, its card) gives it.
  const cardLink = card => discoveryLink(card.public_id, cardDetails[card.public_id]?.share_url || card.share_url);
  const cardShare = card => ({phase: 'ready', url: cardLink(card), ...cardShares[card.public_id]});
  const sharedCard = (card, action) => { markUsage('d_share'); track('Ask Discovery Share', {surface: SURFACE, action}); };
  const copyCard = async card => {
    sharedCard(card, 'copy');
    setCardShare(card.public_id, {copied: await copyWhenReady(cardLink(card))});
  };
  const sendCard = async card => {
    sharedCard(card, 'send');
    try { await navigator.share({title: card.question, url: cardLink(card)}); } catch { /* Closed, or not allowed here. */ }
  };
  const qrCard = card => {
    const open = !cardShares[card.public_id]?.qr;
    setCardShare(card.public_id, {qr: open});
    if (open) sharedCard(card, 'qr');
  };
  const exportCard = (kind, card, answer, turns) => {
    sharedCard(card, kind);
    return deliver(kind, `q-${card.public_id}`, {question: card.question, result: {...answer, status: 'answered'},
      date: card.asked_at ? new Date(card.asked_at) : null, personal: false, other: true, link: cardLink(card),
      turns: turns.map(turn => ({question: turn.question, result: {...turn.answer, status: 'answered'}}))});
  };
  const selectCardSource = (prefix, id, answer, options) => {
    setCardSource(`${prefix}:${id}`);
    openPeek(prefix, id, answer, answer.sources, options);
  };
  const startOver = () => {
    if (messages.length) enterPage('start');
    setMessages([]); resetComposer();
    conversationId.current = null; threadKey.current = null;
    window.scrollTo({top: 0, behavior: scrollBehavior()});
  };
  const newChat = () => {
    if (busy) return;
    startOver();
    focusInput();
  };
  // 问问立正 at the top left is the way home (2026-10-14, the owner): from an answer, one's own or a
  // shared one, back to the start page (the address follows); on the start page, to its top. While an
  // answer is being written, only to the top. No keyboard pops up on a phone, unlike 新问题.
  const goHome = event => {
    event.preventDefault();
    if (conversation && !busy) startOver();
    else window.scrollTo({top: 0, behavior: scrollBehavior()});
  };
  // A conversation from 我的提问 opens as it was, each answer as it came; a follow-up goes on in the
  // same conversation, on its page (2026-10-15).
  function openAsked(item) {
    if (busy) return;
    setHistoryOpen(false);
    enterPage('thread');
    setMessages(item.turns.map((turn, index) => ({id: Number(turn.id) || Date.parse(turn.asked_at) + index, question: turn.question,
      intent: turn.intent, context: '', personal: turn.personal, model: turn.model, result: turn.result, askedAt: turn.asked_at,
      ...(turn.shared ? {shared: true, followUp: index > 0} : {})})));
    resetComposer();
    conversationId.current = item.conversation_id ?? null;
    threadKey.current = item.id;
    track('Ask History Open', {surface: SURFACE});
    window.scrollTo({top: 0});
  }
  const revokeConsent = () => {
    const saved = clearConsent();
    consented.current = '';
    revokedConsent.current = true;
    setAbout(null);
    setError(saved ? '已撤回AI数据发送同意。再次提问前会重新征得你的同意；仍可浏览已有问答。'
      : '本次已撤回AI数据发送同意，但本机没能保存撤回状态。下次打开时请再次撤回；仍可浏览已有问答。');
    focusInput();
  };

  async function submit(event, retry) {
    event?.preventDefault();
    cancelHome();
    if (abort.current || !storageReady || (!retry && (replacement || !question.trim()))) return;
    const scope = consentScope(meta);
    if (IN_APP && (!answerService(meta?.model) || (consented.current !== scope && (revokedConsent.current || !readConsent(scope))))) { setAsking({retry}); return; }
    if (loginStep !== 'pending') setLoginStep('');
    const history = messages.filter(m => m.result).slice(-6).map(m => ({question: m.question, summary: m.result.summary}));
    const ops = meta?.ops_logging?.enabled === true;
    if (ops && !conversationId.current) conversationId.current = crypto.randomUUID();
    // 我的提问 keeps the conversation under the first question asked here.
    if (!threadKey.current) threadKey.current = conversationId.current || String(retry?.id || Date.now());
    const payload = {...(retry?.request || {question: question.trim(), context: situation, intent, history,
      query_log_notice: ops ? (publicArchive ? 'v4' : 'v3') : 'v1', ...(ops ? {conversation_id: conversationId.current} : {})}),
      ...(publicArchive && courseEnabled(meta) ? {paid_course_notice: 'v1'} : {}),
      ...(IN_APP ? {ai_consent_model: meta?.model || 'AI'} : {})};
    const id = retry?.id || Date.now(), started = performance.now(), controller = new AbortController();
    const attempt = metrics.submit({started, from: questionFrom.current, retry: !!retry, followup: history.length > 0,
      shared: !!SHARED && messages[0]?.result === SHARED.answer});
    if (!retry) questionFrom.current = 'typed';
    // A hidden tab can still receive the answer. Only leaving the document ends this attempt.
    // Capture before usage.js sends its final marks, and skip temporary back/forward caching.
    const onLeave = event => { if (!event.persisted) attempt.abandon('pagehide'); };
    window.addEventListener('pagehide', onLeave, {capture: true});
    let timedOut = false, networkQuota = false;
    const deadline = setTimeout(() => { timedOut = true; controller.abort(); }, 110000);
    if (!messages.length) enterPage('thread');
    abort.current = controller;
    setMessages(prev => [...prev.filter(m => m.id !== id), {id, question: payload.question, intent: payload.intent, context: payload.context, request: payload, onVisible: attempt.visible, previewSources: retry?.previewSources || [], model: meta?.model || 'AI'}]);
    setReplacement(null);
    setQuestion(prev => (!retry || prev.trim() === payload.question ? '' : prev));
    setBusy(true); setError(''); setSelected(''); setSourceTurn(null); setEditingSituation(false); setArrived(null);
    requestAnimationFrame(() => document.getElementById(`turn-${id}`)?.scrollIntoView({behavior: scrollBehavior(), block: 'start'}));
    const update = patch => setMessages(prev => prev.map(m => (m.id === id ? {...m, ...(typeof patch === 'function' ? patch(m) : patch)} : m)));
    const seeQuota = value => {
      if (value && Number.isFinite(value.remaining)) setAccount(prev => (prev?.enabled && !prev.founding ? {...prev, remaining: value.remaining} : prev));
    };
    const failure = (code, message) => Object.assign(new Error(message), {code});
    // Why no answer came, said the same way whether the refusal came as the reply's HTTP status or,
    // when the reply was late, as an error event in the stream that waited for it (lizheng.ai's relay).
    const refusal = (body, status, otherwise) => {
      if (body?.code === 'ai_consent_changed') {
        consented.current = '';
        if (typeof body.model === 'string' && body.model.length <= 200) setMeta(prev => ({...prev, model: body.model}));
        else refreshMeta();
        return failure(body.code, 'AI模型已更新，这次没有交给AI处理，也不扣次数。重新生成前会请你再次同意。');
      }
      // `scope: network`: a shared network's daily guest limit ran out, not this person's own 3.
      if (body?.code === 'quota_exhausted' && body.scope === 'network') {
        networkQuota = true;
        return failure('quota_exhausted', MESSAGES.networkQuota);
      }
      if (body?.code === 'quota_exhausted') { seeQuota({remaining: 0}); return failure('quota_exhausted', MESSAGES.quota); }
      if (body?.code === 'ops_storage_unavailable') return failure(body.code, '未能确认问题保存，这次没有开始生成，也不扣次数。请重试。');
      if (body?.code === 'membership_unavailable') return failure(body.code, MESSAGES.membership);
      if (body?.code === 'answer_archive_failed') return failure(body.code, '这次回答未能确认归档，请重试；问题和已找到的材料仍保留。');
      return failure(body?.code, status === 429 ? MESSAGES.busy : otherwise);
    };
    try {
      const response = await fetch('/api/ask', {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(payload), signal: controller.signal, cache: 'no-store', credentials: 'same-origin'});
      if (!response.ok) {
        let body;
        try { body = await response.json(); } catch {}
        throw refusal(body, response.status, MESSAGES.unreachable);
      }
      if (!response.body || !response.headers.get('content-type')?.includes('text/event-stream')) throw failure('invalid_stream', MESSAGES.stream);
      const reader = response.body.getReader(), decoder = new TextDecoder();
      let buffer = '', received = false;
      const process = frame => {
        let name = 'message';
        const data = [];
        for (const line of frame.split(/\r?\n/)) {
          if (line.startsWith('event:')) name = line.slice(6).trim();
          if (line.startsWith('data:')) data.push(line.slice(5).trimStart());
        }
        if (!data.length) return;
        let value;
        try { value = JSON.parse(data.join('\n')); } catch { throw failure('invalid_stream', MESSAGES.stream); }
        if (controller.signal.aborted) return;
        // Relay heartbeats and quota updates carry no evidence of answer progress.
        if (['sources', 'partial', 'result'].includes(name)) value = readerAnswer(value);
        if (['progress', 'partial', 'approach', 'sources'].includes(name)) update({lastActivity: Date.now()});
        // Both a new search and the final answer may reuse a number for another source.
        if (name === 'sources' || name === 'result') setSourceTurn(turn => turn === id ? null : turn);
        if (name === 'progress') update(m => afterProgress(value, m));
        else if (name === 'partial') update(m => afterPartial(m, value));
        else if (name === 'approach') update({approach: value});
        else if (name === 'sources') update({previewSources: value.sources || [], mapCandidates: value.candidates || []});
        else if (name === 'quota') seeQuota(value);
        else if (name === 'result') {
          received = true;
          attempt.result(value.status, value.retryable);
          seeQuota(value.quota);
          // `fresh`: answered in this visit, so 我的提问 keeps the conversation again (below).
          update({result: value, partial: undefined, elapsed: Math.round((performance.now() - started) / 1000), fresh: value.status === 'answered'});
          if (readingOthers()) setArrived({id, ok: !value.retryable});
          sayInTitle(value.retryable ? DISCOVERY.unfinished : DISCOVERY.arrived);
        } else if (name === 'error') throw refusal(value, value.status, MESSAGES.failed);
      };
      try {
        while (!received) {
          const {done, value} = await reader.read();
          buffer += decoder.decode(value, {stream: !done});
          if (buffer.length > 512000) throw failure('invalid_stream', MESSAGES.stream);
          let boundary;
          while ((boundary = /\r?\n\r?\n/.exec(buffer))) {
            process(buffer.slice(0, boundary.index));
            buffer = buffer.slice(boundary.index + boundary[0].length);
            if (received) break;
          }
          if (done) { if (!received && buffer.trim()) process(buffer); break; }
        }
        if (!received) throw failure('connection_lost', MESSAGES.lost);
      } finally {
        await reader.cancel().catch(() => {});
        reader.releaseLock();
      }
    } catch (err) {
      if (timedOut) attempt.error('relay_timeout');
      else if (controller.signal.aborted) attempt.abandon(abort.current === controller ? 'stop' : 'navigation');
      else attempt.error(networkQuota ? 'network_quota' : err instanceof TypeError ? 'connection_lost' : err.code);
      // Back/Forward stopped this request. Never restore its input or error in a different page.
      if (abort.current !== controller) return;
      const message = timedOut || err.code === 'relay_timeout' ? MESSAGES.timeout
        : controller.signal.aborted ? MESSAGES.stopped
        : err instanceof TypeError ? MESSAGES.lost
        : String(err.message || MESSAGES.failed);
      setError(message);
      // Stopped by its asker, who knows; anything else is said to one reading below.
      if ((timedOut || !controller.signal.aborted) && readingOthers()) setArrived({id, ok: false});
      if (timedOut || !controller.signal.aborted) sayInTitle(DISCOVERY.unfinished);
      update({error: message, errorCode: controller.signal.aborted && !timedOut ? 'stopped' : err.code, waited: Math.round((performance.now() - started) / 1000)});
      setQuestion(prev => (prev.trim() ? prev : payload.question));
    } finally {
      window.removeEventListener('pagehide', onLeave, {capture: true});
      clearTimeout(deadline);
      if (abort.current === controller) { controller.abort(); setBusy(false); abort.current = null; refreshAccount(); }
    }
  }

  // 'card' is one screen, 'long' the whole answer, and the PDF keeps the source links clickable. On a
  // phone an image goes to the share sheet, inside WeChat it shows to be kept with a long press;
  // otherwise it is downloaded.
  async function deliver(kind, key, data) {
    markUsage('export');
    setExporting(`${key}-${kind}`);
    try {
      const {exportAnswer} = await import('./share.js');
      const {blob, name, type} = await exportAnswer(kind, data);
      if (kind !== 'pdf' && IN_WECHAT) {
        const reader = new FileReader();
        await new Promise((resolve, reject) => { reader.onload = resolve; reader.onerror = reject; reader.readAsDataURL(blob); });
        setSavedImage(reader.result);
        return;
      }
      const file = new File([blob], name, {type});
      if (kind !== 'pdf' && window.matchMedia('(pointer: coarse)').matches && navigator.canShare?.({files: [file]})) {
        try { await navigator.share({files: [file], title: '问问立正'}); return; }
        catch (err) { if (err?.name === 'AbortError') return; }
      }
      const url = URL.createObjectURL(blob);
      const link = Object.assign(document.createElement('a'), {href: url, download: name});
      document.body.append(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 60000);
    } catch { setError(MESSAGES.export); }
    finally { setExporting(''); }
  }
  const exportingOf = key => (exporting.startsWith(`${key}-`) ? exporting.slice(key.length + 1) : exporting ? 'other' : '');
  // Under the latest answer it is the conversation that is saved, as its link opens it: from its first
  // question on, since a follow-up alone does not say what it is about. An earlier follow-up saved by
  // itself says which question it followed. The day is the day it was asked.
  const exportTurn = (kind, m) => {
    const whole = m.id === lastAnswered?.id;
    const first = answeredTurns[0], from = whole ? first : m;
    const own = turn => !!(turn.context || turn.personal);
    const asked = from.askedAt || (typeof from.id === 'number' && from.id > 1e12 ? from.id : '');
    return deliver(kind, m.id, {question: from.question, result: from.result, date: asked ? new Date(asked) : null, personal: own(from),
      other: !!from.shared, link: shares[m.id]?.phase === 'ready' ? shares[m.id].url : '', after: from === first ? '' : first.question,
      turns: whole ? answeredTurns.slice(1).map(turn => ({question: turn.question, result: turn.result, personal: own(turn)})) : []});
  };

  // 分享这条回答. Sharing may give back one of today's questions, once a day, after one was used.
  const bonusOffer = !IN_APP && !IN_WECHAT && !!account?.enabled && !account.unavailable && !account.founding
    && account.share_bonus === true && (account.remaining ?? 3) < 3;
  const setShare = (id, patch) => setShares(prev => ({...prev, [id]: {...prev[id], ...patch}}));
  const openShare = m => {
    requestAnimationFrame(() => document.getElementById(`share-${m.id}`)?.scrollIntoView({behavior: scrollBehavior(), block: 'center'}));
  };
  const tookBonus = value => {
    if (value.bonus === 'granted' || value.bonus === 'claimed')
      setAccount(prev => (prev ? {...prev, share_bonus: false, ...(Number.isFinite(value.remaining) ? {remaining: value.remaining} : {})} : prev));
  };
  // Every answered question has its page from the moment it was archived, and Builder sends its
  // address with the answer (2026-10-14). From an older Builder, and for reopened answers kept from
  // before, the page asks for it (`auto`, not counted as a share). An answer about the asker's own
  // situation gets a page only when its asker makes one.
  const autoShared = useRef(new Set());
  useEffect(() => {
    for (const m of messages) {
      if (m.result?.status !== 'answered' || !m.result.share || autoShared.current.has(m.id)) continue;
      const page = answerPage(m.result.share);
      if (page) {
        autoShared.current.add(m.id);
        setShare(m.id, {phase: 'ready', url: page});
        continue;
      }
      if (m.context || m.personal || m.intent === 'apply') continue;
      autoShared.current.add(m.id);
      setShare(m.id, {phase: 'working', error: ''});
      createShareLink(m.result.share, {surface: SURFACE, bonus: false, auto: true})
        .then(value => setShare(m.id, {phase: 'ready', url: value.url}), () => setShare(m.id, {phase: 'confirm'}));
    }
  }, [messages]);
  // 我的提问 keeps the conversation on screen as one entry (history.js), each time one of its answers
  // arrives in this visit and again once its page is known: its answered questions, the conversation
  // they go on in, and its page. A conversation only opened is left where it is in the list. Asked on
  // someone else's page, it is the asker's own new conversation (the owner, 2026-10-15): kept from
  // its asker's first question, as its own page shows it, without the page it was asked on.
  const keptAs = useRef('');
  useEffect(() => {
    const own = messages.filter(m => m.result?.status === 'answered' && !m.shared);
    if (!threadKey.current || !own.some(m => m.fresh)) return;
    const last = own.at(-1);
    const url = (shares[last.id]?.phase === 'ready' && shares[last.id].url) || answerPage(last.result.share);
    const signature = [threadKey.current, url, ...own.map(m => m.id)].join(' ');
    if (keptAs.current === signature) return;
    keptAs.current = signature;
    setAskedHere(keepConversation({id: threadKey.current, conversation_id: conversationId.current, url,
      turns: own.map(m => ({id: String(m.id), asked_at: m.askedAt || new Date(m.id).toISOString(), question: m.question, intent: m.intent,
        personal: !!(m.context || m.personal), model: m.model || '', result: m.result}))}));
  }, [messages, shares]);
  // The address bar shows the conversation's page once one of its answers has it (one conversation,
  // one page, since 2026-10-15; while a follow-up is written it stays), and the start otherwise:
  // refreshing keeps the answers, and the address is the link to share.
  useEffect(() => {
    if (!SHARE_PATHS) return;
    const last = messages.filter(m => shares[m.id]?.phase === 'ready').at(-1);
    const page = last ? shares[last.id].url : '';
    const path = page ? new URL(page).pathname : '/';
    if (location.pathname !== path) window.history.replaceState(window.history.state, '', path === '/' ? `/${location.search}` : path);
  }, [messages, shares]);
  // Copying, sending or showing the QR code is the share: the first one counts it, and may give
  // back one of today's questions.
  function markShared(m, action) {
    track('Ask Share', {surface: SURFACE, action});
    // Only the asker's page holds the proof that counts a share; a shared page's reader just shares.
    if (shares[m.id]?.counted || !m.result.share) return;
    setShare(m.id, {counted: true});
    createShareLink(m.result.share, {surface: SURFACE, bonus: bonusOffer, auto: false}).then(value => {
      tookBonus(value);
      if (value.bonus === 'granted') setShare(m.id, {bonus: 'granted'});
    }, () => setShare(m.id, {counted: false}));
  }
  // The page made on request (with the situation, or when it could not be made at once): made,
  // copied and counted together.
  async function createShare(m) {
    setShare(m.id, {phase: 'working', error: ''});
    const link = createShareLink(m.result.share, {surface: SURFACE, bonus: bonusOffer, auto: false});
    const copiedLink = copyWhenReady(link.then(value => value.url));
    try {
      const value = await link;
      tookBonus(value);
      setShare(m.id, {phase: 'ready', url: value.url, bonus: value.bonus, counted: true, copied: await copiedLink});
      track('Ask Share', {surface: SURFACE, action: value.bonus === 'granted' ? 'bonus' : 'link'});
    } catch {
      setShare(m.id, {phase: 'confirm', error: SHARE.failed});
    }
  }
  async function copyShare(m) {
    const done = copyWhenReady(shares[m.id].url);
    markShared(m, 'copy');
    setShare(m.id, {copied: await done});
  }
  async function sendShare(m) {
    markShared(m, 'send');
    try { await navigator.share({title: m.question, url: shares[m.id].url}); } catch { /* Closed, or not allowed here. */ }
  }
  function toggleQr(m) {
    const open = !shares[m.id]?.qr;
    setShare(m.id, {qr: open});
    if (open) markShared(m, 'qr');
  }
  // The answer above that the count line offers to share once the day's questions are used.
  const shareable = bonusOffer ? messages.filter(m => m.result?.share).at(-1) : undefined;

  async function copy(result) {
    const text = [
      result.summary,
      ...(result.sections || []).map(section => `${section.heading}\n${section.body}`),
      ...(result.sources || []).map(sourceCopyText),
      result.sources?.some(isPaidLesson) ? '由问问立正AI整理，不是立正本人实时回复。' : '由问问立正AI根据公开材料整理，不是立正本人实时回复。',
    ].join('\n\n');
    try {
      await navigator.clipboard.writeText(text);
      setCopied(result);
      setTimeout(() => setCopied(null), 1800);
    } catch { setError(MESSAGES.copy); }
  }

  const conversation = messages.length > 0;
  const answeredTurns = messages.filter(m => m.result?.status === 'answered');
  const lastAnswered = answeredTurns.at(-1), answeredCount = answeredTurns.length;
  const current = MODES.find(m => m.id === mode);
  // In a conversation the situation folds into one line after it has been sent once.
  const showFields = mode === 'ask' && personal && (!conversation || editingSituation);
  const filled = BACKGROUND.filter(field => background[field.key].trim()).map(field => background[field.key].trim());
  const placeholder = mode === 'ask' && personal ? current.personalPlaceholder : current.placeholder;
  const outOfQuota = account?.enabled && !account.unavailable && !account.founding && account.remaining === 0;
  useEffect(() => { if (!busy && outOfQuota) metrics.emptyQuota(); }, [busy, outOfQuota]);
  // The homepage's question goes as soon as 提问 could be pressed; once, and not after it was changed.
  useEffect(() => {
    const home = pendingHome.current;
    if (!home || busy || !storageReady || outOfQuota) return;
    if (conversation || questionFrom.current !== 'home' || question !== home.question || mode !== home.mode
      || personal || filled.length || input.current?.value !== home.question) return cancelHome();
    submit();
  });
  const composer = <div className="composer-area" id="ask-lizheng">
    <form className={`composer ${busy ? 'is-busy' : ''}`} onSubmit={submit} aria-busy={busy}>
      <div className="modes" role="group" aria-label="这次想怎样问">
        {MODES.map(m => <button key={m.id} type="button" aria-pressed={mode === m.id} onClick={() => { setReplacement(null); setMode(m.id); }}>{m.label}</button>)}
      </div>
      {replacement && <div className="draft-choice" role="group" aria-label="是否替换未发送的问题">
        <p>输入框里还有没发出的问题。要换成「{replacement.value}」吗？</p>
        <button type="button" id="keep-question" onClick={() => { setReplacement(null); focusInput(); }}>保留原问题</button>
        <button type="button" onClick={() => replacement.prompt
          ? promptSituation(replacement.prompt, replacement.value, true)
          : prefill(replacement.value, replacement.from, true)}>换成这句</button>
      </div>}
      <label className="sr-only" htmlFor="question">你的问题</label>
      <textarea id="question" ref={input} maxLength={2000} value={question} rows={conversation ? 1 : 2}
        onChange={event => {
          const value = event.target.value;
          if (value.trim()) metrics.edit();
          setReplacement(null); setQuestion(value);
          if (!value.trim() || questionFrom.current === 'home') questionFrom.current = 'typed';
        }} placeholder={conversation ? (mode === 'find' ? '还想读哪方面的？' : '接着问，或者换一个问题') : placeholder}
        onKeyDown={event => {
          if ((event.metaKey || event.ctrlKey) && event.key === 'Enter' && !event.nativeEvent.isComposing) { event.preventDefault(); submit(); }
        }}/>
      {mode === 'ask' && personal && !showFields && <p className="situation-line">
        <span>结合你的处境：{filled.length ? filled.join('；') : '还没有填写'}</span>
        <button type="button" className="text-button" onClick={() => setEditingSituation(true)}>{filled.length ? '修改' : '填写'}</button>
      </p>}
      {showFields && <div className="background">
        <p>说清处境，比把问题包装好更有用。三项都可以空着，只写你愿意分享的部分。</p>
        {publicArchive && <p className="situation-note">{publicQa(meta, contextKept).situation}</p>}
        {BACKGROUND.map(field => <label key={field.key}>
          {field.label}
          {field.multiline
            ? <textarea id={`context-${field.key}`} maxLength={field.max} rows={2} value={background[field.key]} placeholder={field.placeholder} onChange={event => setBackground({...background, [field.key]: event.target.value})}/>
            : <input id={`context-${field.key}`} maxLength={field.max} value={background[field.key]} placeholder={field.placeholder} onChange={event => setBackground({...background, [field.key]: event.target.value})}/>}
        </label>)}
      </div>}
      <div className="composer-foot">
        <div className="foot-tools">
          {mode === 'ask' && <button type="button" className="personal-toggle" aria-pressed={personal} onClick={() => { setReplacement(null); setPersonal(!personal); setEditingSituation(!personal); }}>
            <span className="switch" aria-hidden="true"/>结合我的处境
          </button>}
          {conversation && <label className="mode-select">
            <span className="sr-only">这次想怎样问</span>
            <select value={mode} onChange={event => { setReplacement(null); setMode(event.target.value); }}>
              {MODES.map(m => <option key={m.id} value={m.id}>{m.label}</option>)}
            </select>
            <Chev/>
          </label>}
        </div>
        <div className="send-group">
          {!busy && <kbd className="shortcut">{isMac ? '⌘ Enter' : 'Ctrl Enter'} 发送</kbd>}
          {busy
            ? <button type="button" className="send stop" onClick={() => abort.current?.abort()} aria-label="停止回答">停止</button>
            : <button type="submit" className="send" disabled={!!replacement || !storageReady || !question.trim() || outOfQuota} aria-label="发送问题">提问</button>}
        </div>
      </div>
    </form>
    <div className="composer-meta">
      <p className="notice">{storageReady ? (meta.ops_logging.enabled ? (publicArchive ? PUBLIC_QA.zh.notice : OPS_NOTICE) : NOTICE) : (meta?.settings_error ? '保存设置尚未确认。' : metaWaking ? '问答服务正在唤醒，通常十几秒，可以先写问题。' : '正在确认保存设置…')}<button type="button" className="text-button" onClick={() => openAbout(true)}>说明</button></p>
      <AccountLine account={account} waking={accountWaking} busy={busy} step={loginStep} foundingOpen={foundingOpen} onToggleFounding={() => { if (!foundingOpen) track('Ask Founding Info', {surface: SURFACE}); setFoundingOpen(open => !open); }} onLogin={login} onLoginHere={loginHere} onLogout={logout} onRetry={refreshAccount}/>
    </div>
    {outOfQuota && shareable && <p className="share-nudge"><button type="button" className="text-button" onClick={() => openShare(shareable)}>{SHARE.quota}</button></p>}
    {!IN_APP && foundingOpen && account?.enabled && !account.unavailable && !account.founding && <FoundingInfo account={account} busy={busy} step={loginStep} onLogin={login}/>}
    {error && messages.at(-1)?.error !== error && <p className="form-error" role="alert">{error}</p>}
    {meta?.settings_error && <p className="form-error">保存设置还未确认，暂时不能发送。<button type="button" className="text-button" onClick={refreshMeta}>重试</button></p>}
    {meta?.mode === 'search-only' && <p className="form-note">现在只能检索原文，模型连上后才能生成回答。</p>}
  </div>;

  // One question others asked; in 最常问, the topic's other questions open under it, each with its
  // own like and answer.
  const questionCard = (card, nested = false) => <QuestionCard key={card.public_id} card={card} nested={nested}
    open={(nested ? openNested : openCard) === card.public_id} detail={cardDetails[card.public_id]} like={likeOf(card)} share={cardShare(card)}
    exporting={exportingOf(`q-${card.public_id}`)} shareTop={shareTop === `q-${card.public_id}`} onShareTop={() => toggleShareTop(`q-${card.public_id}`)}
    feedback={cardFeedback[card.public_id]} selected={cardSource} onToggle={event => toggleCard(card, view, nested, event.currentTarget)}
    onSimilar={() => askSimilar(card)} onLike={() => void likeCard(card)} onQr={() => qrCard(card)}
    onExport={(kind, answer, turns) => void exportCard(kind, card, answer, turns)}
    onCopy={() => void copyCard(card)} onSend={() => void sendCard(card)} onSelect={selectCardSource} onFeedback={() => feedbackCard(card)}>
    {!nested && card.role === 'common' && card.similar?.length > 0 && <div className="qcard-similar">
      <button type="button" className="qcard-similar-toggle" aria-expanded={openSimilar.has(card.public_id)} onClick={() => toggleSimilar(card)}>
        {DISCOVERY.similar(card.similar.length)}<Chev/>
      </button>
      {openSimilar.has(card.public_id) && <div className="qcard-similar-list">{card.similar.map(item => questionCard(item, true))}</div>}
    </div>}
  </QuestionCard>;

  // 别人在问什么: on the start page, and under a conversation (2026-11-10).
  const noList = discoveryState === 'none';
  const othersSection = <section className="starters discovery" id="questions" aria-labelledby="discovery-title">
    <div className="starters-head"><h2 id="discovery-title">{DISCOVERY.title}</h2><p>{noList ? '暂时没有可显示的问答。' : DISCOVERY.note}</p>
      {!noList && <div className="discovery-views" role="group" aria-label="怎样看这些问题">
        {DISCOVERY_VIEWS.map(([id, label]) => <button type="button" key={id} aria-pressed={view === id} onClick={() => showView(id)}>{label}</button>)}
      </div>}
      <button type="button" className="discovery-refresh" data-pending={listsPending || undefined} onClick={refreshLists}>
        <span aria-live="polite">{listsPending ? '有更新，点击查看' : '刷新列表'}</span>
      </button></div>
    {!noList && <div className="discovery-list" aria-busy={!questionLists}>
      {/* Reserve space for the public questions while they load. */}
      {!questionLists ? [0, 1, 2, 3].map(i => <div key={i} className="qcard-placeholder" aria-hidden="true"><i/><b/></div>)
        : discovery.map(card => questionCard(card))}
    </div>}
    {/* The rest of the list here; past it, every question on lizheng.ai's public pages. */}
    {(noList || questionLists) && (shownList.length > discovery.length
      ? <button type="button" className="pill-button discovery-more" onClick={showMore}>看更多问题<Chev/></button>
      : <a className="pill-button discovery-more" href="https://www.lizheng.ai/ask" target="_blank" rel="noopener"
        onClick={() => track('Ask Discovery All', {surface: SURFACE})}>看全部问题<Ext/></a>)}
  </section>;

  return <div className={`app ${conversation ? 'in-conversation' : ''}`}
    onPointerDownCapture={cancelOnAction} onClickCapture={cancelOnAction} onInputCapture={cancelHome} onCompositionStartCapture={cancelHome}>
    <a className="skip-link" href="#main-content">跳到提问与回答</a>
    <header className="header">
      <div className="header-inner">
        <a className="brand" href="/" onClick={goHome} aria-label="问问立正首页">
          <Mark/><span>问问立正</span>
        </a>
        <nav className="header-nav" aria-label="页面">
          {conversation && <button type="button" className="header-link new-chat" onClick={newChat} disabled={busy}>新问题</button>}
          {askedHere.length > 0 && <button type="button" className="header-link" aria-haspopup="dialog" onClick={() => setHistoryOpen(true)}>{HISTORY.title}</button>}
          <button type="button" className="header-link" onClick={() => openAbout(false)} aria-label="怎样用好它"><span className="long">怎样用好它</span><span className="short">说明</span></button>
          <a className="header-link site-link" href={LINKS.site} target="_blank" rel="noreferrer">lizheng.ai<Ext/></a>
        </nav>
      </div>
    </header>

    <main id="main-content" tabIndex={-1}>
      {!conversation ? <div className="home">
        <div className="stage"><div className={`stage-inner ${!noList ? 'with-live' : ''}`}>
        <section className="hero">
          <h1>{START.title[0]}<br/>{START.title[1]}</h1>
          <p className="intro"><Phrases text={introSource(meta?.counts)}/></p>
          <p className="identity"><Phrases text={START.identity}/></p>
          {!wideStage && <AmbientMap band sources={liveSources}/>}
          {/* Its lines are there while the questions load, so the question box does not move under a finger. */}
          {!noList && <div className="hero-live">
            <a href="#questions" onClick={toQuestions}>
              {DISCOVERY.title}{publicTotal ? ` · ${publicTotal} 条` : ''}<span aria-hidden="true">↓</span>
            </a>
            {!wideStage && !questionLists && [0, 1].map(i => <i key={i} aria-hidden="true"/>)}
            {!wideStage && questionLists && glanceCards(recentCards).map(card => <button type="button" key={card.public_id} onClick={() => openFromLive(card, 'first')}>
              <time dateTime={card.asked_at}>{askedAgo(card.asked_at)}</time><span>{card.question}</span>
            </button>)}
          </div>}
        </section>
        {composer}
        {APP_BADGES.length > 0 && <AppBadges/>}
        {!noList && <aside className="live" aria-labelledby="live-title" aria-busy={!questionLists}>
          <h2 id="live-title">{DISCOVERY.live}</h2>
          {publicTotal && <p className="live-count">{DISCOVERY.total(publicTotal)}</p>}
          {wideStage && <AmbientMap sources={liveSources}/>}
          {wideStage && <p className="live-map-note">{DISCOVERY.liveMap}</p>}
          <ol>{!questionLists ? [0, 1, 2].map(i => <li key={i} className="live-placeholder" aria-hidden="true"><i/><b/></li>)
            : liveCards.map((card, index) => <li key={card.public_id} className={wideStage && index === liveIndex ? 'on' : undefined}>
              <button type="button" onClick={() => openFromLive(card)} onMouseEnter={() => pointLive(index)} onFocus={() => pointLive(index)}
                onMouseLeave={() => { livePaused.current = false; }} onBlur={() => { livePaused.current = false; }}>
              <time dateTime={card.asked_at} className={Date.now() - Date.parse(card.asked_at) < 3600000 ? 'fresh' : ''}>{askedAgo(card.asked_at)}</time>
              <span>{card.question}</span>
            </button></li>)}</ol>
          {questionLists && <a className="live-more" href="#questions" onClick={toQuestions}>{DISCOVERY.liveMore}<span aria-hidden="true">↓</span></a>}
        </aside>}
        </div></div>
        <div className="home-body">
        {othersSection}
        <section className="materials" aria-labelledby="materials-title">
          <h2 id="materials-title">{MATERIALS.title}</h2>
          <div>
            {figuresOf(meta?.counts).length > 0 && <dl className="materials-figures">
              {figuresOf(meta?.counts).map(figure => <div key={figure.key}>
                <dt><b>{figure.value}</b>{figure.unit}</dt>
                <dd>{figure.note}</dd>
              </div>)}
            </dl>}
            <p className="materials-list"><Phrases text={MATERIALS.own}/></p>
            <p className="materials-list"><Phrases text={MATERIALS.guests}/></p>
            {inventoryText(meta?.counts) && <p><Phrases text={inventoryText(meta?.counts)}/>{' '}<a className="inline-link" href={`${LINKS.context}/blob/main/index/solo-videos.md`} target="_blank" rel="noreferrer">主讲文字稿<Ext/></a>{' '}<a className="inline-link" href={`${LINKS.context}/blob/main/index/dialogues.md`} target="_blank" rel="noreferrer">对谈原稿<Ext/></a></p>}
            <p><Phrases text={refinedText(meta?.counts)}/></p>
            <p><Phrases text={MATERIALS.how}/>{courseEnabled(meta) && '引用 AI Builders 教材时，已购课的同学可以点课节名，直接读这一节。'}</p>
            <p><a className="inline-link" href={LINKS.context} target="_blank" rel="noreferrer">{MATERIALS.open}<Ext/></a></p>
          </div>
        </section>
        <footer className="footer">
          <p>{courseEnabled(meta) ? 'AI 根据公开资料回答，也可能引用 AI Builders 付费教材。完整课节需有课程权限。' : '回答由AI根据公开材料整理，不是立正本人回复。'}{courseEnabled(meta) ? '公开资料更新于' : '材料更新于'}{meta?.context_date || '…'}。</p>
          <p><button type="button" className="footer-report" onClick={() => openReport('page')}>{REPORT_COPY.zh.button}</button><a href={LINKS.context} target="_blank" rel="noreferrer">在 GitHub 查看公开资料<Ext/></a><a href={LINKS.site} target="_blank" rel="noreferrer">lizheng.ai<Ext/></a></p>
        </footer>
        </div>
      </div> : <><div className="layout" ref={layoutRef}>
        <div className="thread-column">
          <h1 className="sr-only">问问立正，当前对话</h1>
          <section className="thread" aria-label="当前对话">
            {messages.map((m, index) => {
              const last = index === messages.length - 1;
              // The conversation's page is shared under its latest answer, and from the top of its first
              // and latest ones; an answer in between only saves.
              const sharing = m.id === lastAnswered?.id;
              const shareBar = turn => <ShareBar state={shares[turn.id]}
                label={turn.id !== lastAnswered?.id ? SHARE.save : answeredCount > 1 ? SHARE.conversation : SHARE.label}
                link={turn.id === lastAnswered?.id && !!(turn.result.share || shares[turn.id]?.url)} bonus={turn.id === lastAnswered?.id && bonusOffer && !!turn.result.share}
                exporting={exportingOf(turn.id)} onCreate={() => createShare(turn)} onCopy={() => copyShare(turn)} onSend={() => sendShare(turn)}
                onQr={() => toggleQr(turn)} onExport={kind => exportTurn(kind, turn)}/>;
              const working = busy && last;
              const sources = m.result?.sources || [];
              const select = (id, options) => selectSource(id, m.id, options);
              return <article key={m.id} id={`turn-${m.id}`} className="turn">
                <header className="question">
                  <span className="sr-only">你的问题</span>
                  <h2><Phrases text={m.question}/></h2>
                  {m.askedAt && (m.shared
                    ? <p className="question-when"><time dateTime={m.askedAt}>{askedOn(m.askedAt).replace(/ .*$/, '')}</time>{m.followUp ? '追问' : '提问'}</p>
                    : <p className="question-when"><time dateTime={m.askedAt}>{askedOn(m.askedAt)}</time>问的，保存在这台设备上</p>)}
                  {m.context && <details className="question-context"><summary>你的处境<Chev/></summary><p>{m.context}</p></details>}
                </header>
                {!m.result && (working || m.previewSources?.length > 0) && (working
                  ? <Working message={m} elapsed={elapsed} other={peekCard} onStop={() => abort.current?.abort()} onSelect={select} onReport={() => openReport('waiting', m)}
                      onOther={card => openFromLive(card, 'waiting')}/>
                  : <section className="working idle"><Candidates sources={m.previewSources} turnId={m.id} onSelect={select}/></section>)}
                {m.result && <div className="answer">
                  <AnswerTop open={shareTop === m.id} onToggle={() => toggleShareTop(m.id)}
                    bar={m.result.status === 'answered' && (sharing || m.id === answeredTurns[0]?.id) && shareBar(lastAnswered)}>
                    {m.result.status === 'sources-only' ? <span>找到的材料</span>
                      : <><span>{sources.some(isPaidLesson) ? 'AI整理' : 'AI根据公开材料整理'}</span><small>{m.model}{m.elapsed ? ` · ${m.elapsed}秒` : ''}</small></>}
                  </AnswerTop>
                  <Summary onVisible={m.result.status === 'answered' && m.result.summary
                    ? (m.result === SHARED?.answer ? metrics.sharedVisible : m.onVisible) : undefined}>
                    <Markdown text={m.result.summary} sources={sources} onSelect={select}/>
                  </Summary>
                  <AnswerMapPanel message={m} selected={sourceTurn === m.id ? selected : null} onSelect={select} onEvent={trackMap}/>
                  <SourceTitles sources={sources}/>
                  {(m.result.sections || []).map((section, i) => <SectionBlock key={i} section={section} sources={sources} onSelect={select} personal={m.shared && m.personal ? 'asker' : !!(m.context || m.personal)}/>)}
                  {m.result.clarifying_questions?.length > 0 && <div className="clarify">
                    <p>再补充一点，回答会更贴合你</p>
                    {m.result.clarifying_questions.map(item => <button type="button" key={item} onClick={() => promptSituation(item, m.question)}>{item}</button>)}
                  </div>}
                  {m.result.limitations && <Limits text={m.result.limitations} sources={sources} onSelect={select}/>}
                  {sources.length > 0 && <details className="inline-sources">
                    <summary>{sources.length}份原文的片段和说明<Chev/></summary>
                    <div>{sources.map(source => <SourceCard key={source.id} source={source} result={m.result} prefix={`turn-${m.id}`} selected={sourceTurn === m.id && selected === source.id} onOpen={id => { setSelected(id); setSourceTurn(m.id); }}/>)}</div>
                  </details>}
                  {m.result.status === 'answered' && <div id={`share-${m.id}`}>{shareBar(m)}</div>}
                  <div className="answer-actions">
                    <button type="button" className="ghost-button" onClick={() => copy(m.result)}>{copied === m.result ? '已复制' : m.result.status === 'sources-only' ? '复制这些出处' : '复制回答和出处'}</button>
                    {!m.result.retryable && <button type="button" className="ghost-button" onClick={() => openReport('answer', m)}>{REPORT_COPY.zh.button}</button>}
                  </div>
                  {last && m.result.followups?.length > 0 && <div className="followups">
                    <p>可以接着问<span>点一下放进输入框，改好再发</span></p>
                    {m.result.followups.map(item => <button type="button" key={item} onClick={() => prefill(item)}>{item}</button>)}
                  </div>}
                  {last && !m.shared && answeredCount === 1 && m.result.status === 'answered' && <div className="situation-prompts">
                    <p>如果方便，可以再补充一点</p>
                    {SITUATION_PROMPTS.map(item => <button type="button" key={item} onClick={() => promptSituation(item)}>{item}</button>)}
                  </div>}
                </div>}
                {m.error && (m.errorCode === 'quota_exhausted'
                  ? <div className="turn-alert quota" role="alert">
                      <p>{m.error}</p>
                      {account?.founding
                        ? loginStep === 'verified' && <b className="account-verified">验证成功，可以重新提问了。</b>
                        : <span className="quota-actions">
                            {account?.login_ready && !account.authenticated && <button type="button" className="pill-button" disabled={loginStep === 'pending'} onClick={login}>{loginStep === 'pending' ? '正在等待验证…' : '验证Founding身份'}</button>}
                            {!IN_APP && <a className="inline-link" href={stayLink('quota_card')} target="_blank" rel="noopener noreferrer" onClick={() => track('Ask Membership Click', {surface: SURFACE, location: 'quota_card'})}>如何成为Founding Member<Ext/></a>}
                          </span>}
                    </div>
                  : <p className={`turn-alert ${m.errorCode === 'stopped' ? 'muted' : ''}`} role="alert">{m.error}</p>)}
                {(m.error || m.result?.retryable) && m.errorCode !== 'quota_exhausted' && <div className="turn-actions">
                  {!busy && last && <button type="button" className="ghost-button retry" disabled={!storageReady} onClick={() => submit(undefined, m)}>重新生成回答</button>}
                  <button type="button" className="ghost-button" onClick={() => openReport('failed', m)}>{REPORT_COPY.zh.button}</button>
                </div>}
                {!busy && last && m.errorCode === 'quota_exhausted' && (account?.founding || account?.remaining > 0) && <button type="button" className="ghost-button retry" disabled={!storageReady} onClick={() => submit(undefined, m)}>重新生成回答</button>}
              </article>;
            })}
          </section>
          <div className="dock">{composer}</div>
        </div>
        {/* Keyed by its turn: another turn's sources start from the top. */}
        {railSources.length > 0 && <aside className="rail" aria-label="出处" key={latestWithSources.id}>
          <div className="rail-head">
            <h2>{provisional ? '已找到的材料' : sourcesOnly ? '找到的原文' : '出处'}</h2>
            {messages.length > 1 && <p className="rail-turn">{latestWithSources.question}</p>}
            <p>{provisional ? (busy && latestWithSources === messages.at(-1) ? '候选材料，回答还在整理。' : '检索到的材料，可以先读原文。') : sourcesOnly ? `共${railSources.length}份，点开阅读。` : `回答用到的${railSources.length}份原文，点开核对。`}</p>
          </div>
          {railSources.map(source => <SourceCard key={`${latestWithSources.id}-${source.id}-${source.url}`} source={source} result={latestWithSources.result}
            prefix="rail" selected={sourceTurn === latestWithSources.id && selected === source.id} onOpen={id => { setSelected(id); setSourceTurn(latestWithSources.id); }}/>)}
          <a className="rail-foot" href={LINKS.community} target="_blank" rel="noreferrer" onClick={() => track('Ask Community Click', {surface: SURFACE, location: 'rail'})}>去社区接着聊<Ext/></a>
        </aside>}
      </div>
      {!noList && <div className="home-body thread-others">{othersSection}</div>}
      </>}
    </main>
    <div className="arrived-place" aria-live="polite">{arrivedTurn && <button type="button" className={`arrived ${arrivedTurn.ok ? '' : 'unfinished'}`} onClick={toArrived}>
      {arrivedTurn.ok ? DISCOVERY.arrived : DISCOVERY.unfinished}<span aria-hidden="true">↑</span>
    </button>}</div>
    {peek && <SourcePopover key={peek.key} source={peek.source} result={peek.result} at={peek.at} onClose={closePeek}/>}
    {savedImage && <SavedImage image={savedImage} onClose={() => setSavedImage('')}/>}
    {historyOpen && <MyQuestions items={askedHere} busy={busy} close={() => setHistoryOpen(false)} onOpen={openAsked}
      onForget={id => setAskedHere(forgetAsked(id))} onForgetAll={() => { setAskedHere(forgetAll()); setHistoryOpen(false); }}/>}
    {about && <About close={() => setAbout(null)} meta={meta} account={account} focusInput={about.focusInput} publicArchive={publicArchive} contextKept={contextKept} onRevokeConsent={revokeConsent}/>}
    {reporting && <Report report={reporting} onClose={() => setReporting(null)}/>}
    {asking && <AppConsent meta={meta} publicArchive={publicArchive} contextKept={contextKept} onCancel={() => { setAsking(null); focusInput(); }} onAgree={() => { const retry = asking.retry; consented.current = consentScope(meta); revokedConsent.current = false; saveConsent(consented.current); setAsking(null); void submit(undefined, retry); }}/>}
  </div>;
}

createRoot(document.getElementById('root')).render(<App/>);
// Title fonts arrive after first paint; Songti and STSong stand in until then.
// They are self-hosted: Google Fonts is blocked in mainland China. Noto Serif SC is
// split by unicode-range, so browsers fetch only the slices a page uses.
import('@fontsource/noto-serif-sc/700.css');
import('@fontsource/noto-serif-sc/900.css');
