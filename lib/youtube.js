// YouTube Data API v3: upload, thumbnail, playlist, list playlists.
const fs = require('fs');
const path = require('path');
const store = require('./store');
const { accessToken, reconnect } = require('./oauth');
const { request, error } = require('./http');

const API = 'https://www.googleapis.com';
const MIME = { '.mp4': 'video/mp4', '.mov': 'video/quicktime', '.webm': 'video/webm', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg' };
const mime = f => MIME[path.extname(f).toLowerCase()];
const LIMIT_REASONS = ['quotaExceeded', 'rateLimitExceeded', 'userRateLimitExceeded', 'uploadLimitExceeded', 'dailyLimitExceeded'];

function ytError(res, body, what) {
  const reason = body?.error?.errors?.[0]?.reason || body?.error?.status || '';
  if (res.status === 401) return error(reconnect('youtube'), 'auth');
  const msg = `YouTube ${what} failed (${res.status}${reason ? ' ' + reason : ''}): ${body?.error?.message || body?.raw || ''}`.trim();
  if (LIMIT_REASONS.includes(reason)) return error(msg + ' — will retry after the daily reset (midnight Pacific)', 'limit');
  return error(msg, res.status >= 500 ? 'offline' : undefined);
}

async function call(url, opts, what) {
  const token = await accessToken('youtube');
  const { res, body } = await request(url, { ...opts, headers: { Authorization: `Bearer ${token}`, ...opts.headers } });
  if (!res.ok) throw ytError(res, body, what);
  return { res, body };
}

async function post(p) {
  const scheduled = p.at && new Date(p.at) > new Date();
  const meta = {
    snippet: { title: p.title, description: p.description, tags: p.tags, categoryId: p.youtube.category },
    status: {
      privacyStatus: scheduled ? 'private' : p.youtube.privacy,
      selfDeclaredMadeForKids: p.youtube.madeForKids,
      ...(scheduled && { publishAt: p.at }),
    },
  };
  // shortcut: whole clip read into memory and sent in one request; fine for short clips, switch to chunked resumable for long videos.
  const data = fs.readFileSync(p.file);
  const { res } = await call(`${API}/upload/youtube/v3/videos?uploadType=resumable&part=snippet,status`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json; charset=UTF-8', 'X-Upload-Content-Length': String(data.length), 'X-Upload-Content-Type': mime(p.file) },
    body: JSON.stringify(meta),
  }, 'upload start');
  const uploadUrl = res.headers.get('location');
  if (!uploadUrl) throw error('YouTube did not return an upload address');

  let video;
  try {
    ({ body: video } = await call(uploadUrl, { method: 'PUT', headers: { 'Content-Type': mime(p.file) }, body: data }, 'upload'));
  } catch (e) {
    // The bytes may have arrived; never auto-retry a possibly-posted video.
    if (e.kind === 'offline') throw error('connection lost during the YouTube upload — check your channel before retrying');
    throw e;
  }

  const notes = [];
  if (p.youtube.thumbnail) {
    try {
      await call(`${API}/upload/youtube/v3/thumbnails/set?videoId=${video.id}&uploadType=media`, {
        method: 'POST', headers: { 'Content-Type': mime(p.youtube.thumbnail) }, body: fs.readFileSync(p.youtube.thumbnail),
      }, 'thumbnail');
    } catch (e) { notes.push(`thumbnail not set: ${e.message}`); }
  }
  if (p.youtube.playlist) {
    try {
      await call(`${API}/youtube/v3/playlistItems?part=snippet`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ snippet: { playlistId: p.youtube.playlist, resourceId: { kind: 'youtube#video', videoId: video.id } } }),
      }, 'add to playlist');
    } catch (e) { notes.push(`not added to playlist: ${e.message}`); }
  }
  if (!store.read('config.json', {}).youtubeAudited) notes.push("locked private until Google's YouTube API audit passes (see SETUP.md)");
  else if (scheduled) notes.push(`scheduled to go public at ${p.at}`);
  return { id: video.id, url: `https://youtu.be/${video.id}`, note: notes.join('; ') || undefined };
}

async function playlists() {
  const out = [];
  let pageToken = '';
  do {
    const { body } = await call(`${API}/youtube/v3/playlists?part=snippet&mine=true&maxResults=50&pageToken=${pageToken}`, {}, 'playlist list');
    for (const it of body.items || []) out.push({ id: it.id, title: it.snippet.title });
    pageToken = body.nextPageToken || '';
  } while (pageToken);
  return out;
}

module.exports = { post, playlists };
