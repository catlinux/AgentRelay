// Tests de la preparación de Antigravity como orquestador, sin tocar ~/.gemini.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  agentrelayHookCommand, antigravityConfigDir, antigravityStatus, installAntigravity, removeAntigravity,
} from '../src/antigravity-setup.js';
import { GLOBAL_BLOCK_ANTIGRAVITY } from '../src/instructions.js';
import { FAKE_OPENCODE } from './helpers.js';

const BIN = fileURLToPath(new URL('../bin/agentrelay.js', import.meta.url));
const temp = () => mkdtempSync(path.join(os.tmpdir(), 'agentrelay-antigravity-'));

function run(args, dir) {
  return spawnSync(process.execPath, [BIN, ...args], {
    cwd: dir,
    encoding: 'utf8',
    env: {
      ...process.env,
      AGENTRELAY_HOME: path.join(dir, 'agentrelay-home'),
      AGENTRELAY_NO_MIGRATE: '1',
    },
  });
}

test('antigravityConfigDir apunta a ~/.gemini/config', () => {
  assert.equal(antigravityConfigDir(path.join('C:', 'Users', 'alguien')), path.join('C:', 'Users', 'alguien', '.gemini', 'config'));
});

test('installAntigravity crea los tres archivos y es idempotente', () => {
  const dir = temp();
  try {
    assert.equal(antigravityStatus(dir), 'missing');
    assert.deepEqual(installAntigravity(dir), { gemini: 'created', skill: 'created', hooks: 'created' });
    assert.equal(readFileSync(path.join(dir, 'GEMINI.md'), 'utf8'), GLOBAL_BLOCK_ANTIGRAVITY + '\n');
    assert.ok(existsSync(path.join(dir, 'skills', 'agentrelay', 'SKILL.md')));
    const hooks = JSON.parse(readFileSync(path.join(dir, 'hooks.json'), 'utf8'));
    assert.deepEqual(hooks.agentrelay, { SessionStart: [{ type: 'command', command: agentrelayHookCommand(), timeout: 30 }] });
    assert.equal(antigravityStatus(dir), 'current');

    assert.deepEqual(installAntigravity(dir), { gemini: 'unchanged', skill: 'unchanged', hooks: 'unchanged' });
    assert.equal(antigravityStatus(dir), 'current');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('installAntigravity conserva las demás claves de hooks.json', () => {
  const dir = temp();
  try {
    const ajeno = { SessionStart: [{ type: 'command', command: 'otra-herramienta' }] };
    writeFileSync(path.join(dir, 'hooks.json'), JSON.stringify({ otro: ajeno }, null, 2) + '\n');
    assert.equal(installAntigravity(dir).hooks, 'added');
    const hooks = JSON.parse(readFileSync(path.join(dir, 'hooks.json'), 'utf8'));
    assert.deepEqual(hooks.otro, ajeno);
    assert.ok(hooks.agentrelay);
    assert.match(readFileSync(path.join(dir, 'hooks.json'), 'utf8'), /^  "otro": \{/m);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('installAntigravity respeta una skill ajena', () => {
  const dir = temp();
  try {
    const skill = path.join(dir, 'skills', 'agentrelay', 'SKILL.md');
    mkdirSync(path.dirname(skill), { recursive: true });
    writeFileSync(skill, '---\nname: propia\n---\nMía\n');
    const summary = installAntigravity(dir);
    assert.equal(summary.skill, 'skipped');
    assert.equal(readFileSync(skill, 'utf8'), '---\nname: propia\n---\nMía\n');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('installAntigravity no toca un hooks.json inválido', () => {
  const dir = temp();
  try {
    const file = path.join(dir, 'hooks.json');
    writeFileSync(file, '{ roto');
    const summary = installAntigravity(dir);
    assert.equal(summary.hooks, 'skipped');
    assert.equal(readFileSync(file, 'utf8'), '{ roto');
    // Las otras dos partes sí se instalan.
    assert.ok(existsSync(path.join(dir, 'GEMINI.md')));
    assert.ok(existsSync(path.join(dir, 'skills', 'agentrelay', 'SKILL.md')));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('removeAntigravity quita lo instalado y conserva lo ajeno', () => {
  const dir = temp();
  try {
    installAntigravity(dir);
    writeFileSync(path.join(dir, 'hooks.json'), JSON.stringify({ otro: { SessionStart: [] }, agentrelay: { SessionStart: [{ type: 'command', command: agentrelayHookCommand(), timeout: 30 }] } }, null, 2) + '\n');
    assert.deepEqual(removeAntigravity(dir), { gemini: 'removed', skill: 'removed', hooks: 'removed' });
    assert.equal(existsSync(path.join(dir, 'GEMINI.md')), false);
    assert.equal(existsSync(path.join(dir, 'skills', 'agentrelay', 'SKILL.md')), false);
    const hooks = JSON.parse(readFileSync(path.join(dir, 'hooks.json'), 'utf8'));
    assert.equal(hooks.agentrelay, undefined);
    assert.ok(hooks.otro);
    assert.equal(antigravityStatus(dir), 'missing');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('removeAntigravity deja {} si hooks.json solo tenía su clave y respeta una skill ajena', () => {
  const dir = temp();
  try {
    writeFileSync(path.join(dir, 'hooks.json'), JSON.stringify({ agentrelay: { SessionStart: [] } }) + '\n');
    const skill = path.join(dir, 'skills', 'agentrelay', 'SKILL.md');
    mkdirSync(path.dirname(skill), { recursive: true });
    writeFileSync(skill, 'propia\n');
    const summary = removeAntigravity(dir);
    assert.equal(summary.skill, 'skipped');
    assert.equal(readFileSync(skill, 'utf8'), 'propia\n');
    assert.equal(readFileSync(path.join(dir, 'hooks.json'), 'utf8'), '{}\n');
    assert.equal(summary.gemini, 'absent');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('setup --antigravity --yes con --antigravity-dir instala y --uninstall lo quita', () => {
  const dir = temp();
  try {
    const r1 = run(['setup', '--antigravity', '--yes', '--antigravity-dir', dir], dir);
    assert.equal(r1.status, 0, r1.stderr);
    assert.match(r1.stdout, /GEMINI\.md: creado/);
    assert.match(r1.stdout, /SKILL\.md: creado/);
    assert.match(r1.stdout, /hooks\.json: creado/);
    assert.ok(existsSync(path.join(dir, 'GEMINI.md')));
    assert.ok(existsSync(path.join(dir, 'skills', 'agentrelay', 'SKILL.md')));

    const r2 = run(['setup', '--antigravity', '--yes', '--antigravity-dir', dir], dir);
    assert.equal(r2.status, 0, r2.stderr);
    assert.match(r2.stdout, /GEMINI\.md: sin cambios/);
    assert.match(r2.stdout, /SKILL\.md: sin cambios/);
    assert.match(r2.stdout, /hooks\.json: sin cambios/);

    const r3 = run(['setup', '--antigravity', '--uninstall', '--yes', '--antigravity-dir', dir], dir);
    assert.equal(r3.status, 0, r3.stderr);
    assert.match(r3.stdout, /GEMINI\.md: eliminado/);
    assert.equal(existsSync(path.join(dir, 'GEMINI.md')), false);
    assert.equal(existsSync(path.join(dir, 'skills', 'agentrelay', 'SKILL.md')), false);
    assert.equal(readFileSync(path.join(dir, 'hooks.json'), 'utf8'), '{}\n');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('doctor informa del estado de Antigravity cuando agy está instalado', () => {
  const dir = temp();
  try {
    spawnSync('git', ['init', '-q'], { cwd: dir });
    writeFileSync(path.join(dir, 'agentrelay.config.json'), JSON.stringify({
      executor: { type: 'opencode', command: [process.execPath, FAKE_OPENCODE], model: 'fake-model' },
    }));
    const fakePath = path.join(dir, 'fakepath');
    mkdirSync(fakePath, { recursive: true });
    writeFileSync(path.join(fakePath, process.platform === 'win32' ? 'agy.exe' : 'agy'), '');
    const env = {
      ...process.env,
      PATH: `${fakePath}${path.delimiter}${process.env.PATH || ''}`,
      AGENTRELAY_HOME: path.join(dir, 'home'),
      AGENTRELAY_EXECUTORS_DIR: path.join(dir, 'executors'),
      AGENTRELAY_NO_MIGRATE: '1',
    };
    const doctor = () => spawnSync(process.execPath, [BIN, 'doctor', '--claude-dir', path.join(dir, 'claude'), '--antigravity-dir', path.join(dir, 'antigravity')], {
      cwd: dir, encoding: 'utf8', env,
    });

    const missing = doctor();
    assert.match(`${missing.stdout}${missing.stderr}`, /Antigravity como orquestador: no preparado \(opcional: agentrelay setup --antigravity\)/);

    const installed = spawnSync(process.execPath, [BIN, 'setup', '--antigravity', '--yes', '--antigravity-dir', path.join(dir, 'antigravity')], { cwd: dir, encoding: 'utf8', env });
    assert.equal(installed.status, 0, installed.stderr);
    const current = doctor();
    assert.match(current.stdout, /Antigravity como orquestador: al día/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
