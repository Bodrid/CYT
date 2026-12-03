const test = require('node:test');
const assert = require('node:assert');
const P = require('../lib/posts');

const now = new Date('2026-12-03T12:00:00Z');
const stat = p => (p.includes('missing') ? null : { size: p.includes('big') ? 3e6 : 1000, mtimeMs: 1 });
const ctx = (over = {}) => ({ now, connected: { youtube: true, tiktok: true }, existing: [], stat, ...over });
const base = { file: 'C:/Clips/a.mp4', title: 'Clutch 1v4', description: 'gg', tags: ['gaming', 'valorant'] };

test('defaults are applied', () => {
  const { post, errors } = P.validatePost(base, ctx());
  assert.deepStrictEqual(errors, []);
  assert.strictEqual(post.at, null);
  assert.strictEqual(post.needsApproval, false);
  assert.deepStrictEqual(
    { privacy: post.youtube.privacy, category: post.youtube.category, madeForKids: post.youtube.madeForKids, status: post.youtube.status },
    { privacy: 'public', category: '20', madeForKids: false, status: 'queued' });
  assert.strictEqual(post.tiktok.mode, 'drafts');
  assert.strictEqual(post.tiktok.caption, 'Clutch 1v4 #gaming #valorant');
});

test('invalid inputs are reported', () => {
  const cases = [
    [{ title: 'x'.repeat(101) }, /title/],
    [{ title: 'a <b> c' }, /< or >/],
    [{ tags: Array(60).fill('tagtagtag') }, /tags/],
    [{ at: '2026-12-01T00:00:00Z' }, /future/],
    [{ file: 'C:/Clips/a.avi' }, /\.mp4/],
    [{ file: 'C:/Clips/missing.mp4' }, /not found/],
    [{ youtube: { thumbnail: 'C:/big.png' } }, /2 MB/],
    [{ platforms: ['instagram'] }, /platforms/],
  ];
  for (const [over, re] of cases) {
    const { errors } = P.validatePost({ ...base, ...over }, ctx());
    assert.ok(errors.some(e => re.test(e)), `${JSON.stringify(over)} -> ${errors}`);
  }
});

test('unconnected platform is refused', () => {
  const { errors } = P.validatePost(base, ctx({ connected: { youtube: true, tiktok: false } }));
  assert.ok(errors.some(e => /TikTok isn't connected/.test(e)));
});

test('duplicate refused unless the earlier one failed', () => {
  const first = P.validatePost(base, ctx()).post;
  assert.ok(P.validatePost(base, ctx({ existing: [first] })).errors.some(e => /already/.test(e)));
  first.youtube.status = 'failed';
  first.tiktok.status = 'failed';
  assert.deepStrictEqual(P.validatePost(base, ctx({ existing: [first] })).errors, []);
});

test('parseBatch strips a BOM and accepts one object or a list', () => {
  assert.deepStrictEqual(P.parseBatch('\uFEFF{"file":"a.mp4"}'), [{ file: 'a.mp4' }]);
  assert.strictEqual(P.parseBatch('[{"a":1},{"a":2}]').length, 2);
});

test('buildCaption removes spaces in tags and caps length', () => {
  assert.strictEqual(P.buildCaption('Hi', ['two words', '#x']), 'Hi #twowords #x');
  assert.strictEqual(P.buildCaption('y'.repeat(3000), []).length, 2200);
});

test('tagsLength counts quotes for tags with spaces and commas', () => {
  assert.strictEqual(P.tagsLength(['ab', 'c d']), 2 + 5 + 1);
});

test('duePlatforms honours approval and time', () => {
  const post = P.validatePost(base, ctx()).post;
  assert.deepStrictEqual(P.duePlatforms(post, now), ['youtube', 'tiktok']);
  post.needsApproval = true;
  assert.deepStrictEqual(P.duePlatforms(post, now), []);
  post.approvedAt = now.toISOString();
  post.at = new Date(now.getTime() + 60 * 60000).toISOString();
  assert.deepStrictEqual(P.duePlatforms(post, now), ['youtube'], 'YouTube holds scheduled videos itself');
  post.at = new Date(now.getTime() + 5 * 60000).toISOString();
  assert.deepStrictEqual(P.duePlatforms(post, now), [], 'too close for publishAt: wait');
  assert.deepStrictEqual(P.duePlatforms(post, new Date(now.getTime() + 6 * 3600000)), ['youtube', 'tiktok'], 'late, not lost');
});

test('recoverInterrupted only touches uploads whose process is gone', () => {
  const post = P.validatePost(base, ctx()).post;
  Object.assign(post.youtube, { status: 'uploading', pid: 111 });
  Object.assign(post.tiktok, { status: 'uploading', pid: 222 });
  assert.strictEqual(P.recoverInterrupted(post, pid => pid === 222), true);
  assert.strictEqual(post.youtube.status, 'failed');
  assert.match(post.youtube.error, /check your channel/);
  assert.strictEqual(post.tiktok.status, 'uploading');
});

test('recoverInterrupted treats a claim older than 2 hours as interrupted even if the pid looks alive', () => {
  const post = P.validatePost(base, ctx()).post;
  Object.assign(post.youtube, { status: 'uploading', pid: 1, startedAt: new Date(Date.now() - 3 * 3600000).toISOString() });
  P.recoverInterrupted(post, () => true);
  assert.strictEqual(post.youtube.status, 'failed');
});
