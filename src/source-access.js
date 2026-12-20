import {IN_APP} from './in-app.js';
import {sourceAttributionLabel} from './source-attribution.js';

// Access belongs to verified source metadata, never a title or an Ask account tier.
export const YOUTUBE_MEMBERSHIP_URL = 'https://www.youtube.com/channel/UC_5lJHgnMP_lb_VpIiXV0hQ/join';
export const isMemberVideo = source => source?.source_visibility === 'members-only' && source.source_type?.includes('video');
// A members-only course's lesson text, opened by the author for answers (Open Context course-lesson).
export const isMemberCourse = source => source?.source_type === 'course-lesson' && source?.source_visibility === 'members-only';
// An excerpt-only lesson is not an open transcript. Require both the access contract
// and the original lesson path. Neither an account tier nor a title grants access.
const LESSON_ROOT = 'https://www.superlinear.academy/c/ai/sections/';
const lessonUrl = url => typeof url === 'string' && url.startsWith(LESSON_ROOT) && /^[1-9]\d*\/lessons\/[1-9]\d*$/.test(url.slice(LESSON_ROOT.length));
export const isPaidLesson = source => isMemberCourse(source) && source.text_access === 'excerpt-only'
  && source.membership_platform === 'circle' && lessonUrl(source.url);
const restricted = source => source?.text_access === 'excerpt-only'
  || (source?.source_type === 'course-lesson' && typeof source.url === 'string' && source.url.startsWith(LESSON_ROOT));

// One reader projection for streamed answers, shared pages, discovery, browser history
// and exports. Never inherit a copy, alternate edition or internal passage metadata.
const plain = (value, limit) => typeof value === 'string' && !!value.trim() && Array.from(value).length <= limit
  && !/(?:https?:|file:|www\.|\/\/)/i.test(value);
export function readerSource(source) {
  if (!restricted(source)) return source;
  if (!isPaidLesson(source) || typeof source.id !== 'string' || !/^S\d{1,2}$/.test(source.id) || !plain(source.title, 240)) return null;
  const {id, title, url, source_type, source_visibility, text_access, membership_platform, date, author, excerpt} = source;
  return {id, title, url, source_type, source_visibility, text_access, membership_platform,
    ...(typeof date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(date) ? {date} : {}),
    ...(author === 'AI Builders 课程团队' ? {author} : {}),
    ...(plain(excerpt, 180) ? {excerpt} : {})};
}
export function readerAnswer(value) {
  if (!Array.isArray(value?.sources) || !value.sources.some(restricted)) return value;
  const ids = new Set(value.sources.filter(restricted).map(source => source.id));
  const withoutLessons = entries => Object.fromEntries(Object.entries(entries).filter(([id]) => !ids.has(id)));
  return {...value, sources: value.sources.map(readerSource).filter(Boolean),
    ...(value.editions ? {editions: withoutLessons(value.editions)} : {}),
    ...(Array.isArray(value.candidates) ? {candidates: value.candidates.filter(row => !ids.has(row.id))} : {})};
}
// A post or a reply in the community's members' area (Open Context community-posts/comments).
export const isMemberPost = source => source?.source_visibility === 'members-only' && /^community-/.test(source?.source_type || '');
// Anything whose original only members open: shown in gold, its number too (the owner, 2026-10-13:
// someone who meets a wall after clicking should have known it was members' content).
export const isMembersOnly = source => source?.source_visibility === 'members-only';
export const sourceTypeLabel = source => isPaidLesson(source) ? 'AI Builders · 付费课程' : isMemberVideo(source) ? '会员视频' : isMemberCourse(source) ? '会员课程'
  : isMemberPost(source) ? (source.source_type === 'community-comment' ? '会员区回复' : '会员帖子') : isMembersOnly(source) ? '会员内容'
  : source?.source_type === 'guest-appearance-catalog' ? '节目目录'
  : source?.source_type === 'audio-transcript' ? '音频原稿'
  : source?.source_type?.includes('video') ? '视频' : source?.source_type === 'context' ? 'AI整理' : '文章';
export function sourceAccessNote(source) {
  if (isPaidLesson(source)) return '已购课的同学可以打开本节，查看完整讲解。';
  if (isMemberCourse(source)) return source.text_access === 'public' ? '文字稿已公开；课程视频需超线性学院会员。' : '课程需超线性学院会员。';
  if (isMemberPost(source)) return `原${source.source_type === 'community-comment' ? '回复' : '帖'}在超线性学院会员区，打开需要会员。`;
  if (!isMemberVideo(source)) return '';
  const original = source.membership_platform === 'youtube' ? '原视频需 YouTube 频道会员。' : '原视频需会员观看。';
  return source.text_access === 'public' ? `文字稿已公开；${original}` : original;
}
export function transcriptQualityNote(source) {
  return source?.transcript_quality === 'uncorrected-asr' ? '自动识别稿，尚未校对。'
    : source?.transcript_quality === 'ai-text-reviewed' ? '经AI文字校对及改动复核，未逐句听校。'
    : source?.transcript_quality === 'source-unverified' ? '文字稿来源尚未核实。' : '';
}
// The retrieval service uses this when it has no specific reason for choosing this source.
export function sourceReason(source) {
  const reason = typeof source.reason === 'string' ? source.reason.trim() : '';
  return reason === '可回到原文核对这部分判断' ? '' : reason;
}

// Only final-result IDs may be joined to editions in that same payload. Candidate IDs
// can refer to completely different material. Nothing is inferred from a title or a host.
export function editionLinks(result, source) {
  if (restricted(source)) return [];
  const links = result?.editions?.[source.id];
  if (!Array.isArray(links) || !result.sources?.includes(source)) return [];
  const seen = new Set([source.url]);
  return links.filter(link => {
    if (typeof link?.platform !== 'string' || !link.platform.trim() || typeof link.url !== 'string' || seen.has(link.url)) return false;
    try {
      const url = new URL(link.url);
      if (url.protocol !== 'https:' || url.username || url.password) return false;
    } catch { return false; }
    seen.add(link.url);
    return true;
  });
}
export function memberVideoUrl(source) {
  if (!isMemberVideo(source) || source.membership_platform !== 'youtube') return null;
  try {
    const url = new URL(source.url);
    if (url.protocol !== 'https:' || url.username || url.password || !['www.youtube.com', 'youtube.com', 'youtu.be'].includes(url.hostname)) return null;
    url.searchParams.delete('t'); url.searchParams.delete('start'); url.hash = '';
    return url.href;
  } catch { return null; }
}
// No join link inside the iPhone app; each source still says its video needs a channel membership.
export function memberJoinUrl(sources) {
  return !IN_APP && sources?.some(source => isMemberVideo(source) && source.membership_platform === 'youtube'
    && source.membership_url === YOUTUBE_MEMBERSHIP_URL) ? YOUTUBE_MEMBERSHIP_URL : null;
}
export function sourceCopyText(source) {
  source = readerSource(source);
  if (!source) return '';
  const badge = isMemberVideo(source) || isPaidLesson(source) ? ` · ${sourceTypeLabel(source)}` : '';
  return [`${source.title}（${source.date?.slice(0, 10) || ''}）${badge}`,
    sourceAttributionLabel(source), transcriptQualityNote(source), sourceAccessNote(source), source.url,
    ...(isMemberVideo(source) && source.text_access === 'public' && source.public_copy_url ? [`公开文字稿：${source.public_copy_url}`] : [])]
    .filter(Boolean).join('\n');
}
