// Local page on 127.0.0.1: connect accounts, approve/delete/retry posts, OAuth callbacks.
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { execFile } = require('child_process');
const store = require('./store');
const oauth = require('./oauth');
const { runDue } = require('./runner');
const { PLATFORMS, NAMES } = require('./posts');

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const when = iso => (iso ? new Date(iso).toLocaleString() : 'now');

function renderPage(queue, connected, token, message = '') {
  const button = (action, id, label) =>
    `<form method="post" action="/${action}"><input type="hidden" name="id" value="${esc(id)}"><input type="hidden" name="token" value="${esc(token)}"><button>${label}</button></form>`;
  const platformCell = (p, s) => {
    if (!s) return '<td>—</td>';
    const extra = s.error ? `<div class="err">${esc(s.error)}</div>` : s.result?.note ? `<div class="note">${esc(s.result.note)}</div>` : '';
    const link = s.result?.url ? ` <a href="${esc(s.result.url)}" target="_blank" rel="noopener">open</a>` : '';
    return `<td><b>${esc(s.status)}</b>${link}${extra}</td>`;
  };
  const rows = [...queue].reverse().slice(0, 100).map(p => {
    const waiting = p.needsApproval && !p.approvedAt;
    const busy = PLATFORMS.some(k => p[k]?.status === 'uploading');
    const failed = PLATFORMS.some(k => p[k]?.status === 'failed');
    const late = waiting && p.at && new Date(p.at) < new Date() ? ' <span class="err">(time passed: posts on approval)</span>' : '';
    return `<tr class="${waiting ? 'wait' : ''}"><td>${esc(path.basename(p.file || ''))}<div class="note">${esc(p.title)}</div></td>
      <td>${when(p.at)}${late}${waiting ? '<div><b>waiting for your approval</b></div>' : ''}</td>
      ${PLATFORMS.map(k => platformCell(k, p[k])).join('')}
      <td class="actions">${waiting ? button('approve', p.id, 'Approve') : ''}${failed ? button('retry', p.id, 'Retry') : ''}${busy ? '' : button('delete', p.id, 'Delete')}</td></tr>`;
  }).join('');
  const account = p => `<li>${NAMES[p]}: ${connected[p] ? 'connected' : '<b>not connected</b>'} <a href="/connect/${p}">${connected[p] ? 'Reconnect' : 'Connect'}</a></li>`;
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>CYT</title><style>
body{font:15px system-ui,sans-serif;margin:24px;max-width:1100px;color:#222}table{border-collapse:collapse;width:100%}
td,th{border-bottom:1px solid #ddd;padding:8px;text-align:left;vertical-align:top}.err{color:#b00020}.note{color:#555;font-size:13px}
tr.wait{background:#fff8e1}.actions form{display:inline;margin-right:4px}.msg{padding:8px;background:#e8f5e9}
</style></head><body><h1>CYT</h1>${message ? `<p class="msg">${esc(message)}</p>` : ''}
<h2>Accounts</h2><ul>${PLATFORMS.map(account).join('')}</ul>
<h2>Posts</h2>${rows ? `<table><tr><th>Clip</th><th>When</th><th>YouTube</th><th>TikTok</th><th></th></tr>${rows}</table>` : '<p>Nothing queued yet.</p>'}
</body></html>`;
}

function logError(e) {
  try { fs.appendFileSync(path.join(store.DIR, 'errors.log'), `${new Date().toISOString()} page: ${e.stack || e}\n`); } catch {}
}

function createServer(token) {
  const pending = new Map(); // OAuth state -> { platform, verifier }

  return http.createServer(async (req, res) => {
    const send = (code, html, headers = {}) => { res.writeHead(code, { 'Content-Type': 'text/html; charset=utf-8', ...headers }); res.end(html); };
    const page = msg => send(200, renderPage(store.read('queue.json', []), oauth.connected(), token, msg));
    try {
      // Only answer to our own address (blocks DNS-rebinding tricks).
      if (!/^(127\.0\.0\.1|localhost):\d+$/.test(req.headers.host || '')) return send(403, 'Forbidden');
      const url = new URL(req.url, 'http://127.0.0.1');
      const [, first, second] = url.pathname.split('/');

      if (req.method === 'GET' && url.pathname === '/') return page(url.searchParams.get('msg'));

      if (req.method === 'GET' && first === 'connect' && PLATFORMS.includes(second)) {
        const state = crypto.randomBytes(16).toString('hex');
        const { verifier, challenge } = oauth.pkce(second);
        let target;
        try { target = oauth.authUrl(second, state, challenge); } catch (e) { return page(e.message); }
        pending.set(state, { platform: second, verifier });
        return send(302, '', { Location: target });
      }

      if (req.method === 'GET' && first === 'callback' && PLATFORMS.includes(second)) {
        const p = pending.get(url.searchParams.get('state'));
        if (!p || p.platform !== second) return page('Sign-in link expired or was not started here. Try Connect again.');
        pending.delete(url.searchParams.get('state'));
        if (url.searchParams.get('error')) return page(`${NAMES[second]} sign-in was cancelled: ${url.searchParams.get('error_description') || url.searchParams.get('error')}`);
        await oauth.exchange(second, url.searchParams.get('code'), p.verifier);
        runDue().catch(logError); // posts that waited for this sign-in
        return send(303, '', { Location: `/?msg=${encodeURIComponent(NAMES[second] + ' connected.')}` });
      }

      if (req.method === 'POST' && ['approve', 'delete', 'retry'].includes(first) && !second) {
        let body = '';
        for await (const chunk of req) { body += chunk; if (body.length > 10000) return send(413, 'Too large'); }
        const form = new URLSearchParams(body);
        const origin = req.headers.origin;
        if (form.get('token') !== token || (origin && !/^http:\/\/(127\.0\.0\.1|localhost):\d+$/.test(origin))) return send(403, 'Forbidden');
        const id = form.get('id');
        const msg = await store.update(queue => {
          const i = queue.findIndex(q => q.id === id);
          const post = queue[i];
          if (!post) return 'That post is gone.';
          if (first === 'approve') { post.approvedAt = new Date().toISOString(); return 'Approved.'; }
          if (first === 'retry') {
            for (const k of PLATFORMS) if (post[k]?.status === 'failed') Object.assign(post[k], { status: 'queued', error: null });
            return 'Queued again.';
          }
          if (PLATFORMS.some(k => post[k]?.status === 'uploading')) return "It's uploading right now; try again after.";
          queue.splice(i, 1);
          return 'Deleted.';
        });
        if (first !== 'delete') runDue().catch(logError);
        return send(303, '', { Location: `/?msg=${encodeURIComponent(msg)}` });
      }

      send(404, 'Not found');
    } catch (e) {
      logError(e);
      if (!res.headersSent) page(`Something went wrong: ${e.message}`);
    }
  });
}

function openBrowser(url) {
  const [cmd, args] = process.platform === 'win32' ? ['cmd', ['/c', 'start', '', url]]
    : process.platform === 'darwin' ? ['open', [url]] : ['xdg-open', [url]];
  execFile(cmd, args, () => {});
}

function serve(startPath = '/') {
  const token = crypto.randomBytes(24).toString('hex');
  const url = `http://127.0.0.1:${oauth.PORT}${startPath}`;
  const server = createServer(token);
  server.on('error', e => {
    if (e.code !== 'EADDRINUSE') throw e;
    console.log(`cyt page is already running: ${url}`);
    openBrowser(url);
  });
  server.listen(oauth.PORT, '127.0.0.1', () => {
    console.log(`cyt page: ${url}  (close this window or press Ctrl+C to stop it)`);
    openBrowser(url);
  });
}

module.exports = { renderPage, createServer, serve };
