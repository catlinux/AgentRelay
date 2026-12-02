// Preparación de Antigravity como orquestador en ~/.gemini/config:
// instrucciones globales (GEMINI.md), la skill agentrelay y el hook de SessionStart.

import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { MANAGED_MARK } from './claude-commands.js';
import { applyBlockToFile, blockStatus, GLOBAL_BLOCK_ANTIGRAVITY, removeBlockFromFile } from './instructions.js';

export function antigravityConfigDir(home = os.homedir()) {
  return path.join(home, '.gemini', 'config');
}

export function agentrelayHookCommand(platform = process.platform) {
  return platform === 'win32' ? 'agentrelay.cmd hook --antigravity' : 'agentrelay hook --antigravity';
}

function skillSource() {
  return fileURLToPath(new URL('../assets/antigravity/agentrelay/SKILL.md', import.meta.url));
}

function geminiFile(dir) { return path.join(dir, 'GEMINI.md'); }
function skillFile(dir) { return path.join(dir, 'skills', 'agentrelay', 'SKILL.md'); }
function hooksFile(dir) { return path.join(dir, 'hooks.json'); }

const normalize = (text) => text.replace(/\r\n/g, '\n');

function desiredHooks() {
  return { SessionStart: [{ type: 'command', command: agentrelayHookCommand(), timeout: 30 }] };
}

// Compara dos valores JSON sin depender del orden de sus claves.
function stableJson(value) {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(',')}]`;
  if (value && typeof value === 'object') {
    return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${stableJson(value[key])}`).join(',')}}`;
  }
  return JSON.stringify(value);
}

function readHooks(dir) {
  const file = hooksFile(dir);
  if (!existsSync(file)) return { file, missing: true };
  let hooks;
  try { hooks = JSON.parse(readFileSync(file, 'utf8')); } catch { return { file, invalid: true }; }
  if (!hooks || typeof hooks !== 'object' || Array.isArray(hooks)) return { file, invalid: true };
  return { file, hooks };
}

function writeHooks(file, hooks) {
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, `${JSON.stringify(hooks, null, 2)}\n`, 'utf8');
}

function skillState(dir) {
  const file = skillFile(dir);
  if (!existsSync(file)) return 'missing';
  const existing = readFileSync(file, 'utf8');
  if (!existing.includes(MANAGED_MARK)) return 'foreign';
  return normalize(existing) === normalize(readFileSync(skillSource(), 'utf8')) ? 'current' : 'outdated';
}

function hooksState(dir) {
  const parsed = readHooks(dir);
  if (parsed.invalid) return 'invalid';
  if (parsed.missing || !('agentrelay' in parsed.hooks)) return 'missing';
  return stableJson(parsed.hooks.agentrelay) === stableJson(desiredHooks()) ? 'current' : 'outdated';
}

/**
 * Estado de la preparación de Antigravity: 'current' (todo al día), 'missing'
 * (nada instalado), 'partial' (falta alguna parte) u 'outdated' (hay partes
 * desactualizadas o archivos ajenos que se conservan).
 */
export function antigravityStatus(dir = antigravityConfigDir()) {
  const gemini = blockStatus(geminiFile(dir), GLOBAL_BLOCK_ANTIGRAVITY);
  const states = [gemini === 'nofile' ? 'missing' : gemini, skillState(dir), hooksState(dir)];
  if (states.every((state) => state === 'current')) return 'current';
  if (states.every((state) => state === 'missing')) return 'missing';
  if (states.some((state) => ['outdated', 'foreign', 'invalid'].includes(state))) return 'outdated';
  return 'partial';
}

/** Instala las instrucciones, la skill y el hook de Antigravity; devuelve la acción de cada parte. */
export function installAntigravity(dir = antigravityConfigDir()) {
  const gemini = applyBlockToFile(geminiFile(dir), GLOBAL_BLOCK_ANTIGRAVITY).action;

  let skill;
  const skillPath = skillFile(dir);
  const source = readFileSync(skillSource(), 'utf8');
  if (existsSync(skillPath) && !readFileSync(skillPath, 'utf8').includes(MANAGED_MARK)) {
    skill = 'skipped';
  } else if (!existsSync(skillPath)) {
    mkdirSync(path.dirname(skillPath), { recursive: true });
    writeFileSync(skillPath, source, 'utf8');
    skill = 'created';
  } else if (normalize(readFileSync(skillPath, 'utf8')) === normalize(source)) {
    skill = 'unchanged';
  } else {
    writeFileSync(skillPath, source, 'utf8');
    skill = 'updated';
  }

  let hooks;
  const parsed = readHooks(dir);
  if (parsed.invalid) {
    hooks = 'skipped';
  } else {
    const settings = parsed.missing ? {} : parsed.hooks;
    if (parsed.missing || !('agentrelay' in settings)) {
      settings.agentrelay = desiredHooks();
      writeHooks(parsed.file, settings);
      hooks = parsed.missing ? 'created' : 'added';
    } else if (stableJson(settings.agentrelay) === stableJson(desiredHooks())) {
      hooks = 'unchanged';
    } else {
      settings.agentrelay = desiredHooks();
      writeHooks(parsed.file, settings);
      hooks = 'updated';
    }
  }

  return { gemini, skill, hooks };
}

/** Quita lo que instaló AgentRelay de Antigravity y conserva lo ajeno. */
export function removeAntigravity(dir = antigravityConfigDir()) {
  const gemini = removeBlockFromFile(geminiFile(dir)).action;

  let skill;
  const skillPath = skillFile(dir);
  if (!existsSync(skillPath)) skill = 'absent';
  else if (!readFileSync(skillPath, 'utf8').includes(MANAGED_MARK)) skill = 'skipped';
  else {
    rmSync(skillPath, { force: true });
    skill = 'removed';
  }

  let hooks;
  const parsed = readHooks(dir);
  if (parsed.invalid) hooks = 'skipped';
  else if (parsed.missing || !('agentrelay' in parsed.hooks)) hooks = 'absent';
  else {
    delete parsed.hooks.agentrelay;
    writeHooks(parsed.file, parsed.hooks);
    hooks = 'removed';
  }

  return { gemini, skill, hooks };
}
