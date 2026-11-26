import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { carpetaCuenta, crearCuenta, listarCuentas, quotaIdCuenta } from '../src/cuentas.js';
import { cmdCuenta } from '../src/cuenta-cmd.js';
import { run } from '../src/executors/codex.js';
import { readEvents } from '../src/events.js';
import { invalidarCuenta, prepararCuenta, rotarCuenta } from '../src/identidades.js';
import { startRun } from '../src/orchestrator.js';
import { pickEntry } from '../src/router.js';
import {
  clearCredentialInvalid, getQuotaState, lastQuotaEvent, loadQuota, markCredentialInvalid, markQuotaExhausted,
} from '../src/quota-state.js';
import { normalizeTask } from '../src/task.js';
import { runDir } from '../src/store.js';
import { baseTask, FAKE_CODEX, makeRepo, testConfig } from './helpers.js';

const ENV_KEYS = ['AGENTRELAY_HOME', 'CODEX_HOME', 'FAKE_CODEX_LOG', 'FAKE_CODEX_QUOTA_UNLESS_HOME', 'FAKE_CODEX_QUOTA_MESSAGE', 'FAKE_CODEX_LOGGED_IN'];
const ID = { 1: quotaIdCuenta('luna', 'principal'), 2: quotaIdCuenta('luna', 'cuenta-2'), 3: quotaIdCuenta('luna', 'cuenta-3') };

/** Home temporal con `cuentas` cuentas de ChatGPT (principal en CODEX_HOME y cuenta-2, cuenta-3 en AgentRelay). */
function contexto({ cuentas = 3 } = {}) {
  const root = mkdtempSync(path.join(os.tmpdir(), 'agentrelay-cuentas-openai-'));
  const previous = Object.fromEntries(ENV_KEYS.map((key) => [key, process.env[key]]));
  const home = path.join(root, 'home');
  const principal = path.join(root, 'codex-principal');
  const log = path.join(root, 'codex.log');
  mkdirSync(principal, { recursive: true });
  writeFileSync(log, '');
  process.env.AGENTRELAY_HOME = home;
  process.env.CODEX_HOME = principal;
  process.env.FAKE_CODEX_LOG = log;
  delete process.env.FAKE_CODEX_QUOTA_UNLESS_HOME;
  delete process.env.FAKE_CODEX_QUOTA_MESSAGE;
  for (let n = 2; n <= cuentas; n += 1) crearCuenta('luna', `cuenta-${n}`, home);
  const dir = { 1: principal, 2: carpetaCuenta('luna', 'cuenta-2', home), 3: carpetaCuenta('luna', 'cuenta-3', home) };
  return {
    root,
    home,
    dir,
    executor: { type: 'codex', command: [process.execPath, FAKE_CODEX], model: 'gpt-6-luna', timeoutSeconds: 10 },
    calls: () => readFileSync(log, 'utf8').trim().split(/\r?\n/).filter(Boolean).map((line) => JSON.parse(line)),
    cleanup: () => {
      for (const key of ENV_KEYS) {
        if (previous[key] === undefined) delete process.env[key];
        else process.env[key] = previous[key];
      }
      rmSync(root, { recursive: true, force: true });
    },
  };
}

const ventana = (usedPercent, resetAt) => ({ usedPercent, windowMinutes: 300, resetAt: resetAt?.toISOString() ?? null });
/** Lector de cuota simulado: responde según el CODEX_HOME de la cuenta y cuenta las llamadas. */
function lector(ctx, porCuenta) {
  const llamadas = [];
  const leer = async (_executor, { env }) => {
    const n = Object.keys(ctx.dir).find((k) => path.resolve(ctx.dir[k]) === path.resolve(env.CODEX_HOME ?? ctx.dir[1]));
    llamadas.push(Number(n));
    return porCuenta[n] ?? { ok: false, message: 'sin respuesta' };
  };
  return { leer, llamadas };
}

test('cuentas OpenAI: sin registros se usa la primera (OpenAI 1)', async () => {
  const ctx = contexto();
  try {
    const cuenta = await prepararCuenta(ctx.executor, { home: ctx.home });
    assert.deepEqual(
      { proveedor: cuenta.proveedor, id: cuenta.id, label: cuenta.label, total: cuenta.total },
      { proveedor: 'openai', id: 'principal', label: 'OpenAI 1', total: 3 },
    );
  } finally { ctx.cleanup(); }
});

