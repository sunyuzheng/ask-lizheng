// Ops counts page views with each mark at most once. Web Analytics counts individual attempts.
// Neither needs question text, record keys, a share slug or any open-ended error string.
const ORIGINS = ['typed', 'home', 'page', 'followup', 'clarify', 'card'];
const RESULTS = ['answered', 'clarify', 'unsupported', 'sources-only'];

export const waitBucket = ms => ms < 5_000 ? 'lt5' : ms < 15_000 ? '5_15' : ms < 30_000 ? '15_30' : 'ge30';

// Vercel calls this for page views and events, including the first load before React consumes
// ?q= or #q=. Collapse shared URLs too, including a conversation's later history.replaceState.
export function analyticsRoute(event) {
  const url = new URL(event.url, location.origin);
  return {...event, url: location.origin + (/^\/[sq]\//.test(url.pathname) ? '/shared' : '/')};
}

export function askMetrics({surface, mark, track}) {
  let edited = false, seen = false, first = false, empty = false;
  const event = (name, data) => track(name, {surface, ...data});
  return {
    edit() {
      if (edited) return;
      edited = true;
      mark('editor');
      event('Ask Editor');
    },
    sharedVisible() {
      if (seen) return;
      seen = true;
      mark('shared_view');
      event('Ask Shared View');
    },
    emptyQuota() {
      if (empty) return;
      empty = true;
      mark('quota');
      event('Ask Quota Empty');
    },
    submit({started, from, retry, followup, shared}) {
      const origin = ORIGINS.includes(from) ? from : 'typed';
      if (retry) {
        mark('retry');
        event('Ask Retry');
      } else {
        mark('ask');
        mark('ask_' + origin);
        event('Ask Question', {from: origin});
        if (followup) {
          mark('followup');
          event('Ask Followup', {from: origin});
        }
        if (shared) {
          mark('shared_ask');
          event('Ask Shared Ask');
        }
      }
      // A summary can be withdrawn for repair and remounted in the final answer. The final
      // stream event may arrive while reading below, before the summary is ever in view.
      let visible = false, ended = false;
      return {
        visible() {
          if (visible) return;
          visible = true;
          const wait = waitBucket(performance.now() - started);
          if (!first) {
            first = true;
            mark('first');
            mark('first_' + wait);
          }
          event('Ask First Visible', {wait});
        },
        result(status, retryable) {
          if (ended) return;
          ended = true;
          if (retryable || !RESULTS.includes(status)) {
            mark('failed');
            event('Ask Failed', {reason: 'result'});
            return;
          }
          if (status === 'answered') mark('answer');
          event('Ask Complete', {status});
        },
        error(code) {
          if (ended) return;
          ended = true;
          if (code === 'quota_exhausted' || code === 'network_quota') {
            mark('quota');
            event('Ask Quota Block', {scope: code === 'network_quota' ? 'network' : 'daily'});
          } else {
            const reason = code === 'relay_timeout' ? 'timeout'
              : ['connection_lost', 'invalid_stream'].includes(code) ? 'stream'
              : ['answer_archive_failed', 'ops_storage_unavailable'].includes(code) ? 'storage' : 'other';
            mark('failed');
            event('Ask Failed', {reason});
          }
        },
        abandon(reason) {
          if (ended) return;
          ended = true;
          mark('abandon');
          event('Ask Abandon', {reason: reason === 'pagehide' || reason === 'navigation' ? reason : 'stop'});
        },
      };
    },
  };
}

// A response arriving in a background tab, or below/above the reader, is not yet a visible
// answer. Reobserve on visibility change so stale intersections cannot satisfy the check.
export function whenVisible(element, onVisible) {
  if (!element || !onVisible || typeof IntersectionObserver === 'undefined') return;
  let disposed = false;
  const observer = new IntersectionObserver(entries => {
    const entry = entries.at(-1);
    if (disposed || document.visibilityState !== 'visible' || !entry?.isIntersecting ||
      !entry.intersectionRect.height || !entry.intersectionRect.width) return;
    stop();
    onVisible();
  });
  function watch() {
    observer.disconnect();
    if (document.visibilityState === 'visible') observer.observe(element);
  }
  function stop() {
    disposed = true;
    observer.disconnect();
    document.removeEventListener('visibilitychange', watch);
  }
  document.addEventListener('visibilitychange', watch);
  watch();
  return stop;
}
