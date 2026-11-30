// Smoke test: start the daemon against a throwaway home directory, open a shell tab and check it runs commands.
// Works on Windows (Git Bash or PowerShell) and macOS/Linux ($SHELL). Run with `npm test`.
const { spawn } = require('child_process'), fs = require('fs'), os = require('os'), path = require('path'), http = require('http');
const { randomUUID } = require('crypto');

const { pickShell } = require('../shell');
const PORT = 47900 + Math.floor(Math.random() * 90);
const HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'ct-smoke-'));
// Set the data directory explicitly: a tab exports its own daemon's CLAUDE_TERMINALS_DATA, which must not leak in here.
// Start the daemon as if launched from Terminal.app, to check a tab does not inherit its terminal identity.
const env = { ...process.env, HOME, USERPROFILE: HOME, CLAUDE_TERMINALS_PORT: String(PORT), CLAUDE_TERMINALS_DATA: path.join(HOME, '.claude-terminals'),
  TERM_PROGRAM: 'Apple_Terminal', TERM_PROGRAM_VERSION: '470.2' };
const shell = pickShell({ env });
if (shell.flavour === 'posix') {
  env.PATH = HOME + path.delimiter + env.PATH;
  env.ZDOTDIR = HOME;
  fs.writeFileSync(path.join(HOME, 'claude'), `#!/bin/sh
for arg; do last=$arg; done
capture="$CLAUDE_TERMINALS_DATA/$CLAUDE_TERMINALS_ID.$1.prompt"
if [ "\${CLAUDE_TERMINALS_PROMPT+x}" ]; then : > "$capture.exported"; fi
printf '%s' "$last" > "$capture.tmp" && mv "$capture.tmp" "$capture"
if [ "$1" = --resume ]; then exit 1; fi
`, { mode: 0o755 });
}
// Arithmetic, so the echoed command line itself can't match CT_OK_42; CT_TP=none. only appears if TERM_PROGRAM is unset.
const PROBE = shell.flavour === 'powershell'
  ? 'echo ("CT_OK_" + 6*7); echo ("CT_TP=" + $(if ($env:TERM_PROGRAM) { $env:TERM_PROGRAM } else { "none" }) + ".")'
  : 'echo CT_OK_$((6*7)); echo "CT_TP=${TERM_PROGRAM:-none}."';
const daemon = spawn(process.execPath, [path.join(__dirname, '..', 'server.js')], { env, stdio: ['ignore', 'pipe', 'pipe'] });
let log = '';
daemon.stdout.on('data', d => log += d); daemon.stderr.on('data', d => log += d);

const sleep = ms => new Promise(r => setTimeout(r, ms));
function api(method, p, body) {
  const token = fs.readFileSync(path.join(HOME, '.claude-terminals', 'token'), 'utf8').trim();
  return new Promise((res, rej) => {
    const signal = AbortSignal.timeout(2000);
    const r = http.request({ host: '127.0.0.1', port: PORT, path: p, method, signal, headers: { 'x-token': token, 'content-type': 'application/json' } }, x => {
      let b = ''; x.on('data', c => b += c); x.on('end', () => { try { res(JSON.parse(b)); } catch { res({ raw: b }); } });
    });
    r.on('error', e => rej(signal.aborted ? new Error(`${method} ${p} timed out after 2 s`) : e));
    if (body) r.write(JSON.stringify(body)); r.end();
  });
}
async function waitFor(fn, ms) {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(250)) { try { const v = await fn(); if (v) return v; } catch {} }
  return null;
}

async function checkLongPrompt() {
  const prompt = ('Quotes: \' "  $HOME  `backticks`  café  ' + 'x'.repeat(275) + '\n').repeat(13);
  await checkPrompt({ prompt }, ['--session-id']);
  console.log('PASS: daemon stayed responsive and Claude received the long prompt byte-for-byte without inheriting the environment variable');
}

async function checkResumePrompt() {
  const prompt = 'Resume with \' "  $HOME  `backticks`  café\nand a trailing newline\n';
  await checkPrompt({ resumeId: randomUUID(), prompt }, ['--resume', '--session-id']);
  console.log('PASS: Claude received the resume prompt byte-for-byte on --resume and --session-id without inheriting CLAUDE_TERMINALS_PROMPT');
}

async function checkPrompt(options, flags) {
  const tab = await api('POST', '/api/open', { kind: 'claude', ...options });
  if (!tab.id) throw new Error('Claude tab did not open: ' + JSON.stringify(tab));
  const captures = flags.map(flag => path.join(env.CLAUDE_TERMINALS_DATA, `${tab.id}.${flag}.prompt`));
  for (const end = Date.now() + 7000; Date.now() < end; await sleep(100)) {
    const sessions = await api('GET', '/api/sessions');
    if (!sessions.some(s => s.id === tab.id && s.alive)) throw new Error('Claude tab is not alive');
    if (!captures.every(capture => fs.existsSync(capture))) continue;
    for (const [i, capture] of captures.entries()) {
      if (!fs.readFileSync(capture).equals(Buffer.from(options.prompt))) throw new Error(`Claude received a different prompt on ${flags[i]}`);
      if (fs.existsSync(capture + '.exported')) throw new Error(`Claude inherited CLAUDE_TERMINALS_PROMPT on ${flags[i]}`);
    }
    return;
  }
  throw new Error(`Claude did not capture a prompt on ${flags.join(' and ')}`);
}

(async () => {
  let ok = false;
  try {
    if (!await waitFor(() => api('GET', '/api/sessions').then(Array.isArray), 10000)) throw new Error('daemon did not start');
    const tab = await api('POST', '/api/open', { kind: 'bash', name: 'smoke' });
    if (!tab.id) throw new Error('open failed: ' + JSON.stringify(tab));
    let output = '';
    const marker = await waitFor(async () => {
      await api('POST', '/api/input/' + tab.id, { text: PROBE });
      await sleep(750);
      ({ output = '' } = await api('GET', '/api/output/' + tab.id + '?chars=20000'));
      return /CT_OK_42/.test(output) && /CT_TP=\w+\./.test(output);
    }, 15000);
    const [info] = (await api('GET', '/api/sessions')).filter(s => s.id === tab.id);
    if (!info || !info.alive) throw new Error('shell tab is not alive');
    if (!marker) throw new Error('shell did not run the command');
    // Claude Code treats TERM_PROGRAM=Apple_Terminal as Terminal.app and AppleScripts it, which launches Terminal.app.
    if (!/CT_TP=none\./.test(output)) throw new Error('tab inherited TERM_PROGRAM: ' + (output.match(/CT_TP=\w+\./) || [])[0]);
    // A background tab keeps its flag, so the UI can list it without taking focus; a normal tab has none.
    const bg = await api('POST', '/api/open', { kind: 'bash', name: 'smoke-bg', background: true });
    const listed = (await api('GET', '/api/sessions')).find(s => s.id === bg.id);
    if (bg.background !== true || !listed || listed.background !== true) throw new Error('background flag not kept: ' + JSON.stringify(listed));
    if (info.background) throw new Error('a normal tab was marked background');
    console.log('PASS: shell tab started and ran a command on ' + process.platform);
    if (shell.flavour === 'posix') {
      await checkLongPrompt();
      await checkResumePrompt();
    }
    ok = true;
  } catch (e) {
    console.error('FAIL: ' + e.message + '\n--- daemon log ---\n' + log);
  } finally {
    daemon.kill();
    await sleep(500);
    try { fs.rmSync(HOME, { recursive: true, force: true }); } catch {}
    process.exit(ok ? 0 : 1);
  }
})();
