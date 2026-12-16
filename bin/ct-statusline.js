const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const DIM = 2, RED = 31, GREEN = 32, AMBER = 33;
const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const colour = (text, code) => `\x1b[${code}m${text}\x1b[0m`;

function formatStatusLine(payload, { now, autoCompactWindow, codexRateLimits } = {}) {
  const model = payload?.model?.display_name;
  const cost = payload?.cost?.total_cost_usd;
  return [
    typeof model === 'string' && model && colour(model, /fable/i.test(model) ? AMBER : DIM),
    formatContext(payload?.context_window, autoCompactWindow),
    formatClaudeLimit(payload?.rate_limits?.seven_day, 'wk'),
    formatClaudeLimit(payload?.rate_limits?.five_hour, '5h'),
    formatCodex(codexRateLimits, now),
    Number.isFinite(cost) && colour(`$${cost.toFixed(2)}`, DIM),
  ].filter(Boolean).join(colour(' · ', DIM));
}

function formatContext(context, cap) {
  const { total_input_tokens: used, context_window_size: size } = context ?? {};
  if (!Number.isFinite(used) || !Number.isFinite(size) || size <= 0) return '';
  const ceiling = Number.isFinite(cap) && cap > 0 ? Math.min(size, cap) : size;
  const left = ceiling - used;
  const code = left > 250000 ? GREEN : left >= 150000 ? AMBER : RED;
  return colour(`${Math.floor(used / 1000)}k/${Math.floor(ceiling / 1000)}k (${Math.floor(used * 100 / ceiling)}%)`, code);
}

function formatReset(seconds, label) {
  if (!Number.isFinite(seconds)) return '';
  const date = new Date(seconds * 1000);
  if (Number.isNaN(date.getTime())) return '';
  const hours = String(date.getHours()).padStart(2, '0');
  const minutes = String(date.getMinutes()).padStart(2, '0');
  const weekday = label === '5h' ? '' : WEEKDAYS[date.getDay()] + ' ';
  return `⟳${weekday}${hours}:${minutes}`;
}

function usageColour(used) {
  if (used >= 90) return RED;
  return used >= 75 ? AMBER : GREEN;
}

function formatClaudeLimit(window, label) {
  const used = window?.used_percentage;
  const reset = formatReset(window?.resets_at, label);
  if (!Number.isFinite(used) || !reset) return '';
  const text = `${label} ${Math.round(used)}% ${reset}`;
  if (label === '5h') return colour(text, DIM);
  return colour(used >= 100 ? `⚠ EXTRA USAGE (${text})` : text, usageColour(used));
}

function formatCodex(limits, now) {
  return [limits?.primary, limits?.secondary]
    .filter(window => Number.isFinite(window?.window_minutes) && Number.isFinite(window.used_percent))
    .sort((a, b) => b.window_minutes - a.window_minutes)
    .map(({ window_minutes: minutes, resets_at: seconds, used_percent: percent }) => {
      const label = minutes === 300 ? '5h' : minutes === 10080 ? 'wk' : `${minutes}m`;
      const reset = formatReset(seconds, label);
      if (!reset) return '';
      const used = seconds * 1000 < now ? 0 : percent;
      return colour(`cx ${label} ${Math.round(used)}% ${reset}`, usageColour(used));
    }).filter(Boolean).join(' ');
}

function readStatusLineOptions({
  now = new Date(),
  codexHome = process.env.CODEX_HOME || path.join(os.homedir(), '.codex'),
  settingsPath = path.join(os.homedir(), '.claude', 'settings.json'),
} = {}) {
  return {
    now,
    autoCompactWindow: parseJson(readText(settingsPath))?.autoCompactWindow,
    codexRateLimits: findCodexRateLimits(path.join(codexHome, 'sessions')),
  };
}

function findCodexRateLimits(sessions) {
  const logs = listSessionLogs(sessions, 3).sort((a, b) => b.modified - a.modified);
  const marker = '"limit_id":"codex"';
  for (const { file } of logs.slice(0, 20)) {
    const text = readText(file);
    if (!text) continue;
    for (let before = text.length; before > 0;) {
      const match = text.lastIndexOf(marker, before - 1);
      if (match < 0) break;
      const start = text.lastIndexOf('\n', match) + 1;
      const end = text.indexOf('\n', match);
      const line = text.slice(start, end === -1 ? text.length : end);
      const limits = parseJson(line)?.payload?.rate_limits;
      if (limits) return limits;
      before = start;
    }
  }
}

function listSessionLogs(directory, depth) {
  let entries;
  try { entries = fs.readdirSync(directory, { withFileTypes: true }); } catch { return []; }
  if (depth > 0) {
    return entries.filter(entry => entry.isDirectory())
      .flatMap(entry => listSessionLogs(path.join(directory, entry.name), depth - 1));
  }

  const logs = [];
  for (const entry of entries) {
    if (!entry.isFile() || !entry.name.endsWith('.jsonl')) continue;
    const file = path.join(directory, entry.name);
    try { logs.push({ file, modified: fs.statSync(file).mtimeMs }); } catch {}
  }
  return logs;
}

function readText(file) {
  try { return fs.readFileSync(file, 'utf8'); } catch { return undefined; }
}

function parseJson(text) {
  if (text === undefined) return undefined;
  try { return JSON.parse(text); } catch { return undefined; }
}

module.exports = { formatStatusLine, readStatusLineOptions };

if (require.main === module) {
  const payload = parseJson(readText(0));
  console.log(formatStatusLine(payload, readStatusLineOptions()));
}
