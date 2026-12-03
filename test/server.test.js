const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
process.env.CYT_HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'cyt-srv-'));
const { renderPage, createServer } = require('../lib/server');

test('renderPage escapes user text', () => {
  const html = renderPage([{ id: 'a1', file: 'C:/x.mp4', title: '<script>alert(1)</script>', needsApproval: true, approvedAt: null,
    youtube: { status: 'queued' }, tiktok: null }], { youtube: true, tiktok: false }, 'tok');
  assert.ok(!html.includes('<script>alert'));
  assert.ok(html.includes('&lt;script&gt;'));
});

test('actions need the session token', async () => {
  const server = createServer('secret').listen(0, '127.0.0.1');
  await new Promise(r => server.once('listening', r));
  const url = `http://127.0.0.1:${server.address().port}`;
  const post = body => fetch(url + '/approve', { method: 'POST', redirect: 'manual', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body });
  try {
    assert.strictEqual((await post('id=a1')).status, 403);
    assert.strictEqual((await post('id=a1&token=wrong')).status, 403);
    assert.strictEqual((await post('id=a1&token=secret')).status, 303);
  } finally {
    server.close();
  }
});
