// Which shell each tab runs, and how to start Claude Code in it.
const fs = require('fs'), path = require('path');

const GIT_BASH = 'C:/Program Files/Git/bin/bash.exe';
const POSIX_ARGS = ['-l', '-i'], PS_ARGS = ['-NoLogo'];
const CLAUDE_PROMPT_ENV = 'CLAUDE_TERMINALS_PROMPT';

function onPathDefault(name) {
  return (process.env.PATH || '').split(path.delimiter).some(d => d && fs.existsSync(path.join(d, name)));
}

// Windows: Git Bash, else PowerShell 7, else Windows PowerShell. macOS/Linux: the login shell.
// CLAUDE_TERMINALS_BASH overrides either; a pwsh/powershell override is started as PowerShell.
function pickShell({ platform = process.platform, env = process.env, exists = fs.existsSync, onPath = onPathDefault } = {}) {
  const ps = file => ({ file, args: PS_ARGS, flavour: 'powershell', label: 'PowerShell' });
  const posix = (file, label) => ({ file, args: POSIX_ARGS, flavour: 'posix', label });
  const override = env.CLAUDE_TERMINALS_BASH;
  if (override) return /(^|[\\/])(pwsh|powershell)(\.exe)?$/i.test(override) ? ps(override) : posix(override, 'shell');
  if (platform !== 'win32') return posix(env.SHELL || '/bin/zsh', 'shell');
  if (exists(GIT_BASH)) return posix(GIT_BASH, 'Git Bash');
  return ps(onPath('pwsh.exe') ? 'pwsh.exe' : 'powershell.exe');
}

function quote(value, flavour) {
  const escaped = flavour === 'powershell'
    ? value.replace(/['\u2018-\u201b]/g, mark => mark + mark)
    : value.replace(/'/g, "'\"'\"'");
  return "'" + escaped + "'";
}

function claudeCmd(m, resume, flavour = 'posix', settingsPath) {
  const extra = m.args ? ' ' + m.args : '';
  const isPs = flavour === 'powershell';
  const promptArg = m.prompt ? (isPs ? ' $ctPrompt' : ' "$ct_prompt"') : '';
  const settings = settingsPath ? ` --settings ${quote(settingsPath, flavour)}` : '';
  const sessionArgs = `${m.claudeSessionId}${settings}${extra}${promptArg}`;
  const prefix = !m.prompt ? '' : isPs
    ? `$ctPrompt = $env:${CLAUDE_PROMPT_ENV}; Remove-Item Env:${CLAUDE_PROMPT_ENV}; `
    : `ct_prompt="$${CLAUDE_PROMPT_ENV}"; unset ${CLAUDE_PROMPT_ENV}; `;
  const start = `claude --session-id ${sessionArgs}`;
  if (!resume) return prefix + start;
  const resumeCmd = `claude --resume ${sessionArgs}`;
  return isPs ? `${prefix}${resumeCmd}; if (-not $?) { ${start} }` : `${prefix}${resumeCmd} || ${start}`;
}

module.exports = { pickShell, claudeCmd, CLAUDE_PROMPT_ENV };
