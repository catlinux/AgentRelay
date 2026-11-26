import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { adaptador, estadoCuentas } from '../src/identidades.js';
import { crearCuenta } from '../src/cuentas.js';
import { quotaFile } from '../src/quota-state.js';

function hogar(t) {
  const home = mkdtempSync(path.join(os.tmpdir(), 'agentrelay-identidades-'));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  return home;
}

test('identidades: openai lista la principal y las extra como OpenAI 1..3', async (t) => {
  const home = hogar(t);
  const openai = adaptador('openai');
  assert.equal(openai.max, 3);
  assert.deepEqual(await openai.listar({ home }), [
    { id: 'principal', n: 1, etiqueta: 'OpenAI 1' },
  ]);

  crearCuenta('luna', 'cuenta-2', home);
  crearCuenta('luna', 'cuenta-3', home);
  assert.deepEqual(await openai.listar({ home }), [
    { id: 'principal', n: 1, etiqueta: 'OpenAI 1' },
    { id: 'cuenta-2', n: 2, etiqueta: 'OpenAI 2' },
    { id: 'cuenta-3', n: 3, etiqueta: 'OpenAI 3' },
  ]);
});

test('identidades: entorno y quotaId de openai son los de cada cuenta', (t) => {
  const home = hogar(t);
  const dir = crearCuenta('luna', 'trabajo', home);
  const openai = adaptador('openai');
  assert.deepEqual(openai.entorno('principal', { home }), {});
  assert.deepEqual(openai.entorno('trabajo', { home }), { CODEX_HOME: dir });
  assert.equal(openai.quotaId('principal'), 'codex:chatgpt');
  assert.equal(openai.quotaId('trabajo'), 'codex:chatgpt@trabajo');
});

test('identidades: leerLimites de openai consulta la cuenta con su CODEX_HOME', async (t) => {
  const home = hogar(t);
  const dir = crearCuenta('luna', 'trabajo', home);
  const llamadas = [];
  const leer = async (executor, opciones) => {
    llamadas.push({ executor, opciones });
    return { ok: true, email: 'trabajo@example.com', windows: [] };
  };
  const openai = adaptador('openai');

  const resultado = await openai.leerLimites('trabajo', { home, leer });
  assert.deepEqual(resultado, { ok: true, email: 'trabajo@example.com', windows: [] });
  assert.deepEqual(llamadas[0], { executor: { command: 'codex' }, opciones: { env: { CODEX_HOME: dir } } });

  const executor = { command: 'codex-propio' };
  await openai.leerLimites('principal', { home, executor, leer });
  assert.deepEqual(llamadas[1], { executor, opciones: { env: {} } });
});

test('identidades: opencode lista las credenciales y calcula su quotaId', async (t) => {
  const home = hogar(t);
  const executor = { type: 'opencode', command: 'opencode', model: 'opencode-go/deepseek-v4.1-flash' };
  const run = async () => ({
    code: 0,
    stdout: JSON.stringify([
      {
        id: 'opencode-go',
        connections: [
          { id: '2', type: 'credential', label: 'Go 2' },
          { id: '1', type: 'credential', label: 'Go' },
        ],
      },
    ]),
  });
  const opencode = adaptador('opencode');
  assert.equal(opencode.max, null);
  assert.deepEqual(await opencode.listar({ home, executor, run }), [
    { id: '1', n: 1, etiqueta: 'Go' },
    { id: '2', n: 2, etiqueta: 'Go 2' },
  ]);
  assert.deepEqual(opencode.entorno('1', { home }), {});
  assert.equal(opencode.quotaId('1', { executor }), 'opencode:opencode-go@1');
  assert.deepEqual(await opencode.listar({ home, executor: { model: 'sin-integracion' }, run }), []);
});

test('identidades: estadoCuentas refleja la cuota guardada sin consultarla en directo', async (t) => {
  const home = hogar(t);
  crearCuenta('luna', 'cuenta-2', home);
  const now = new Date('2026-11-26T10:00:00.000Z');
  const until = new Date('2026-11-27T10:00:00.000Z');
  writeFileSync(quotaFile(home), JSON.stringify({
    exhausted: {
      'codex:chatgpt@cuenta-2': { at: now.toISOString(), until: until.toISOString(), fuente: 'servidor' },
    },
    quotaLog: [],
  }));
  let lecturas = 0;
  const leer = async () => {
    lecturas += 1;
    return { ok: true, windows: [] };
  };

  const estados = await estadoCuentas('openai', { home, now, leer });
  assert.equal(lecturas, 0);
  assert.deepEqual(estados, [
    { id: 'principal', n: 1, etiqueta: 'OpenAI 1', quotaId: 'codex:chatgpt', estado: { state: 'available' } },
    { id: 'cuenta-2', n: 2, etiqueta: 'OpenAI 2', quotaId: 'codex:chatgpt@cuenta-2', estado: { state: 'exhausted', until, source: 'servidor' } },
  ]);
});

test('identidades: un proveedor desconocido lanza un error claro', () => {
  assert.throws(() => adaptador('x'), /Proveedor de cuentas desconocido: x/);
});
