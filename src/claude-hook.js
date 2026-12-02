import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const MATCHER = 'Edit|Write|MultiEdit';

export function hookCommand(platform = process.platform) {
  return platform === 'win32' ? 'agentrelay.cmd hook' : 'agentrelay hook';
}

function parseSettings(claudeDir) {
  const file = path.join(claudeDir, 'settings.json');
  if (!existsSync(file)) return { file, settings: {}, newline: '\n', exists: false };
  const text = readFileSync(file, 'utf8');
  let settings;
  try { settings = JSON.parse(text); } catch { return { file, invalid: true }; }
  if (!settings || typeof settings !== 'object' || Array.isArray(settings)) return { file, invalid: true };
  return { file, settings, newline: text.includes('\r\n') ? '\r\n' : '\n', exists: true };
}

function isAgentRelay(entry) {
  if (!entry || typeof entry !== 'object' || !Array.isArray(entry.hooks)) return false;
  return entry.hooks.some((hook) => typeof hook?.command === 'string'
    && /^(?:agentrelay|agentrelay\.cmd)(?:\s+.*)?\s+hook$/.test(hook.command));
}

function desiredEntry(platform) {
  return { matcher: MATCHER, hooks: [{ type: 'command', command: hookCommand(platform) }] };
}

// El SessionStart no lleva matcher: se ejecuta al abrir la sesión.
function desiredSessionStartEntry(platform) {
  return { hooks: [{ type: 'command', command: hookCommand(platform) }] };
}

function matchesCommand(entry, matcher) {
  return entry.matcher === matcher && Array.isArray(entry.hooks) && entry.hooks.length === 1
    && entry.hooks[0]?.type === 'command' && [hookCommand('win32'), hookCommand('linux')].includes(entry.hooks[0]?.command);
}

export function hookStatus(claudeDir) {
  const parsed = parseSettings(claudeDir);
  if (parsed.invalid) return 'invalid';
  const hooks = parsed.settings.hooks;
  if (!hooks || typeof hooks !== 'object' || Array.isArray(hooks)) return 'missing';
  const pre = Array.isArray(hooks.PreToolUse) ? hooks.PreToolUse.find(isAgentRelay) : null;
  const session = Array.isArray(hooks.SessionStart) ? hooks.SessionStart.find(isAgentRelay) : null;
  if (!pre && !session) return 'missing';
  return pre && session && matchesCommand(pre, MATCHER) && matchesCommand(session, undefined) ? 'current' : 'outdated';
}

function writeSettings(parsed) {
  mkdirSync(path.dirname(parsed.file), { recursive: true });
  writeFileSync(parsed.file, `${JSON.stringify(parsed.settings, null, 2).replace(/\n/g, parsed.newline)}${parsed.newline}`, 'utf8');
}

export function installHook(claudeDir) {
  const parsed = parseSettings(claudeDir);
  if (parsed.invalid) return { action: 'skipped', reason: 'settings.json no contiene JSON válido; no se ha modificado.' };
  const hadFile = parsed.exists;
  parsed.settings.hooks ??= {};
  if (!parsed.settings.hooks || typeof parsed.settings.hooks !== 'object' || Array.isArray(parsed.settings.hooks)) {
    return { action: 'skipped', reason: 'La clave hooks de settings.json no es un objeto; no se ha modificado.' };
  }
  const hooks = parsed.settings.hooks;
  for (const name of ['PreToolUse', 'SessionStart']) {
    hooks[name] ??= [];
    if (!Array.isArray(hooks[name])) return { action: 'skipped', reason: `La clave hooks.${name} de settings.json no es una lista; no se ha modificado.` };
  }
  let added = false;
  let changed = false;
  for (const [name, desired] of [
    ['PreToolUse', desiredEntry(process.platform)],
    ['SessionStart', desiredSessionStartEntry(process.platform)],
  ]) {
    const entries = hooks[name];
    const index = entries.findIndex(isAgentRelay);
    if (index >= 0) {
      if (JSON.stringify(entries[index]) === JSON.stringify(desired)) continue;
      entries[index] = desired;
    } else {
      entries.push(desired);
      added = true;
    }
    changed = true;
  }
  if (!changed) return { action: 'unchanged' };
  writeSettings(parsed);
  if (added) return { action: hadFile ? 'added' : 'created' };
  return { action: 'updated' };
}

export function removeHook(claudeDir) {
  const parsed = parseSettings(claudeDir);
  if (parsed.invalid) return { removed: false };
  const hooks = parsed.settings.hooks;
  if (!hooks || typeof hooks !== 'object' || Array.isArray(hooks)) return { removed: false };
  let removed = false;
  for (const name of ['PreToolUse', 'SessionStart']) {
    const entries = hooks[name];
    if (!Array.isArray(entries)) continue;
    const remaining = entries.filter((entry) => !isAgentRelay(entry));
    if (remaining.length === entries.length) continue;
    removed = true;
    if (remaining.length) hooks[name] = remaining;
    else delete hooks[name];
  }
  if (!removed) return { removed: false };
  if (Object.keys(hooks).length === 0) delete parsed.settings.hooks;
  writeSettings(parsed);
  return { removed: true };
}
