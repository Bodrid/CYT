// One-time setup on each PC: app keys, the hidden 5-minute scheduler, the Claude Code skill.
const fs = require('fs');
const os = require('os');
const path = require('path');
const readline = require('readline');
const { execFileSync } = require('child_process');
const store = require('./store');

const CYT = path.resolve(__dirname, '..', 'cyt.js');
const mask = v => (v ? `${v.slice(0, 4)}…` : 'not set');

async function setup() {
  const rl = readline.createInterface({ input: process.stdin });
  const lines = rl[Symbol.asyncIterator](); // works for typed and piped answers alike
  const c = store.read('config.json', {});
  console.log('Paste each value from SETUP.md, or press Enter to keep the current one.\n');
  for (const [key, label] of [
    ['googleClientId', 'Google OAuth client ID'],
    ['googleClientSecret', 'Google OAuth client secret'],
    ['tiktokClientKey', 'TikTok client key'],
    ['tiktokClientSecret', 'TikTok client secret'],
  ]) {
    process.stdout.write(`${label} [${mask(c[key])}]: `);
    const v = ((await lines.next()).value || '').trim();
    if (v) c[key] = v;
  }
  rl.close();
  c.youtubeAudited ??= false;
  c.tiktokAudited ??= false;
  store.write('config.json', c);
  console.log(`Saved keys to ${path.join(store.DIR, 'config.json')}`);

  if (process.platform === 'win32') {
    // wscript runs node with a hidden window, so nothing flashes every 5 minutes.
    const vbs = path.join(store.DIR, 'run-due.vbs');
    fs.writeFileSync(vbs, `CreateObject("WScript.Shell").Run """${process.execPath}"" ""${CYT}"" run-due", 0, False\r\n`);
    execFileSync('schtasks', ['/Create', '/F', '/SC', 'MINUTE', '/MO', '5', '/TN', 'CYT run-due', '/TR', `wscript.exe "${vbs}"`], { stdio: 'inherit' });
    console.log('Scheduler created: "CYT run-due" runs every 5 minutes while you are signed in.');
  } else {
    console.log(`Not Windows: add this to your crontab for scheduled posts:\n*/5 * * * * "${process.execPath}" "${CYT}" run-due`);
  }

  const skillDir = path.join(os.homedir(), '.claude', 'skills', 'post-clips');
  fs.mkdirSync(skillDir, { recursive: true });
  const skill = fs.readFileSync(path.join(__dirname, '..', 'skill', 'post-clips', 'SKILL.md'), 'utf8')
    .replaceAll('{{CYT}}', `node "${CYT}"`);
  fs.writeFileSync(path.join(skillDir, 'SKILL.md'), skill);
  console.log(`Claude Code skill installed: ${skillDir}`);

  console.log('\nNext: run "cyt connect youtube" and "cyt connect tiktok".');
}

module.exports = { setup };
