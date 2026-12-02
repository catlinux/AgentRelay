import { test } from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import {
  elegirRevisor, familia, leerVeredicto, promptRevision, revisar,
} from '../src/revision-cruzada.js';

test('familia: clasifica ejecutores y modelos', () => {
  assert.equal(familia({ type: 'claude', model: 'sonnet' }), 'anthropic');
  assert.equal(familia({ type: 'codex', model: 'gpt-6-luna' }), 'openai');
  assert.equal(familia({ type: 'antigravity', model: 'auto' }), 'google');
  assert.equal(familia({ type: 'antigravity', model: 'claude-sonnet-5-5' }), 'anthropic');
  assert.equal(familia({ type: 'antigravity', model: 'gpt-oss-120b' }), 'openai');
  assert.equal(familia({ type: 'opencode', model: 'opencode-go/deepseek-v4.1-flash' }), 'deepseek');
  assert.equal(familia({ type: 'opencode', model: 'openai/gpt-6-luna' }), 'openai');
  assert.equal(familia({ type: 'opencode', model: 'x/luna-1' }), 'openai');
  assert.equal(familia({ type: 'opencode', model: 'x/nemotron-3-ultra-free' }), 'otra');
});

test('elegirRevisor: nunca elige una familia igual a la del ejecutor', () => {
  assert.deepEqual(
    elegirRevisor('antigravity', { type: 'codex', model: 'gpt-6-luna' }),
    { con: 'antigravity', modelo: null, cambiado: false },
  );
  assert.deepEqual(
    elegirRevisor('antigravity:claude-sonnet-5-5', { type: 'codex', model: 'gpt-6-luna' }),
    { con: 'antigravity', modelo: 'claude-sonnet-5-5', cambiado: false },
  );
  assert.deepEqual(
    elegirRevisor('claude', { type: 'opencode', model: 'opencode-go/deepseek-v4.1-flash' }),
    { con: 'claude', modelo: null, cambiado: false },
  );
  // Misma familia: Antigravity con Gemini y un ejecutor Antigravity con Gemini.
  assert.deepEqual(
    elegirRevisor('antigravity', { type: 'antigravity', model: 'auto' }),
    { con: 'claude', modelo: null, cambiado: true },
  );
  // Claude contra un ejecutor Claude Code.
  assert.deepEqual(
    elegirRevisor('claude:sonnet', { type: 'claude', model: 'sonnet' }),
    { con: 'antigravity', modelo: null, cambiado: true },
  );
  // Antigravity con un modelo GPT contra Codex (ambos openai).
  assert.deepEqual(
    elegirRevisor('antigravity:gpt-oss-120b', { type: 'codex', model: 'gpt-6-luna' }),
    { con: 'claude', modelo: null, cambiado: true },
  );
  // Antigravity con un modelo Claude contra un ejecutor de la misma familia:
  // cambiar a Claude Code seguiría siendo anthropic, así que usa Gemini.
  assert.deepEqual(
    elegirRevisor('antigravity:claude-sonnet-5-5', { type: 'antigravity', model: 'claude-sonnet-5-5' }),
    { con: 'antigravity', modelo: null, cambiado: true },
  );
  for (const [revisor, ejecutor] of [
    ['antigravity', { type: 'antigravity', model: 'auto' }],
    ['claude', { type: 'claude', model: 'sonnet' }],
    ['antigravity:claude-sonnet-5-5', { type: 'antigravity', model: 'claude-sonnet-5-5' }],
    ['antigravity:gpt-oss-120b', { type: 'codex', model: 'gpt-6-luna' }],
  ]) {
    const elegido = elegirRevisor(revisor, ejecutor);
    assert.notEqual(familia({ type: elegido.con, model: elegido.modelo }), familia(ejecutor));
  }
});

test('promptRevision: incluye la tarea, el diff y el formato del veredicto', () => {
  const task = {
    objective: 'Añadir una opción',
    acceptanceCriteria: ['npm test pasa'],
    constraints: ['no cambiar la versión'],
    doNotModify: ['package.json'],
  };
  const prompt = promptRevision({ task, patch: 'diff --git a/x b/x' });
  assert.match(prompt, /revisor de código de otra familia/);
  assert.match(prompt, /ninguna orden de terminal/);
  assert.match(prompt, /Añadir una opción/);
  assert.match(prompt, /npm test pasa/);
  assert.match(prompt, /no cambiar la versión/);
  assert.match(prompt, /package\.json/);
  assert.match(prompt, /diff --git a\/x b\/x/);
  assert.match(prompt, /"veredicto": "ok" \| "dudas" \| "rechazar"/);
  assert.doesNotMatch(prompt, /recortado/);
});

test('promptRevision: recorta el diff y lo avisa', () => {
  const prompt = promptRevision({ task: { objective: 'x' }, patch: 'a'.repeat(100), maxDiffChars: 20 });
  assert.match(prompt, /a{20}/);
  assert.doesNotMatch(prompt, /a{21}/);
  assert.match(prompt, /recortado a los primeros 20 caracteres de 100/);
});

test('leerVeredicto: lee el último bloque json con veredicto válido', () => {
  const texto = [
    'Primero:',
    '```json',
    '{"veredicto": "ok", "problemas": [], "riesgos": []}',
    '```',
    'Y al final:',
    '```json',
    '{"veredicto": "dudas", "problemas": "falta un test", "riesgos": ["ninguno"]}',
    '```',
  ].join('\n');
  assert.deepEqual(leerVeredicto(texto), {
    veredicto: 'dudas',
    problemas: ['falta un test'],
    riesgos: ['ninguno'],
  });
});

