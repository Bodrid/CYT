const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
process.env.CYT_HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'cyt-run-'));
const store = require('../lib/store');
const { runDue } = require('../lib/runner');

const clip = path.join(process.env.CYT_HOME, 'clip.mp4');
fs.writeFileSync(clip, 'x');
const now = new Date('2026-12-03T12:00:00Z');
const item = (id, over = {}) => ({
  id, file: clip, at: null, needsApproval: false, approvedAt: null, title: 't', description: '', tags: [],
  youtube: { status: 'queued' }, tiktok: null, ...over,
});
const fail = (kind, msg) => () => { const e = new Error(msg); e.kind = kind; throw e; };
const deps = post => ({ post: { youtube: post, tiktok: post }, isAlive: pid => pid === 4242 });
const reset = q => store.write('queue.json', q);
const get = id => store.read('queue.json', []).find(p => p.id === id).youtube;

test('success marks done with url', async () => {
  reset([item('a')]);
  const r = await runDue(deps(async () => ({ id: 'v1', url: 'https://youtu.be/v1' })), now);
  assert.deepStrictEqual(r.map(x => [x.id, x.status, x.url]), [['a', 'done', 'https://youtu.be/v1']]);
  assert.strictEqual(get('a').status, 'done');
});

test('auth error keeps it queued, other errors fail it', async () => {
  reset([item('b')]);
  await runDue(deps(fail('auth', 'Reconnect YouTube')), now);
  assert.deepStrictEqual([get('b').status, get('b').error], ['queued', 'Reconnect YouTube']);
  reset([item('c')]);
  await runDue(deps(fail(undefined, 'boom')), now);
  assert.deepStrictEqual([get('c').status, get('c').error], ['failed', 'boom']);
});

test('an item being uploaded by a live process is not picked again', async () => {
  reset([item('d', { youtube: { status: 'uploading', pid: 4242 } })]);
  let calls = 0;
  await runDue(deps(async () => { calls++; return {}; }), now);
  assert.strictEqual(calls, 0);
  assert.strictEqual(get('d').status, 'uploading');
});

test('missing clip fails with its path and does not stop the run', async () => {
  const gone = path.join(process.env.CYT_HOME, 'gone.mp4');
  reset([item('e', { file: gone }), item('f')]);
  const r = await runDue(deps(async () => ({ id: 'ok' })), now);
  assert.strictEqual(get('e').status, 'failed');
  assert.ok(get('e').error.includes(gone));
  assert.strictEqual(get('f').status, 'done');
  assert.strictEqual(r.length, 2);
});
