// Claims due items under the lock, posts them outside it, records results under it.
const fs = require('fs');
const store = require('./store');
const { duePlatforms, recoverInterrupted } = require('./posts');

function isAlive(pid) {
  try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; }
}

const defaultDeps = () => ({
  post: { youtube: p => require('./youtube').post(p), tiktok: p => require('./tiktok').post(p) },
  isAlive,
});

async function runDue(deps = defaultDeps(), now = new Date()) {
  const claimed = await store.update(queue => {
    const jobs = [];
    for (const post of queue) {
      recoverInterrupted(post, deps.isAlive);
      for (const p of duePlatforms(post, now)) {
        Object.assign(post[p], { status: 'uploading', pid: process.pid, startedAt: new Date().toISOString(), error: null });
        jobs.push({ post: JSON.parse(JSON.stringify(post)), platform: p });
      }
    }
    return jobs;
  });

  const results = [];
  for (const { post, platform } of claimed) {
    let outcome;
    try {
      if (!fs.existsSync(post.file)) throw new Error(`clip not found: ${post.file}`);
      const r = await deps.post[platform](post);
      outcome = { status: 'done', result: r, error: null };
    } catch (e) {
      const keep = ['auth', 'limit', 'offline'].includes(e.kind); // temporary: try again next run
      outcome = { status: keep ? 'queued' : 'failed', error: e.message };
    }
    await store.update(queue => {
      const s = queue.find(q => q.id === post.id)?.[platform];
      if (s) Object.assign(s, outcome, { pid: null, finishedAt: new Date().toISOString() });
    });
    results.push({
      id: post.id, file: post.file, platform, status: outcome.status,
      url: outcome.result?.url, note: outcome.result?.note, error: outcome.error || undefined,
    });
  }
  return results;
}

module.exports = { runDue, isAlive };
