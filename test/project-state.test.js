import { execFileSync } from 'node:child_process';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { collectProjectState, renderProjectState, writeProjectState } from '../src/project-state.js';
import { PROJECT_BLOCK } from '../src/instructions.js';
import { crearCuenta, quotaIdCuenta } from '../src/cuentas.js';
import { anadirNota, soltarTurno, tomarTurno } from '../src/orquestador.js';
import { markCredentialInvalid, markQuotaExhausted } from '../src/quota-state.js';
import { createRunDir, ensureWorkspace, saveState } from '../src/store.js';
import { git, makeRepo } from './helpers.js';

const BIN = fileURLToPath(new URL('../bin/agentrelay.js', import.meta.url));

function run(args, cwd, home) {
  return spawnSync(process.execPath, [BIN, ...args], {
    cwd, encoding: 'utf8',
    env: { ...process.env, AGENTRELAY_HOME: home, AGENTRELAY_NO_MIGRATE: '1' },
  });
}

function addRun(root, id, status, objective = `Objetivo ${id}`) {
  ensureWorkspace(root);
  createRunDir(root, id);
  saveState(root, {
    id, status, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), pid: process.pid,
    task: { title: objective, objective }, attempts: [{ n: 1 }],
  });
}

test('collectProjectState resume git, configuración, instrucciones, ejecuciones y TODO', async () => {
  const repo = makeRepo();
  const originalHome = process.env.AGENTRELAY_HOME;
  process.env.AGENTRELAY_HOME = path.join(repo.dir, 'home');
  try {
    writeFileSync(path.join(repo.dir, 'AGENTS.md'), PROJECT_BLOCK);
    writeFileSync(path.join(repo.dir, 'CLAUDE.md'), '@AGENTS.md\n');
    writeFileSync(path.join(repo.dir, 'TODO.md'), '- [x] Hecho\n- [ ] Pendiente uno\n- [ ] Pendiente dos\n');
    addRun(repo.dir, 'a', 'awaiting_review', 'Revisar esto');
    addRun(repo.dir, 'b', 'completed');
    const state = await collectProjectState(repo.dir, { now: new Date('2026-10-02T12:00:00Z') });
    assert.equal(state.name, path.basename(repo.dir));
    assert.equal(state.git.clean, false);
    assert.equal(state.git.pendingCount, 3);
    assert.equal(state.git.lastCommits[0].subject, 'init');
    assert.equal(state.executor.type, 'codex');
    assert.equal(state.executor.model, 'gpt-6-luna');
    assert.equal(state.instructions.claude, 'importa AGENTS.md');
    assert.deepEqual(state.runs.awaitingReview, ['a']);
    assert.equal(state.runs.total, 2);
    assert.equal(state.runs.recent[0].objective, 'Objetivo b');
    assert.deepEqual(state.todo, ['Pendiente uno', 'Pendiente dos']);
    assert.match(renderProjectState(state), /## Últimas ejecuciones[\s\S]*## Últimos commits[\s\S]*## Pendiente \(TODO.md\)[\s\S]*## Qué hacer ahora/);
    const written = await writeProjectState(repo.dir, { now: new Date('2026-10-02T12:00:00Z') });
    assert.equal(written, path.join(repo.dir, '.agentrelay', 'ESTADO.md'));
    assert.ok(existsSync(written));
    assert.match(readFileSync(written, 'utf8'), /^# Estado de /);
  } finally {
    if (originalHome === undefined) delete process.env.AGENTRELAY_HOME;
    else process.env.AGENTRELAY_HOME = originalHome;
    repo.cleanup();
  }
});

test('collectProjectState aplica las recomendaciones en orden de prioridad', async () => {
  const repo = makeRepo();
  const fresh = () => collectProjectState(repo.dir, { now: new Date() });
  try {
    writeFileSync(path.join(repo.dir, 'AGENTS.md'), PROJECT_BLOCK);
    writeFileSync(path.join(repo.dir, 'CLAUDE.md'), '@AGENTS.md\n');
    addRun(repo.dir, 'review', 'awaiting_review');
    assert.match((await fresh()).next[0], /Revisa la ejecución review/);
    rmSync(path.join(repo.dir, '.agentrelay'), { recursive: true, force: true });
    addRun(repo.dir, 'stopped', 'interrupted');
    addRun(repo.dir, 'active', 'running');
    assert.match((await fresh()).next[0], /Recupera con agentrelay recover stopped/);
    rmSync(path.join(repo.dir, '.agentrelay'), { recursive: true, force: true });
    addRun(repo.dir, 'active', 'running');
    assert.match((await fresh()).next[0], /sigue con agentrelay watch/);
    rmSync(path.join(repo.dir, '.agentrelay'), { recursive: true, force: true });
    rmSync(path.join(repo.dir, 'AGENTS.md'));
    rmSync(path.join(repo.dir, 'CLAUDE.md'));
    writeFileSync(path.join(repo.dir, 'dirty.txt'), 'dirty');
    assert.match((await fresh()).next[0], /Hay 1 cambios sin confirmar/);
    rmSync(path.join(repo.dir, 'dirty.txt'));
    assert.equal((await fresh()).next[0], 'Ejecuta agentrelay init');
    writeFileSync(path.join(repo.dir, 'AGENTS.md'), PROJECT_BLOCK);
    assert.match((await fresh()).next[0], /Hay 1 cambios sin confirmar/);
    writeFileSync(path.join(repo.dir, 'CLAUDE.md'), '@AGENTS.md');
    execFileSync('git', ['add', 'AGENTS.md', 'CLAUDE.md'], { cwd: repo.dir });
    execFileSync('git', ['commit', '-q', '-m', 'instrucciones'], { cwd: repo.dir });
    assert.match((await fresh()).next[0], /Todo en orden/);
  } finally { repo.cleanup(); }
});

test('status --json imprime JSON y status rechaza carpetas fuera de git', () => {
  const repo = makeRepo();
  const temp = mkdtempSync(path.join(os.tmpdir(), 'agentrelay-status-'));
  const home = path.join(temp, 'home');
  try {
    const json = run(['status', '--json'], repo.dir, home);
    assert.equal(json.status, 0, json.stderr);
    assert.equal(JSON.parse(json.stdout).name, path.basename(repo.dir));
    assert.deepEqual(JSON.parse(json.stdout).openaiAccounts, [{ n: 1, label: 'OpenAI 1', state: 'available', text: 'Disponible' }]);
    const md = run(['status'], repo.dir, home);
    assert.equal(md.status, 0, md.stderr);
    assert.match(md.stdout, /^# Estado de /);
    const outside = run(['status'], temp, home);
    assert.equal(outside.status, 1);
    assert.match(outside.stderr, /no es un repositorio git/);
  } finally {
    repo.cleanup();
    rmSync(temp, { recursive: true, force: true });
  }
});

test('collectProjectState prefiere la sección «Ahora» del TODO.md y, sin ella, usa todo el archivo', async () => {
  const repo = makeRepo();
  try {
    writeFileSync(path.join(repo.dir, 'TODO.md'), '# TODO\n\n- [ ] Antiguo\n\n## Ahora\n\n- [ ] Lo de ahora\n- [x] Hecho\n\n## Más adelante\n\n- [ ] Lejano\n');
    assert.deepEqual((await collectProjectState(repo.dir, { now: new Date() })).todo, ['Lo de ahora']);
    writeFileSync(path.join(repo.dir, 'TODO.md'), '# TODO\n\n- [ ] Uno\n- [ ] Dos\n');
    assert.deepEqual((await collectProjectState(repo.dir, { now: new Date() })).todo, ['Uno', 'Dos']);
  } finally { repo.cleanup(); }
});

test('collectProjectState y ESTADO.md muestran el estado guardado de cada cuenta de OpenAI', async () => {
  const repo = makeRepo();
  const originalHome = process.env.AGENTRELAY_HOME;
  const home = path.join(repo.dir, 'home');
  process.env.AGENTRELAY_HOME = home;
  try {
    crearCuenta('luna', 'cuenta-2', home);
    crearCuenta('luna', 'cuenta-3', home);
    const now = new Date(2026, 10, 26, 10, 0);
    markQuotaExhausted(quotaIdCuenta('luna', 'cuenta-2'), { home, now, resetAt: new Date(2026, 10, 27, 18, 30) });
    markQuotaExhausted(quotaIdCuenta('luna', 'cuenta-3'), { home, now });
    const state = await collectProjectState(repo.dir, { now });
    assert.deepEqual(state.openaiAccounts, [
      { n: 1, label: 'OpenAI 1', state: 'available', text: 'Disponible' },
      { n: 2, label: 'OpenAI 2', state: 'exhausted', text: 'No disponible hasta 27-11-2026 18:30' },
      { n: 3, label: 'OpenAI 3', state: 'unknown', text: 'No disponible; se vuelve a comprobar a las 10:10 (sin fecha de recuperación conocida)' },
    ]);
    assert.match(
      renderProjectState(state),
      /## Resumen[\s\S]*## Cuentas de OpenAI\n\n- OpenAI 1: Disponible\n- OpenAI 2: No disponible hasta 27-11-2026 18:30\n- OpenAI 3: No disponible; se vuelve a comprobar a las 10:10 \(sin fecha de recuperación conocida\)\n\n## Últimas ejecuciones/,
    );
    markCredentialInvalid(quotaIdCuenta('luna', 'cuenta-2'), { home, now });
    const conCredencial = await collectProjectState(repo.dir, { now });
    assert.equal(conCredencial.openaiAccounts[1].state, 'credential');
    assert.equal(conCredencial.openaiAccounts[1].text, 'Sesión caducada → agentrelay cuenta openai 2');
    const written = await writeProjectState(repo.dir, { now });
    assert.match(readFileSync(written, 'utf8'), /## Cuentas de OpenAI\n\n- OpenAI 1: Disponible\n- OpenAI 2: Sesión caducada → agentrelay cuenta openai 2/);
  } finally {
    if (originalHome === undefined) delete process.env.AGENTRELAY_HOME;
    else process.env.AGENTRELAY_HOME = originalHome;
    repo.cleanup();
  }
});

test('collectProjectState y ESTADO.md muestran el turno y el registro de orquestadores', async () => {
  const repo = makeRepo();
  const originalHome = process.env.AGENTRELAY_HOME;
  process.env.AGENTRELAY_HOME = path.join(repo.dir, 'home');
  try {
    const now = new Date(2026, 10, 26, 11, 0);
    const vacio = await collectProjectState(repo.dir, { now });
    assert.equal(vacio.turno, null);
    assert.deepEqual(vacio.notas, []);
    assert.match(renderProjectState(vacio), /## Turno\n\nNadie tiene el turno\.\n\n## Registro de orquestadores\n\nSin notas\. Deja una con agentrelay nota "…"\.\n/);

    tomarTurno(repo.dir, 'claude-code', { now: new Date(2026, 10, 26, 10, 0) });
    anadirNota(repo.dir, 'Revisa el PR #12', { orquestador: 'antigravity', now: new Date(2026, 10, 26, 10, 5) });
    anadirNota(repo.dir, 'Tests en verde', { orquestador: 'claude-code', now: new Date(2026, 10, 26, 10, 30) });
    const state = await collectProjectState(repo.dir, { now });
    assert.equal(state.turno.orquestador, 'claude-code');
    assert.equal(state.notas.length, 2);
    assert.match(
      renderProjectState(state),
      /## Turno\n\nClaude Code desde 26-11 10:00\n\n## Registro de orquestadores\n\n26-11 10:05 · Antigravity: Revisa el PR #12\n26-11 10:30 · Claude Code: Tests en verde\n/,
    );

    const written = await writeProjectState(repo.dir, { now });
    assert.match(readFileSync(written, 'utf8'), /## Turno\n\nClaude Code desde 26-11 10:00/);
    soltarTurno(repo.dir);
    assert.match(renderProjectState(await collectProjectState(repo.dir, { now })), /## Turno\n\nNadie tiene el turno\./);
  } finally {
    if (originalHome === undefined) delete process.env.AGENTRELAY_HOME;
    else process.env.AGENTRELAY_HOME = originalHome;
    repo.cleanup();
  }
});

test('collectProjectState muestra solo «OpenAI 1» con Codex y omite el bloque sin Codex', async () => {
  const repo = makeRepo();
  const originalHome = process.env.AGENTRELAY_HOME;
  process.env.AGENTRELAY_HOME = path.join(repo.dir, 'home');
  try {
    const conCodex = await collectProjectState(repo.dir, { now: new Date() });
    assert.deepEqual(conCodex.openaiAccounts, [{ n: 1, label: 'OpenAI 1', state: 'available', text: 'Disponible' }]);
    assert.match(renderProjectState(conCodex), /## Cuentas de OpenAI\n\n- OpenAI 1: Disponible\n\n## Últimas ejecuciones/);
    writeFileSync(path.join(repo.dir, 'agentrelay.config.json'), '{\n  "executor": { "type": "opencode" },\n  "routing": { "mode": "off" }\n}\n');
    const sinCodex = await collectProjectState(repo.dir, { now: new Date() });
    assert.deepEqual(sinCodex.openaiAccounts, []);
    assert.doesNotMatch(renderProjectState(sinCodex), /Cuentas de OpenAI/);
    writeFileSync(path.join(repo.dir, 'agentrelay.config.json'), '{\n  "executor": { "type": "opencode" },\n  "routing": { "mode": "auto" }\n}\n');
    const conEnrutado = await collectProjectState(repo.dir, { now: new Date() });
    assert.equal(conEnrutado.openaiAccounts.length, 1);
  } finally {
    if (originalHome === undefined) delete process.env.AGENTRELAY_HOME;
    else process.env.AGENTRELAY_HOME = originalHome;
    repo.cleanup();
  }
});
