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

function claudeCmd(m, resume, flavour = 'posix') {
  const extra = m.args ? ' ' + m.args : '';
  const isPs = flavour === 'powershell';
  const start = `claude --session-id ${m.claudeSessionId}${extra}`;
  if (resume) {
    const resumeCmd = `claude --resume ${m.claudeSessionId}${extra}`;
    return isPs ? `${resumeCmd}; if (-not $?) { ${start} }` : `${resumeCmd} || ${start}`;
  }
  if (!m.prompt) return start;
  return isPs
    ? `$ctPrompt = $env:${CLAUDE_PROMPT_ENV}; Remove-Item Env:${CLAUDE_PROMPT_ENV}; ${start} $ctPrompt`
    : `ct_prompt="$${CLAUDE_PROMPT_ENV}"; unset ${CLAUDE_PROMPT_ENV}; ${start} "$ct_prompt"`;
}

module.exports = { pickShell, claudeCmd, CLAUDE_PROMPT_ENV };