test('cuentas OpenAI: una cuenta agotada no se consulta ni se usa antes de su fecha', async () => {
  const ctx = contexto();
  try {
    const now = new Date();
    markQuotaExhausted(ID[1], { home: ctx.home, now, resetAt: new Date(now.getTime() + 5 * 86_400_000) });
    const { leer, llamadas } = lector(ctx, {});
    const cuenta = await prepararCuenta(ctx.executor, { home: ctx.home, now, leer });
    assert.equal(cuenta.label, 'OpenAI 2');
    assert.deepEqual(llamadas, []);
  } finally { ctx.cleanup(); }
});

test('cuentas OpenAI: vencida la fecha, se confirma con el servidor; si sigue agotada se guarda la nueva fecha', async () => {
  const ctx = contexto();
  try {
    const now = new Date();
    markQuotaExhausted(ID[1], { home: ctx.home, now: new Date(now.getTime() - 3_600_000), unknownDelayMs: 60_000 });
    const nueva = new Date(now.getTime() + 2 * 86_400_000);
    const { leer, llamadas } = lector(ctx, { 1: { ok: true, windows: [ventana(100, nueva)] } });
    const cuenta = await prepararCuenta(ctx.executor, { home: ctx.home, now, leer });
    assert.equal(cuenta.label, 'OpenAI 2');
    assert.deepEqual(llamadas, [1]);
    const estado = getQuotaState(ID[1], { home: ctx.home, now });
    assert.equal(estado.state, 'exhausted');
    assert.equal(estado.source, 'servidor');
    assert.equal(estado.until.getTime(), nueva.getTime());
  } finally { ctx.cleanup(); }
});

test('cuentas OpenAI: vencida la fecha y con cuota según el servidor, se vuelve a la 1 y se restablece', async () => {
  const ctx = contexto();
  try {
    const now = new Date();
    markQuotaExhausted(ID[1], { home: ctx.home, now: new Date(now.getTime() - 3_600_000), unknownDelayMs: 60_000 });
    const { leer } = lector(ctx, { 1: { ok: true, windows: [ventana(40, new Date(now.getTime() + 3_600_000))] } });
    const cuenta = await prepararCuenta(ctx.executor, { home: ctx.home, now, leer });
    assert.equal(cuenta.label, 'OpenAI 1');
    assert.equal(lastQuotaEvent(loadQuota(ctx.home), ID[1]).event, 'restablecida');
  } finally { ctx.cleanup(); }
});

test('cuentas OpenAI: con las tres agotadas o con una sola cuenta no se elige ninguna', async () => {
  const ctx = contexto();
  try {
    const now = new Date();
    for (const id of Object.values(ID)) markQuotaExhausted(id, { home: ctx.home, now, resetAt: new Date(now.getTime() + 86_400_000) });
    assert.equal(await prepararCuenta(ctx.executor, { home: ctx.home, now }), null);
  } finally { ctx.cleanup(); }
  const sola = contexto({ cuentas: 1 });
  try {
    assert.equal(await prepararCuenta(sola.executor, { home: sola.home }), null);
  } finally { sola.cleanup(); }
});

test('cuentas OpenAI: al rotar se marca la cuenta con la fecha del servidor y se pasa a la siguiente', async () => {
  const ctx = contexto();
  try {
    const now = new Date();
    const reset = new Date(now.getTime() + 7 * 86_400_000);
    const { leer } = lector(ctx, { 1: { ok: true, windows: [ventana(100, reset), ventana(30, null)] } });
    const cambio = await rotarCuenta({ ...ctx.executor, account: 'principal' }, "You've hit your usage limit.", { home: ctx.home, now, leer });
    assert.deepEqual(cambio, { proveedor: 'openai', from: 'OpenAI 1', to: 'OpenAI 2', total: 3 });
    const registro = loadQuota(ctx.home).exhausted[ID[1]];
    assert.equal(registro.fuente, 'servidor');
    assert.equal(Date.parse(registro.until), reset.getTime());
  } finally { ctx.cleanup(); }
});

