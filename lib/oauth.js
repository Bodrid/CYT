// Sign-in for YouTube (Google) and TikTok: PKCE, auth URLs, token exchange and refresh.
const crypto = require('crypto');
const store = require('./store');
const { request, error } = require('./http');

const PORT = 8977;
const NAME = { youtube: 'YouTube', tiktok: 'TikTok' };
const redirectUri = platform => `http://127.0.0.1:${PORT}/callback/${platform}`;
const reconnect = platform => `${NAME[platform]} sign-in expired or was revoked: run "cyt connect ${platform}" or click Reconnect on the cyt page`;

function cfg(platform) {
  const c = store.read('config.json', {});
  const id = platform === 'youtube' ? c.googleClientId : c.tiktokClientKey;
  const secret = platform === 'youtube' ? c.googleClientSecret : c.tiktokClientSecret;
  if (!id || !secret) throw error(`${NAME[platform]} app keys are missing: run "cyt setup" first`);
  return { id, secret };
}

// Google wants base64url(SHA256); TikTok's desktop Login Kit wants hex(SHA256).
function pkce(platform) {
  const verifier = crypto.randomBytes(48).toString('base64url');
  const hash = crypto.createHash('sha256').update(verifier);
  return { verifier, challenge: platform === 'tiktok' ? hash.digest('hex') : hash.digest('base64url') };
}

function authUrl(platform, state, challenge) {
  const { id } = cfg(platform);
  const common = { redirect_uri: redirectUri(platform), response_type: 'code', state, code_challenge: challenge, code_challenge_method: 'S256' };
  if (platform === 'youtube') {
    return 'https://accounts.google.com/o/oauth2/v2/auth?' + new URLSearchParams({
      ...common, client_id: id, scope: 'https://www.googleapis.com/auth/youtube.force-ssl', access_type: 'offline', prompt: 'consent',
    });
  }
  return 'https://www.tiktok.com/v2/auth/authorize/?' + new URLSearchParams({
    ...common, client_key: id, scope: 'user.info.basic,video.upload,video.publish',
  });
}

async function tokenRequest(platform, params) {
  const { id, secret } = cfg(platform);
  const url = platform === 'youtube' ? 'https://oauth2.googleapis.com/token' : 'https://open.tiktokapis.com/v2/oauth/token/';
  const ids = platform === 'youtube' ? { client_id: id, client_secret: secret } : { client_key: id, client_secret: secret };
  const { res, body } = await request(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ ...ids, ...params }),
  });
  if (!res.ok || body.error || !body.access_token) {
    const why = body.error_description || body.error?.message || body.error || res.status;
    throw error(`${NAME[platform]} sign-in failed: ${typeof why === 'object' ? JSON.stringify(why) : why}`, res.status >= 500 ? 'offline' : 'auth');
  }
  return body;
}

function save(platform, body, old = {}) {
  const tokens = store.read('tokens.json', {});
  tokens[platform] = {
    access_token: body.access_token,
    refresh_token: body.refresh_token || old.refresh_token, // Google doesn't resend it on refresh
    expires_at: Date.now() + (body.expires_in || 3600) * 1000,
  };
  store.write('tokens.json', tokens);
}

async function exchange(platform, code, verifier) {
  const body = await tokenRequest(platform, { code, grant_type: 'authorization_code', redirect_uri: redirectUri(platform), code_verifier: verifier });
  save(platform, body);
}

async function accessToken(platform) {
  const t = store.read('tokens.json', {})[platform];
  if (!t) throw error(`${NAME[platform]} isn't connected on this PC: run "cyt connect ${platform}"`, 'auth');
  if (t.expires_at - 60000 > Date.now()) return t.access_token;
  let body;
  try {
    body = await tokenRequest(platform, { grant_type: 'refresh_token', refresh_token: t.refresh_token });
  } catch (e) {
    if (e.kind === 'auth') e.message = reconnect(platform);
    throw e;
  }
  save(platform, body, t);
  return body.access_token;
}

const connected = () => {
  const t = store.read('tokens.json', {});
  return { youtube: !!t.youtube, tiktok: !!t.tiktok };
};

module.exports = { PORT, NAME, pkce, authUrl, exchange, accessToken, connected, reconnect };