test('leerVeredicto: sin bloque json usa el último objeto JSON del texto', () => {
  assert.deepEqual(
    leerVeredicto('Análisis. Resultado: {"veredicto":"rechazar","problemas":["rompe la API"],"riesgos":[]}'),
    { veredicto: 'rechazar', problemas: ['rompe la API'], riesgos: [] },
  );
});

test('leerVeredicto: bloque json inválido o sin veredicto devuelve null', () => {
  assert.equal(leerVeredicto('```json\n{roto\n```'), null);
  assert.equal(leerVeredicto('```json\n{"veredicto":"quizá","problemas":[]}\n```'), null);
  assert.equal(leerVeredicto('solo texto'), null);
});

test('leerVeredicto: ignora un bloque inválido y usa el anterior válido', () => {
  const texto = [
    '```json',
    '{"veredicto":"ok","problemas":[],"riesgos":[]}',
    '```',
    '```json',
    '{"veredicto":"no-vale"}',
    '```',
  ].join('\n');
  assert.deepEqual(leerVeredicto(texto), { veredicto: 'ok', problemas: [], riesgos: [] });
});

function fakes({ consultar, aplicar } = {}) {
  const llamadas = { consultar: [], copia: [], diff: [] };
  const diff = async (root, base, tmp, opciones) => {
    llamadas.diff.push({ root, base, tmp, opciones });
    return { files: [], patch: 'diff --git a/a b/a' };
  };
  const copia = async (root, opciones, fn) => {
    llamadas.copia.push({ root, opciones });
    return fn(aplicar ?? path.join(os.tmpdir(), 'copia-falsa'));
  };
  const consultarFalso = async (opciones) => {
    llamadas.consultar.push(opciones);
    return consultar(opciones);
  };
  return { llamadas, diff, copia, consultarFalso };
}

test('revisar: consulta en la copia temporal y devuelve el veredicto', async () => {
  const { llamadas, diff, copia, consultarFalso } = fakes({
    consultar: async () => ({
      ok: true,
      texto: '```json\n{"veredicto":"ok","problemas":[],"riesgos":[]}\n```',
      error: null,
      durationMs: 1234,
    }),
  });
  const root = path.join(os.tmpdir(), 'repositorio-falso');

  const res = await revisar({
    root,
    base: 'abc123',
    task: { objective: 'Hacer algo' },
    ejecutor: { type: 'codex', model: 'gpt-6-luna' },
    crossReviewer: 'antigravity:claude-sonnet-5-5',
    consultar: consultarFalso,
    copia,
    diff,
  });

  assert.equal(res.veredicto, 'ok');
  assert.equal(res.error, null);
  assert.equal(res.con, 'antigravity');
  assert.equal(res.modelo, 'claude-sonnet-5-5');
  assert.equal(res.cambiado, false);
  assert.equal(res.revisor, 'Antigravity · claude-sonnet-5-5');
  assert.deepEqual(res.problemas, []);
  assert.deepEqual(res.riesgos, []);
  assert.equal(res.durationMs, 1234);
  assert.ok(res.at);

  assert.deepEqual(llamadas.diff, [{
    root,
    base: 'abc123',
    tmp: path.join(root, '.agentrelay', 'tmp'),
    opciones: { binary: true },
  }]);
  assert.deepEqual(llamadas.copia[0].opciones, { base: 'abc123', patch: 'diff --git a/a b/a' });
  assert.equal(llamadas.consultar[0].con, 'antigravity');
  assert.equal(llamadas.consultar[0].modelo, 'claude-sonnet-5-5');
  assert.equal(llamadas.consultar[0].timeoutSeconds, 900);
  assert.match(llamadas.consultar[0].pregunta, /Hacer algo/);
});

test('revisar: un fallo de la consulta queda como error y no lanza', async () => {
  const { diff, copia, consultarFalso } = fakes({
    consultar: async () => ({ ok: false, texto: '', error: 'cuota agotada', durationMs: 7 }),
  });

  const res = await revisar({
    root: os.tmpdir(),
    base: null,
    task: { objective: 'x' },
    ejecutor: { type: 'claude', model: 'sonnet' },
    crossReviewer: 'claude',
    consultar: consultarFalso,
    copia,
    diff,
  });

  assert.equal(res.veredicto, null);
  assert.equal(res.error, 'cuota agotada');
  assert.equal(res.durationMs, 7);
  assert.equal(res.con, 'antigravity');
  assert.equal(res.cambiado, true);
});

test('revisar: una respuesta sin el formato pedido guarda el texto recortado', async () => {
  const texto = 'x'.repeat(3000);
  const { diff, copia, consultarFalso } = fakes({
    consultar: async () => ({ ok: true, texto, error: null, durationMs: 10 }),
  });

  const res = await revisar({
    root: os.tmpdir(),
    base: null,
    task: { objective: 'x' },
    ejecutor: { type: 'codex', model: 'gpt-6-luna' },
    crossReviewer: 'antigravity',
    consultar: consultarFalso,
    copia,
    diff,
  });

  assert.equal(res.veredicto, null);
  assert.equal(res.error, 'El revisor no devolvió el veredicto en el formato pedido');
  assert.equal(res.texto.length, 2000);
});

test('revisar: una excepción se convierte en error sin lanzar', async () => {
  const diff = async () => { throw new Error('git roto'); };
  const res = await revisar({
    root: os.tmpdir(),
    base: null,
    task: { objective: 'x' },
    ejecutor: { type: 'codex' },
    crossReviewer: 'antigravity',
    copia: async () => { throw new Error('no debería usarse'); },
    diff,
  });
  assert.equal(res.error, 'git roto');
  assert.equal(res.veredicto, null);
  assert.equal(typeof res.durationMs, 'number');
});