test('cuentas OpenAI: una sesión caducada marca la cuenta actual y pasa a la siguiente', async () => {
  const ctx = contexto();
  try {
    const resultado = await invalidarCuenta(ctx.executor, { home: ctx.home });
    assert.equal(resultado.label, 'OpenAI 1');
    assert.equal(resultado.motivo, 'sesión caducada');
    assert.equal(resultado.accion, 'agentrelay cuenta openai 1');
    assert.deepEqual(resultado.cambio, {
      proveedor: 'openai', from: 'OpenAI 1', to: 'OpenAI 2', total: 3, reason: 'credentials',
    });
    assert.equal(getQuotaState(ID[1], { home: ctx.home }).state, 'credential');
  } finally { ctx.cleanup(); }
});

test('cuentas OpenAI: con una sola cuenta la sesión caducada no marca nada', async () => {
  const ctx = contexto({ cuentas: 1 });
  try {
    const resultado = await invalidarCuenta(ctx.executor, { home: ctx.home });
    assert.equal(resultado.label, 'OpenAI 1');
    assert.equal(resultado.cambio, null);
    assert.deepEqual(loadQuota(ctx.home).exhausted, {});
  } finally { ctx.cleanup(); }
});

test('cuentas OpenAI: con forceApi no invalida ninguna cuenta', async () => {
  const ctx = contexto();
  try {
    assert.equal(await invalidarCuenta({ ...ctx.executor, forceApi: true }, { home: ctx.home }), null);
    assert.deepEqual(loadQuota(ctx.home).exhausted, {});
  } finally { ctx.cleanup(); }
});

test('cuentas OpenAI: clearCredentialInvalid borra la marca de credencial pero no un agotamiento de cuota', async () => {
  const ctx = contexto();
  try {
    const now = new Date();
    markCredentialInvalid(ID[1], { home: ctx.home, now, reason: 'sesión caducada' });
    assert.equal(getQuotaState(ID[1], { home: ctx.home, now }).state, 'credential');
    assert.equal(clearCredentialInvalid(ID[1], { home: ctx.home, now }), true);
    assert.equal(getQuotaState(ID[1], { home: ctx.home, now }).state, 'available');
    assert.equal(lastQuotaEvent(loadQuota(ctx.home), ID[1]).event, 'restablecida');

    markQuotaExhausted(ID[2], { home: ctx.home, now, resetAt: new Date(now.getTime() + 86_400_000) });
    assert.equal(clearCredentialInvalid(ID[2], { home: ctx.home, now }), false);
    assert.equal(getQuotaState(ID[2], { home: ctx.home, now }).state, 'exhausted');
  } finally { ctx.cleanup(); }
});

test('cuenta: una cuenta marcada como caducada vuelve a iniciar sesión y borra la marca', async () => {
  const ctx = contexto();
  try {
    writeFileSync(path.join(ctx.root, 'agentrelay.config.json'), JSON.stringify({ executor: ctx.executor }));
    writeFileSync(path.join(ctx.dir[1], 'fake-rate-limits.json'), JSON.stringify({ rateLimits: { primary: { usedPercent: 10, windowDurationMins: 300 } } }));
    const now = new Date();
    markCredentialInvalid(ID[1], { home: ctx.home, now });
    const salida = [];
    const errores = [];
    const code = await cmdCuenta(['openai', '1'], { cwd: ctx.root }, { out: (line) => salida.push(line), err: (line) => errores.push(line) });
    assert.equal(code, 0, errores.join('\n'));
    assert.deepEqual(ctx.calls(), [['login']]);
    assert.equal(getQuotaState(ID[1], { home: ctx.home, now }).state, 'available');
  } finally { ctx.cleanup(); }
});

