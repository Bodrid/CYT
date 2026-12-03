// TikTok Content Posting API: direct post or send to drafts, chunked FILE_UPLOAD, status polling.
const fs = require('fs');
const path = require('path');
const store = require('./store');
const { accessToken, reconnect } = require('./oauth');
const { request, error } = require('./http');

const API = 'https://open.tiktokapis.com';
const MB = 1024 * 1024;
const MIME = { '.mp4': 'video/mp4', '.mov': 'video/quicktime', '.webm': 'video/webm' };
const LIMIT_CODES = ['rate_limit_exceeded', 'spam_risk_too_many_posts', 'spam_risk_too_many_pending_share'];
const POLL_MS = 3000;
const POLL_TRIES = 100; // about 5 minutes

function ttError(res, body) {
  const code = body?.error?.code || '';
  if (res.status === 401 || code === 'access_token_invalid' || code === 'scope_not_authorized') return error(reconnect('tiktok'), 'auth');
  if (code === 'unaudited_client_can_only_post_to_private_accounts')
    return error('TikTok only lets unaudited apps post directly to a private account. Use "mode": "drafts", or set your TikTok account to private.');
  const msg = `TikTok error (${res.status}${code ? ' ' + code : ''}): ${body?.error?.message || body?.raw || ''}`.trim();
  if (LIMIT_CODES.includes(code)) return error(msg + ' — will retry later', 'limit');
  return error(msg, res.status >= 500 ? 'offline' : undefined);
}

async function call(token, pathname, payload) {
  const { res, body } = await request(API + pathname, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json; charset=UTF-8' },
    body: JSON.stringify(payload || {}),
  });
  const code = body?.error?.code;
  if (res.ok && (!code || code === 'ok')) return body.data || {};
  throw ttError(res, body);
}

// Up to 64 MB goes as one chunk; above that 10 MB chunks, the last one taking the remainder.
function chunkPlan(size) {
  if (size <= 64 * MB) return { chunk_size: size, total_chunk_count: 1, ranges: [[0, size - 1]] };
  const chunk = 10 * MB;
  const total = Math.floor(size / chunk);
  const ranges = Array.from({ length: total }, (_, i) => [i * chunk, i === total - 1 ? size - 1 : (i + 1) * chunk - 1]);
  return { chunk_size: chunk, total_chunk_count: total, ranges };
}

const sleep = ms => new Promise(r => setTimeout(r, ms));

async function post(p) {
  const token = await accessToken('tiktok');
  const direct = p.tiktok.mode === 'direct';
  const size = fs.statSync(p.file).size;
  const plan = chunkPlan(size);
  const source_info = { source: 'FILE_UPLOAD', video_size: size, chunk_size: plan.chunk_size, total_chunk_count: plan.total_chunk_count };

  let init;
  if (direct) {
    const info = await call(token, '/v2/post/publish/creator_info/query/');
    const allowed = info.privacy_level_options || [];
    if (!allowed.includes(p.tiktok.privacy))
      throw error(`TikTok won't accept privacy ${p.tiktok.privacy} for this account right now; allowed: ${allowed.join(', ') || 'none'}`);
    const post_info = { title: p.tiktok.caption, privacy_level: p.tiktok.privacy };
    if (p.tiktok.coverMs != null) post_info.video_cover_timestamp_ms = p.tiktok.coverMs;
    init = await call(token, '/v2/post/publish/video/init/', { post_info, source_info });
  } else {
    init = await call(token, '/v2/post/publish/inbox/video/init/', { source_info });
  }

  const fd = fs.openSync(p.file, 'r');
  try {
    for (const [start, end] of plan.ranges) {
      const buf = Buffer.alloc(end - start + 1);
      fs.readSync(fd, buf, 0, buf.length, start);
      let res, body;
      try {
        ({ res, body } = await request(init.upload_url, {
          method: 'PUT',
          headers: { 'Content-Type': MIME[path.extname(p.file).toLowerCase()], 'Content-Range': `bytes ${start}-${end}/${size}` },
          body: buf,
        }));
      } catch {
        throw error('connection lost during the TikTok upload — check TikTok before retrying');
      }
      if (!res.ok) throw ttError(res, body);
    }
  } finally {
    fs.closeSync(fd);
  }

  const done = direct ? 'PUBLISH_COMPLETE' : 'SEND_TO_USER_INBOX';
  const notes = [direct ? 'posted to TikTok' : 'sent to your TikTok drafts: open TikTok to post it'];
  if (direct && !store.read('config.json', {}).tiktokAudited) notes.push('TikTok keeps direct posts private until its audit passes');
  for (let i = 0; i < POLL_TRIES; i++) {
    await sleep(POLL_MS);
    let s;
    try {
      s = await call(token, '/v2/post/publish/status/fetch/', { publish_id: init.publish_id });
    } catch (e) {
      if (e.kind === 'offline') continue;
      return { id: init.publish_id, note: `uploaded, but couldn't read TikTok's status (${e.message}); check the app` };
    }
    if (s.status === 'FAILED') throw error(`TikTok rejected the clip: ${s.fail_reason || 'no reason given'}`);
    if (s.status === done) return { id: s.publicaly_available_post_id?.[0] || init.publish_id, note: notes.join('; ') };
  }
  return { id: init.publish_id, note: 'uploaded, still processing on TikTok; check the app' };
}

module.exports = { post, chunkPlan };
