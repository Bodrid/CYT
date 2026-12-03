// Local data: config, tokens and the post queue, kept outside the repo.
const fs = require('fs');
const os = require('os');
const path = require('path');

const DIR = process.env.CYT_HOME || path.join(os.homedir(), '.cyt');
const file = name => path.join(DIR, name);

function read(name, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file(name), 'utf8'));
  } catch (e) {
    if (e.code === 'ENOENT') return fallback;
    throw new Error(`${file(name)} is damaged: ${e.message}`);
  }
}

function write(name, value) {
  fs.mkdirSync(DIR, { recursive: true });
  const tmp = file(name) + '.' + process.pid + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(value, null, 2), { mode: 0o600 });
  fs.renameSync(tmp, file(name));
}

const sleep = ms => new Promise(r => setTimeout(r, ms));

// Short lock around read-modify-write of queue.json; never held during uploads.
async function update(fn) {
  fs.mkdirSync(DIR, { recursive: true });
  const lock = file('queue.lock');
  for (let waited = 0; ; waited += 100) {
    try {
      fs.closeSync(fs.openSync(lock, 'wx'));
      break;
    } catch (e) {
      if (e.code !== 'EEXIST') throw e;
      try {
        if (Date.now() - fs.statSync(lock).mtimeMs > 60000) { fs.rmSync(lock, { force: true }); continue; }
      } catch { continue; }
      if (waited >= 10000) throw new Error('The queue is busy (another cyt is running). Try again in a moment.');
      await sleep(100);
    }
  }
  try {
    const queue = read('queue.json', []);
    const result = await fn(queue);
    write('queue.json', queue);
    return result;
  } finally {
    fs.rmSync(lock, { force: true });
  }
}

module.exports = { DIR, read, write, update };