test('cuenta quitar borra también la marca de credencial de la cuenta quitada', async () => {
  const ctx = contexto();
  try {
    writeFileSync(path.join(ctx.root, 'agentrelay.config.json'), JSON.stringify({ executor: ctx.executor }));
    const now = new Date();
    markCredentialInvalid(ID[2], { home: ctx.home, now, reason: 'sesión caducada' });
    const salida = [];
    const errores = [];
    const code = await cmdCuenta(['quitar', 'openai', '2'], { cwd: ctx.root }, { out: (line) => salida.push(line), err: (line) => errores.push(line) });
    assert.equal(code, 0, errores.join('\n'));
    assert.equal(getQuotaState(ID[2], { home: ctx.home, now }).state, 'available');
  } finally { ctx.cleanup(); }
});

test('codex: usa la carpeta de la cuenta elegida en executor.account', async () => {
  const ctx = contexto();
  try {
    process.env.FAKE_CODEX_QUOTA_UNLESS_HOME = ctx.dir[2];
    const result = await run({ executor: { ...ctx.executor, account: 'cuenta-2' }, cwd: ctx.root, promptFile: '.prompt.md' });
    assert.equal(result.ok, true);
    assert.equal(path.resolve(ctx.calls()[0].CODEX_HOME), path.resolve(ctx.dir[2]));
  } finally { ctx.cleanup(); }
});

test('codex: con otra cuenta con cuota no pasa a la API; con todas agotadas sí, y guarda la fecha del servidor', async () => {
  const ctx = contexto();
  try {
    mkdirSync(path.join(ctx.home, 'codex-api'), { recursive: true });
    writeFileSync(path.join(ctx.home, 'codex-api', 'auth.json'), '');
    process.env.FAKE_CODEX_QUOTA_UNLESS_HOME = path.join(ctx.home, 'codex-api');

    const primera = await run({ executor: { ...ctx.executor, account: 'principal' }, cwd: ctx.root, promptFile: '.prompt.md' });
    assert.equal(primera.ok, false);
    assert.equal(ctx.calls().length, 1);

    const now = new Date();
    markQuotaExhausted(ID[2], { home: ctx.home, now, resetAt: new Date(now.getTime() + 86_400_000) });
    markQuotaExhausted(ID[3], { home: ctx.home, now, resetAt: new Date(now.getTime() + 86_400_000) });
    const resetsAt = Math.floor(now.getTime() / 1000) + 4 * 86_400;
    writeFileSync(path.join(ctx.dir[1], 'fake-rate-limits.json'), JSON.stringify({
      rateLimits: { primary: { usedPercent: 100, windowDurationMins: 300, resetsAt } },
    }));
    const segunda = await run({ executor: { ...ctx.executor, account: 'principal' }, cwd: ctx.root, promptFile: '.prompt.md' });
    assert.equal(segunda.ok, true);
    assert.equal(segunda.billing, 'api');
    const registro = loadQuota(ctx.home).exhausted[ID[1]];
    assert.equal(registro.fuente, 'servidor');
    assert.equal(Date.parse(registro.until), resetsAt * 1000);
  } finally { ctx.cleanup(); }
});

test('enrutado: la entrada con varias cuentas vale mientras alguna tenga cuota', async () => {
  const entry = { key: 'codex:gpt-6-luna', quotaId: ID[1], quotaIds: [ID[1], ID[2]] };
  const conUna = await pickEntry([entry], { isAvailable: (id) => id === ID[2] });
  assert.equal(conUna.entry, entry);
  const ninguna = await pickEntry([entry], { isAvailable: () => false });
  assert.equal(ninguna.entry, null);
  assert.deepEqual(ninguna.skipped, [{ key: entry.key, reason: 'cuota agotada' }]);
});

test('orquestador: la cuenta activa sin sesión no bloquea si otra cuenta la tiene', async () => {
  const ctx = contexto();
  const repo = makeRepo();
  try {
    delete process.env.FAKE_CODEX_LOGGED_IN;
    // Codex simulado: con auth.json en su carpeta, `login status` da la sesión por buena.
    writeFileSync(path.join(ctx.dir[2], 'auth.json'), JSON.stringify({ fake: true }));
    const state = await startRun({
      root: repo.dir,
      task: normalizeTask(baseTask({ validation: [] })),
      config: testConfig({ executor: ctx.executor }),
    });
    assert.notEqual(state.status, 'failed');
    assert.equal(state.attempts[0].account, 'OpenAI 1');
  } finally {
    repo.cleanup();
    ctx.cleanup();
  }
});

