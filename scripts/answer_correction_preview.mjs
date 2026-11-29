// Existing Ask UI with one local reviewed public answer. No model or production API.
// ASK_CORRECTION_FIXTURE=/absolute/path/to/private-preview.json npm exec vite -- --config scripts/answer_correction_preview.mjs --host 127.0.0.1 --port 5137
import {readFileSync} from 'node:fs';
import {defineConfig} from 'vite';

const fixture = JSON.parse(readFileSync(process.env.ASK_CORRECTION_FIXTURE || '', 'utf8'));
if (fixture.kind !== 'public-answer-correction-preview' || fixture.execution_ready !== false
  || !/^\d{4}-\d{2}-\d{2}$/.test(fixture.day) || !/^[a-z0-9-]+$/.test(fixture.slug)
  || !fixture.detail?.answer || fixture.card?.public_id !== fixture.detail.public_id) throw Error('Invalid local preview fixture');
const {detail, card, day, slug} = fixture;
const address = `/s/${day}/${slug}`;
const json = (res, status, value) => { res.writeHead(status, {'Content-Type':'application/json', 'Cache-Control':'no-store'}); res.end(JSON.stringify(value)); };

export default defineConfig({
  cacheDir: '.local/vite-correction-cache',
  plugins: [{
    name: 'read-only-answer-correction-preview',
    transformIndexHtml(html, context) {
      if ((context.originalUrl || '').split('?')[0] !== address) return html;
      const shared = {question: detail.question, url: detail.share_url, answer: {status:'answered', ...detail.answer},
        turns: detail.turns || [], created_at: detail.published_at};
      return html.replace('<div id="root"></div>', `<div id="root"></div><script id="ask-shared" type="application/json">${JSON.stringify(shared).replace(/</g,'\\u003c')}</script>`);
    },
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const url = new URL(req.url, 'http://preview.local');
        if (!url.pathname.startsWith('/api/')) return next();
        if (!['GET','HEAD'].includes(req.method)) return json(res,405,{code:'read_only_local_preview'});
        if (url.pathname === '/api/ask-lizheng/discovery/lists') return json(res,200,{v:1,recent:[card],frequent:[card],total:1});
        if (url.pathname === '/api/ask-lizheng/discovery/detail' && url.searchParams.get('public_id') === detail.public_id) return json(res,200,detail);
        if (url.pathname === '/api/meta') return json(res,200,{mode:'live',model:'local-correction-preview',counts:{},context_date:'',
          query_logging:{enabled:false},ops_logging:{enabled:false}});
        if (url.pathname === '/api/ask-lizheng/auth/session') return json(res,200,{enabled:true,authenticated:false,founding:false,remaining:0,login_ready:false});
        return json(res,404,{code:'not_in_local_review'});
      });
    },
  }],
  server: {host:'127.0.0.1', strictPort:true, hmr:false},
});
