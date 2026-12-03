#!/usr/bin/env node
// cyt: post clips to YouTube and TikTok. Run "cyt help" for commands.
const fs = require('fs');
const path = require('path');
const store = require('./lib/store');
const oauth = require('./lib/oauth');
const { parseBatch, validatePost, PLATFORMS } = require('./lib/posts');
const { runDue } = require('./lib/runner');

const HELP = `cyt — post clips to YouTube and TikTok

  cyt setup                  enter app keys, create the 5-minute scheduler, install the Claude skill
  cyt connect youtube|tiktok sign in (opens your browser)
  cyt add <batch.json>       queue one post or a list of posts; posts that are due go out now
  cyt list                   queue and history as JSON
  cyt run-due                post everything that's due (the scheduler runs this)
  cyt retry <id>             queue a failed post again and run it
  cyt playlists              your YouTube playlists (id and title)
  cyt serve                  open the page to connect accounts and approve posts
`;

const out = v => console.log(JSON.stringify(v, null, 2));

function stat(f) {
  try { const s = fs.statSync(f); return s.isFile() ? { size: s.size, mtimeMs: s.mtimeMs } : null; } catch { return null; }
}

async function add(file) {
  if (!file) throw new Error('usage: cyt add <batch.json>');
  let raws;
  try { raws = parseBatch(fs.readFileSync(file, 'utf8')); } catch (e) { throw new Error(`Couldn't read ${file}: ${e.message}`); }
  const ctx = { now: new Date(), connected: oauth.connected(), stat };
  const { posts, problems } = await store.update(queue => {
    const existing = [...queue];
    const posts = [];
    const problems = [];
    raws.forEach((raw, i) => {
      const { post, errors } = validatePost(raw || {}, { ...ctx, existing });
      if (errors.length) problems.push({ index: i, file: raw?.file, errors });
      else { posts.push(post); existing.push(post); }
    });
    if (!problems.length) queue.push(...posts); // all or nothing
    return { posts, problems };
  });
  if (problems.length) {
    out({ added: 0, problems });
    process.exitCode = 1;
    return;
  }
  out({ added: posts.map(p => ({ id: p.id, file: p.file, at: p.at, needsApproval: p.needsApproval })) });
  if (posts.some(p => p.needsApproval)) console.log('Some posts wait for approval: run "cyt serve" and click Approve.');
  const results = await runDue();
  if (results.length) out({ results });
}

function summary(p) {
  const s = k => p[k] && { status: p[k].status, error: p[k].error || undefined, url: p[k].result?.url, note: p[k].result?.note };
  return {
    id: p.id, file: p.file, title: p.title, at: p.at,
    waitingForApproval: !!(p.needsApproval && !p.approvedAt), youtube: s('youtube'), tiktok: s('tiktok'),
  };
}

async function main() {
  const [cmd, arg] = process.argv.slice(2);
  switch (cmd) {
    case 'setup': return require('./lib/setup').setup();
    case 'add': return add(arg);
    case 'list': return out(store.read('queue.json', []).map(summary));
    case 'run-due': {
      const results = await runDue();
      if (results.length) out({ results });
      return;
    }
    case 'retry': {
      const found = await store.update(queue => {
        const p = queue.find(q => q.id === arg);
        if (!p) return false;
        for (const k of PLATFORMS) if (p[k]?.status === 'failed') Object.assign(p[k], { status: 'queued', error: null });
        return true;
      });
      if (!found) throw new Error(`No post with id "${arg}". See "cyt list".`);
      return out({ results: await runDue() });
    }
    case 'playlists': return out(await require('./lib/youtube').playlists());
    case 'serve': return require('./lib/server').serve();
    case 'connect':
      if (!PLATFORMS.includes(arg)) throw new Error('usage: cyt connect youtube|tiktok');
      return require('./lib/server').serve(`/connect/${arg}`);
    default:
      console.log(HELP);
  }
}

main().catch(e => {
  try {
    fs.mkdirSync(store.DIR, { recursive: true });
    fs.appendFileSync(path.join(store.DIR, 'errors.log'), `${new Date().toISOString()} ${process.argv.slice(2).join(' ')}: ${e.stack}\n`);
  } catch {}
  console.error(e.message);
  process.exitCode = 1;
});
