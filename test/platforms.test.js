const test = require('node:test');
const assert = require('node:assert');
const crypto = require('crypto');
const oauth = require('../lib/oauth');
const { chunkPlan } = require('../lib/tiktok');

const MB = 1024 * 1024;

test('TikTok PKCE challenge is hex SHA-256, Google is base64url', () => {
  const t = oauth.pkce('tiktok');
  assert.match(t.challenge, /^[0-9a-f]{64}$/);
  assert.strictEqual(t.challenge, crypto.createHash('sha256').update(t.verifier).digest('hex'));
  const g = oauth.pkce('google');
  assert.strictEqual(g.challenge, crypto.createHash('sha256').update(g.verifier).digest('base64url'));
  assert.ok(t.verifier.length >= 43 && t.verifier.length <= 128);
});

test('chunkPlan: one chunk up to 64 MB, 10 MB chunks above with the last absorbing the rest', () => {
  assert.deepStrictEqual(chunkPlan(3 * MB), { chunk_size: 3 * MB, total_chunk_count: 1, ranges: [[0, 3 * MB - 1]] });
  assert.strictEqual(chunkPlan(64 * MB).total_chunk_count, 1);
  const p = chunkPlan(155 * MB);
  assert.strictEqual(p.chunk_size, 10 * MB);
  assert.strictEqual(p.total_chunk_count, 15);
  assert.strictEqual(p.ranges.length, 15);
  assert.deepStrictEqual(p.ranges.at(-1), [140 * MB, 155 * MB - 1]);
  for (let i = 1; i < p.ranges.length; i++) assert.strictEqual(p.ranges[i][0], p.ranges[i - 1][1] + 1);
});
