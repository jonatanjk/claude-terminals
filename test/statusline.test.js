const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');
const { formatStatusLine, readStatusLineOptions } = require('../bin/ct-statusline');

process.env.TZ = 'UTC';
const now = new Date('2026-12-15T10:00:00Z');
const weeklyReset = Date.parse('2026-12-15T11:40:00Z') / 1000;
const hourlyReset = Date.parse('2026-12-15T14:05:00Z') / 1000;
const plain = line => line.replace(/\x1b\[\d+m/g, '');

function fixture(t) {
  const codexHome = fs.mkdtempSync(path.join(os.tmpdir(), 'ct-statusline-'));
  t.after(() => fs.rmSync(codexHome, { recursive: true, force: true }));
  const settingsPath = path.join(codexHome, 'settings.json');
  const sessions = path.join(codexHome, 'sessions', '2026', '12', '15');
  fs.mkdirSync(sessions, { recursive: true });

  function writeLog(name, modified, ...snapshots) {
    const file = path.join(sessions, name + '.jsonl');
    const lines = snapshots.map(rateLimits => typeof rateLimits === 'string' ? rateLimits : JSON.stringify({
      payload: { rate_limits: { limit_id: 'codex', ...rateLimits } },
    }));
    fs.writeFileSync(file, [...lines, '{"type":"event_msg"}', ''].join('\n'));
    fs.utimesSync(file, modified, modified);
  }

  return { writeLog, settingsPath, options: { now, codexHome, settingsPath } };
}

test('formats all segments in order using the newest log with a Codex snapshot', t => {
  const { writeLog, options } = fixture(t);
  const malformed = '{"limit_id":"codex","partial":';
  writeLog('newest', 3, malformed);
  writeLog('older', 1, {
    primary: { window_minutes: 300, used_percent: 8, resets_at: hourlyReset },
  });
  writeLog('latest-snapshot', 2, {
    primary: { window_minutes: 300, used_percent: 9, resets_at: hourlyReset },
  }, {
    primary: { window_minutes: 300, used_percent: 6, resets_at: hourlyReset },
    secondary: { window_minutes: 10080, used_percent: 3, resets_at: weeklyReset },
  }, malformed);
  const line = formatStatusLine({
    model: { display_name: 'FABLE' },
    context_window: { total_input_tokens: 111000, context_window_size: 600000 },
    rate_limits: {
      seven_day: { used_percentage: 75, resets_at: weeklyReset },
      five_hour: { used_percentage: 12, resets_at: hourlyReset },
    },
    cost: { total_cost_usd: 1.234 },
  }, readStatusLineOptions(options));
  assert.equal(plain(line), 'FABLE · 111k/600k (18%) · wk 75% ⟳Tue 11:40 · 5h 12% ⟳14:05 · cx wk 3% ⟳Tue 11:40 cx 5h 6% ⟳14:05 · $1.23');
  assert.ok(line.includes('\x1b[33mwk 75% ⟳Tue 11:40\x1b[0m'));
});

test('omits Codex usage when its home is missing', t => {
  const { options } = fixture(t);
  const line = formatStatusLine({ model: { display_name: 'Sonnet' } }, readStatusLineOptions({
    ...options, codexHome: path.join(options.codexHome, 'missing'),
  }));
  assert.equal(plain(line), 'Sonnet');
});

test('an expired Codex window shows zero usage', t => {
  const { writeLog, options } = fixture(t);
  writeLog('expired', 1, {
    primary: { window_minutes: 300, used_percent: 91, resets_at: now.getTime() / 1000 - 60 },
    secondary: null,
  });
  assert.equal(plain(formatStatusLine({}, readStatusLineOptions(options))), 'cx 5h 0% ⟳09:59');
});

test('uses the autoCompactWindow cap to calculate context usage and colour', t => {
  const { settingsPath, options } = fixture(t);
  fs.writeFileSync(settingsPath, '{"autoCompactWindow":350000}');
  const line = formatStatusLine({
    context_window: { total_input_tokens: 100000, context_window_size: 600000 },
  }, readStatusLineOptions(options));
  assert.equal(line, '\x1b[33m100k/350k (28%)\x1b[0m');
});

test('weekly usage at or above 100% is marked as extra usage', () => {
  for (const used_percentage of [100, 104]) {
    const line = formatStatusLine({ rate_limits: { seven_day: { used_percentage, resets_at: weeklyReset } } });
    assert.equal(line, `\x1b[31m⚠ EXTRA USAGE (wk ${used_percentage}% ⟳Tue 11:40)\x1b[0m`);
  }
});

test('the CLI formats stdin and exits successfully for both empty and populated payloads', t => {
  const { options } = fixture(t);
  const cases = [
    [{}, '\n'],
    [{ model: { display_name: 'Sonnet' }, cost: { total_cost_usd: 1.23 } }, 'Sonnet · $1.23\n'],
  ];
  for (const [payload, expected] of cases) {
    const result = spawnSync(process.execPath, [path.join(__dirname, '../bin/ct-statusline.js')], {
      env: { ...process.env, CODEX_HOME: options.codexHome },
      input: JSON.stringify(payload),
      encoding: 'utf8',
    });
    assert.equal(result.status, 0, result.stderr);
    assert.equal(plain(result.stdout), expected);
    assert.equal(result.stderr, '');
  }
});
