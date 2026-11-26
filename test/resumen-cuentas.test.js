import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { crearCuenta, quotaIdCuenta } from '../src/cuentas.js';
import { getQuotaState, markQuotaExhausted } from '../src/quota-state.js';
import { resumenCuentas } from '../src/resumen-cuentas.js';
import { baseTask, FAKE_CODEX, makeRepo } from './helpers.js';

const CLI = fileURLToPath(new URL('../bin/agentrelay.js', import.meta.url));
const config = { executor: { type: 'codex', command: 'codex' }, routing: { mode: 'off' } };
const now = new Date(2026, 10, 26, 10, 0);
const manana = new Date(2026, 10, 27, 10, 0);
const renovacion = new Date(2026, 11, 23, 9, 15);

function carpeta() {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'agentrelay-resumen-'));
  return { dir, cleanup: () => rmSync(dir, { recursive: true, force: true }) };
}

const conCuota = async () => ({ ok: true, windows: [{ usedPercent: 10, resetAt: renovacion.toISOString() }] });

test('resumen: sale en la primera tarea del día y vuelve al día siguiente', async () => {
  const home = carpeta();
  try {
    const primero = await resumenCuentas({ config, home: home.dir, now, leer: conCuota });
    assert.equal(primero[0], 'Cuentas de OpenAI (primera tarea de hoy):');
    assert.match(primero[1], /^OpenAI 1: Disponible · queda 90 % · se renueva /);
    assert.equal(primero.at(-1), 'Orquestador: muestra este estado al usuario.');
    assert.equal(await resumenCuentas({ config, home: home.dir, now, leer: conCuota }), null);
    assert.ok(await resumenCuentas({ config, home: home.dir, now: manana, leer: conCuota }));
  } finally { home.cleanup(); }
});

test('resumen: no consulta una cuenta no disponible, registra la agotada y avisa de la que falla', async () => {
  const home = carpeta();
  try {
    crearCuenta('luna', 'cuenta-2', home.dir);
    crearCuenta('luna', 'cuenta-3', home.dir);
    markQuotaExhausted(quotaIdCuenta('luna', 'principal'), { home: home.dir, now, resetAt: renovacion });
    const consultadas = [];
    const leer = async (_executor, { env }) => {
      consultadas.push(path.basename(env.CODEX_HOME));
      return env.CODEX_HOME.endsWith('cuenta-2')
        ? { ok: true, windows: [{ usedPercent: 100, resetAt: renovacion.toISOString() }] }
        : { ok: false, message: 'sin sesión' };
    };
    const lineas = await resumenCuentas({ config, home: home.dir, now, leer });
    assert.deepEqual(consultadas.sort(), ['cuenta-2', 'cuenta-3']);
    assert.deepEqual(lineas.slice(1, -1), [
      'OpenAI 1: No disponible hasta 23-12-2026 09:15',
      'OpenAI 2: No disponible hasta 23-12-2026 09:15',
      'OpenAI 3: no se ha podido consultar (sin sesión o sin respuesta) → agentrelay cuenta openai 3',
    ]);
    assert.equal(getQuotaState(quotaIdCuenta('luna', 'cuenta-2'), { home: home.dir, now }).state, 'exhausted');
  } finally { home.cleanup(); }
});

test('resumen: sin Codex configurado y con una sola cuenta no hay resumen', async () => {
  const home = carpeta();
  try {
    const ajeno = { executor: { type: 'opencode' }, routing: { mode: 'off' } };
    assert.equal(await resumenCuentas({ config: ajeno, home: home.dir, now, leer: conCuota }), null);
  } finally { home.cleanup(); }
});

test('run --json: el resumen va por stderr solo en la primera ejecución y stdout sigue siendo JSON', () => {
  const ctx = carpeta();
  const repo = makeRepo();
  try {
    const codexHome = path.join(ctx.dir, 'codex');
    mkdirSync(codexHome);
    writeFileSync(path.join(codexHome, 'fake-rate-limits.json'), JSON.stringify({ rateLimits: { primary: { usedPercent: 10, windowDurationMins: 300 } } }));
    const configFile = path.join(ctx.dir, 'config.json');
    writeFileSync(configFile, JSON.stringify({ executor: { type: 'codex', command: [process.execPath, FAKE_CODEX], model: 'gpt-6-luna', timeoutSeconds: 30 } }));
    const taskFile = path.join(ctx.dir, 'task.json');
    writeFileSync(taskFile, JSON.stringify(baseTask()));
    const ejecutar = () => spawnSync(process.execPath, [CLI, 'run', taskFile, '--json', '--allow-dirty', '--config', configFile], {
      cwd: repo.dir,
      encoding: 'utf8',
      env: { ...process.env, AGENTRELAY_HOME: path.join(ctx.dir, 'home'), CODEX_HOME: codexHome, FAKE_CODEX_LOGGED_IN: '1' },
    });

    const primera = ejecutar();
    assert.doesNotThrow(() => JSON.parse(primera.stdout), primera.stderr);
    assert.match(primera.stderr, /Cuentas de OpenAI \(primera tarea de hoy\):\r?\nOpenAI 1: Disponible · queda 90 %/);
    const segunda = ejecutar();
    assert.doesNotThrow(() => JSON.parse(segunda.stdout), segunda.stderr);
    assert.doesNotMatch(segunda.stderr, /primera tarea de hoy/);
  } finally {
    repo.cleanup();
    ctx.cleanup();
  }
});