test('orquestador: una sesión caducada marca la cuenta y la tarea sigue con la siguiente', async () => {
  const ctx = contexto();
  const repo = makeRepo();
  try {
    process.env.FAKE_CODEX_QUOTA_UNLESS_HOME = ctx.dir[2];
    process.env.FAKE_CODEX_QUOTA_MESSAGE = 'Your access token could not be refreshed because your refresh token was revoked. Please log out and sign in again.';
    process.env.FAKE_CODEX_LOGGED_IN = '1';
    const state = await startRun({
      root: repo.dir,
      task: normalizeTask(baseTask({ validation: [] })),
      config: testConfig({ executor: ctx.executor }),
    });
    assert.notEqual(state.status, 'failed');
    assert.deepEqual(state.attempts.map((a) => a.account), ['OpenAI 1', 'OpenAI 2']);
    assert.equal(state.attempts[1].ok, true);
    assert.equal(state.retriesUsed, 0);
    const now = new Date();
    assert.equal(getQuotaState(ID[1], { home: ctx.home, now }).state, 'credential');
    const eventos = readEvents(repo.dir, state.id);
    assert.deepEqual(
      eventos.filter((event) => event.type === 'account_invalid').map(({ label, motivo, accion }) => [label, motivo, accion]),
      [['OpenAI 1', 'sesión caducada', 'agentrelay cuenta openai 1']],
    );
    assert.deepEqual(
      eventos.filter((event) => event.type === 'account_switch').map(({ from, to, reason }) => [from, to, reason]),
      [['OpenAI 1', 'OpenAI 2', 'credentials']],
    );
    const informe = readFileSync(path.join(runDir(repo.dir, state.id), 'report.md'), 'utf8');
    assert.match(informe, /## Cuentas/);
    assert.match(informe, /OpenAI 1: sesión caducada → agentrelay cuenta openai 1/);
  } finally {
    repo.cleanup();
    ctx.cleanup();
  }
});

test('cuenta: la lista y el mensaje de "cuenta openai <número>" usan "OpenAI n" y no hablan de una cuenta en uso', async () => {
  const ctx = contexto();
  try {
    writeFileSync(path.join(ctx.root, 'agentrelay.config.json'), JSON.stringify({ executor: ctx.executor }));
    const correos = { 1: 'uno@example.com', 2: 'dos@example.com', 3: 'tres@example.com' };
    for (const [n, email] of Object.entries(correos)) {
      writeFileSync(path.join(ctx.dir[n], 'fake-rate-limits.json'), JSON.stringify({
        email,
        rateLimits: { primary: { usedPercent: 10, windowDurationMins: 300 } },
      }));
    }
    const salida = [];
    const errores = [];
    const out = (line) => salida.push(line);
    const err = (line) => errores.push(line);

    const code = await cmdCuenta([], { cwd: ctx.root }, { out, err });
    assert.equal(code, 0, errores.join('\n'));
    const texto = salida.join('\n');
    assert.match(texto, /Cuentas de ChatGPT \(OpenAI\)/);
    for (const [n, email] of Object.entries(correos)) assert.match(texto, new RegExp(`OpenAI ${n}  ${email}`));
    assert.match(texto, /Las tareas usan la primera cuenta disponible \(1 → 2 → 3\)\./);
    assert.match(texto, /Iniciar sesión:  agentrelay cuenta openai <número>/);
    assert.match(texto, /Añadir otra:     agentrelay cuenta nueva openai/);
    assert.match(texto, /Quitar:          agentrelay cuenta quitar openai <número>/);
    assert.doesNotMatch(texto, /●|en uso/);
    assert.deepEqual(ctx.calls(), []);

    salida.length = 0;
    const codeOpenai = await cmdCuenta(['openai'], { cwd: ctx.root }, { out, err });
    assert.equal(codeOpenai, 0, errores.join('\n'));
    assert.match(salida.join('\n'), /Iniciar sesión:  agentrelay cuenta openai <número>/);
    assert.deepEqual(ctx.calls(), []);

    salida.length = 0;
    const code2 = await cmdCuenta(['openai', '2'], { cwd: ctx.root }, { out, err });
    assert.equal(code2, 0, errores.join('\n'));
    assert.deepEqual(salida, [
      `✔ OpenAI 2: ${correos[2]} (queda 90 %). Las tareas usan la primera cuenta disponible (1 → 2 → 3).`,
    ]);
    assert.deepEqual(ctx.calls(), []);
  } finally { ctx.cleanup(); }
});

test('cuenta nueva: con tres cuentas avisa del máximo y no abre ningún inicio de sesión', async () => {
  const ctx = contexto();
  try {
    writeFileSync(path.join(ctx.root, 'agentrelay.config.json'), JSON.stringify({ executor: ctx.executor }));
    const salida = [];
    const errores = [];
    const code = await cmdCuenta(['nueva', 'openai'], { cwd: ctx.root }, { out: (line) => salida.push(line), err: (line) => errores.push(line) });
    assert.equal(code, 1);
    assert.match(errores.join('\n'), /Ya hay 3 cuentas de OpenAI/);
    assert.deepEqual(ctx.calls(), []);
  } finally { ctx.cleanup(); }
});

test('cuenta: las formas antiguas y un proveedor desconocido fallan sin tocar las cuentas ni iniciar sesión', async () => {
  const ctx = contexto();
  try {
    writeFileSync(path.join(ctx.root, 'agentrelay.config.json'), JSON.stringify({ executor: ctx.executor }));
    const antes = listarCuentas('luna', ctx.home);
    const casos = [
      { args: ['2'], comando: 'agentrelay cuenta openai 2' },
      { args: ['nueva'], comando: 'agentrelay cuenta nueva openai' },
      { args: ['nueva', 'luna'], comando: 'agentrelay cuenta nueva openai' },
      { args: ['quitar', '2'], comando: 'agentrelay cuenta quitar openai 2' },
    ];
    for (const { args, comando } of casos) {
      const salida = [];
      const errores = [];
      const code = await cmdCuenta(args, { cwd: ctx.root }, { out: (line) => salida.push(line), err: (line) => errores.push(line) });
      assert.equal(code, 1, `${args.join(' ')}: ${errores.join(' ')}`);
      assert.ok(errores.join('\n').includes(comando), `${args.join(' ')}: ${errores.join(' ')}`);
      assert.deepEqual(salida, []);
    }

    const errores = [];
    const code = await cmdCuenta(['nueva', 'opencode'], { cwd: ctx.root }, { out: () => {}, err: (line) => errores.push(line) });
    assert.equal(code, 1);
    assert.match(errores.join('\n'), /solo está openai/);
    assert.deepEqual(listarCuentas('luna', ctx.home), antes);
    assert.deepEqual(ctx.calls(), []);
  } finally { ctx.cleanup(); }
});

test('orquestador: agotadas la 1 y la 2, la tarea sigue con la 3 sin gastar reintentos', async () => {
  const ctx = contexto();
  const repo = makeRepo();
  try {
    process.env.FAKE_CODEX_QUOTA_UNLESS_HOME = ctx.dir[3];
    process.env.FAKE_CODEX_LOGGED_IN = '1';
    const state = await startRun({
      root: repo.dir,
      task: normalizeTask(baseTask({ validation: [] })),
      config: testConfig({ executor: ctx.executor }),
    });
    assert.notEqual(state.status, 'failed');
    assert.deepEqual(state.attempts.map((a) => a.account), ['OpenAI 1', 'OpenAI 2', 'OpenAI 3']);
    assert.equal(state.retriesUsed, 0);
    const cambios = readEvents(repo.dir, state.id).filter((event) => event.type === 'account_switch');
    assert.deepEqual(cambios.map(({ from, to }) => [from, to]), [['OpenAI 1', 'OpenAI 2'], ['OpenAI 2', 'OpenAI 3']]);
    const now = new Date();
    assert.equal(getQuotaState(ID[1], { home: ctx.home, now }).state, 'exhausted');
    assert.equal(getQuotaState(ID[2], { home: ctx.home, now }).state, 'exhausted');
    assert.equal(getQuotaState(ID[3], { home: ctx.home, now }).state, 'available');
  } finally {
    repo.cleanup();
    ctx.cleanup();
  }
});
