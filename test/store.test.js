const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
process.env.CYT_HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'cyt-store-'));
const store = require('../lib/store');

test('update persists a mutation and concurrent updates both land', async () => {
  await Promise.all([
    store.update(q => { q.push({ id: 'a' }); }),
    store.update(q => { q.push({ id: 'b' }); }),
  ]);
  const q = store.read('queue.json', []);
  assert.deepStrictEqual(q.map(p => p.id).sort(), ['a', 'b']);
});

test('write then read round-trips', () => {
  store.write('x.json', { a: 1 });
  assert.deepStrictEqual(store.read('x.json', null), { a: 1 });
});
