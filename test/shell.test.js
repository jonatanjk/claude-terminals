// Unit tests for shell selection and Claude start-up commands. Run with `npm test`.
const assert = require('assert');
const { pickShell, claudeCmd } = require('../shell');

const none = () => false;
const only = (...paths) => p => paths.includes(p);
const GIT_BASH = 'C:/Program Files/Git/bin/bash.exe';

// Windows with Git for Windows: Git Bash, as before.
assert.deepStrictEqual(pickShell({ platform: 'win32', env: {}, exists: only(GIT_BASH) }),
  { file: GIT_BASH, args: ['-l', '-i'], flavour: 'posix', label: 'Git Bash' });

// Windows without Git for Windows: PowerShell 7 if present, else Windows PowerShell.
assert.deepStrictEqual(pickShell({ platform: 'win32', env: {}, exists: none, onPath: n => n === 'pwsh.exe' }),
  { file: 'pwsh.exe', args: ['-NoLogo'], flavour: 'powershell', label: 'PowerShell' });
assert.deepStrictEqual(pickShell({ platform: 'win32', env: {}, exists: none, onPath: () => false }),
  { file: 'powershell.exe', args: ['-NoLogo'], flavour: 'powershell', label: 'PowerShell' });

// macOS/Linux: the login shell.
assert.deepStrictEqual(pickShell({ platform: 'darwin', env: { SHELL: '/bin/zsh' }, exists: none }),
  { file: '/bin/zsh', args: ['-l', '-i'], flavour: 'posix', label: 'shell' });

// Override: a PowerShell override gets PowerShell arguments, anything else POSIX ones.
assert.strictEqual(pickShell({ platform: 'win32', env: { CLAUDE_TERMINALS_BASH: 'C:/x/pwsh.exe' }, exists: none }).flavour, 'powershell');
assert.deepStrictEqual(pickShell({ platform: 'win32', env: { CLAUDE_TERMINALS_BASH: 'D:/git/bin/bash.exe' }, exists: none }).args, ['-l', '-i']);

const m = { claudeSessionId: 'abc', prompt: "it's" };
const withoutPrompt = { claudeSessionId: 'abc' };
const withArgs = { ...m, args: '--verbose' };
const macSettings = "/Users/Test User's/data/statusline-settings.json";
const posixSettingsArg = `--settings '/Users/Test User'"'"'s/data/statusline-settings.json'`;
assert.strictEqual(claudeCmd(m, false, 'posix', macSettings),
  `ct_prompt="$CLAUDE_TERMINALS_PROMPT"; unset CLAUDE_TERMINALS_PROMPT; claude --session-id abc ${posixSettingsArg} "$ct_prompt"`);
assert.strictEqual(claudeCmd(withArgs, true, 'posix', macSettings),
  `ct_prompt="$CLAUDE_TERMINALS_PROMPT"; unset CLAUDE_TERMINALS_PROMPT; claude --resume abc ${posixSettingsArg} --verbose "$ct_prompt" || claude --session-id abc ${posixSettingsArg} --verbose "$ct_prompt"`);
assert.strictEqual(claudeCmd(withoutPrompt, true, 'posix', macSettings),
  `claude --resume abc ${posixSettingsArg} || claude --session-id abc ${posixSettingsArg}`);
assert.strictEqual(claudeCmd(withoutPrompt, false, 'posix', macSettings),
  `claude --session-id abc ${posixSettingsArg}`);
assert.strictEqual(claudeCmd({ ...withoutPrompt, args: '--' }, false, 'posix', macSettings),
  `claude --session-id abc ${posixSettingsArg} --`);
assert.strictEqual(claudeCmd(withoutPrompt, true), 'claude --resume abc || claude --session-id abc');

// Windows PowerShell 5.1 has no pipeline chain operators.
const windowsSettings = String.raw`C:\Users\Test User's\data\statusline-settings.json`;
const psSettingsArg = String.raw`--settings 'C:\Users\Test User''s\data\statusline-settings.json'`;
assert.strictEqual(claudeCmd(m, false, 'powershell', windowsSettings),
  `$ctPrompt = $env:CLAUDE_TERMINALS_PROMPT; Remove-Item Env:CLAUDE_TERMINALS_PROMPT; claude --session-id abc ${psSettingsArg} $ctPrompt`);
assert.strictEqual(claudeCmd(withArgs, true, 'powershell', windowsSettings),
  `$ctPrompt = $env:CLAUDE_TERMINALS_PROMPT; Remove-Item Env:CLAUDE_TERMINALS_PROMPT; claude --resume abc ${psSettingsArg} --verbose $ctPrompt; if (-not $?) { claude --session-id abc ${psSettingsArg} --verbose $ctPrompt }`);
assert.strictEqual(claudeCmd(withoutPrompt, true, 'powershell', windowsSettings),
  `claude --resume abc ${psSettingsArg}; if (-not $?) { claude --session-id abc ${psSettingsArg} }`);
assert.strictEqual(claudeCmd(withoutPrompt, false, 'powershell', 'C:/Test \u2018\u2019\u201a\u201b/statusline-settings.json'),
  "claude --session-id abc --settings 'C:/Test \u2018\u2018\u2019\u2019\u201a\u201a\u201b\u201b/statusline-settings.json'");

console.log('PASS: shell selection and Claude commands');
