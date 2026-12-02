import { test } from 'node:test';
import assert from 'node:assert/strict';
import { appendFileSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  ORQUESTADORES, anadirNota, comprobarTurno, detectarOrquestador, leerNotas, leerTurno,
  nombreOrquestador, registrarActividad, resumenRelevo, soltarTurno, tomarTurno,
} from '../src/orquestador.js';

function carpeta(t) {
  const root = mkdtempSync(path.join(os.tmpdir(), 'agentrelay-orquestador-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  return root;
}

const notasFile = (root) => path.join(root, '.agentrelay', 'notas.jsonl');
const turnoFile = (root) => path.join(root, '.agentrelay', 'turno.json');

test('orquestador: catálogo de nombres y nombres desconocidos', () => {
  assert.deepEqual(ORQUESTADORES, {
    'claude-code': 'Claude Code',
    antigravity: 'Antigravity',
    terminal: 'terminal',
  });
  assert.equal(nombreOrquestador('claude-code'), 'Claude Code');
  assert.equal(nombreOrquestador('antigravity'), 'Antigravity');
  assert.equal(nombreOrquestador('openai-codex'), 'openai-codex');
});

test('orquestador: detectar por variable, con Antigravity antes que Claude Code', () => {
  assert.equal(detectarOrquestador({}), 'terminal');
  assert.equal(detectarOrquestador({ AGENTRELAY_ORQUESTADOR: '  Antigravity ' }), 'antigravity');
  assert.equal(detectarOrquestador({ AGENTRELAY_ORQUESTADOR: '   ', ANTIGRAVITY_AGENT: '1' }), 'antigravity');
  assert.equal(detectarOrquestador({ ANTIGRAVITY_AGENT: '1' }), 'antigravity');
  assert.equal(detectarOrquestador({ CLAUDECODE: '1' }), 'claude-code');
  assert.equal(detectarOrquestador({ CLAUDECODE: '0' }), 'terminal');
  assert.equal(detectarOrquestador({ ANTIGRAVITY_AGENT: '1', CLAUDECODE: '1' }), 'antigravity');
  assert.equal(detectarOrquestador({ AGENTRELAY_ORQUESTADOR: 'terminal', ANTIGRAVITY_AGENT: '1' }), 'terminal');
});

test('orquestador: las notas se añaden limpias y se leen en orden con límite', (t) => {
  const root = carpeta(t);
  assert.deepEqual(leerNotas(root), []);

  const now = new Date('2026-12-02T10:00:00Z');
  const nota = anadirNota(root, '  Primera nota  ', { orquestador: 'claude-code', now });
  assert.deepEqual(nota, { at: now.toISOString(), orquestador: 'claude-code', texto: 'Primera nota' });
  assert.throws(() => anadirNota(root, '   ', { orquestador: 'claude-code' }), /La nota está vacía/);

  for (let i = 2; i <= 12; i += 1) {
    anadirNota(root, `Nota ${i}`, { orquestador: i % 2 ? 'claude-code' : 'antigravity', now: new Date(now.getTime() + i * 1000) });
  }
  const ultimas = leerNotas(root, { limite: 3 });
  assert.deepEqual(ultimas.map((item) => item.texto), ['Nota 10', 'Nota 11', 'Nota 12']);
  assert.equal(leerNotas(root).length, 10);
  assert.equal(leerNotas(root)[0].texto, 'Nota 3');
  assert.deepEqual(leerNotas(root, { limite: 0 }), []);
});

test('orquestador: leerNotas ignora líneas que no son JSON válido', (t) => {
  const root = carpeta(t);
  anadirNota(root, 'Válida', { orquestador: 'antigravity', now: new Date('2026-12-02T10:00:00Z') });
  appendFileSync(notasFile(root), 'esto no es json\n\n{"at":"2026-12-02T11:00:00.000Z","orquestador":"claude-code","texto":"Otra"}\n', 'utf8');
  const notas = leerNotas(root);
  assert.deepEqual(notas.map((item) => item.texto), ['Válida', 'Otra']);
});

test('orquestador: tomar, leer y soltar el turno', (t) => {
  const root = carpeta(t);
  assert.equal(leerTurno(root), null);

  const now = new Date('2026-12-02T10:00:00Z');
  const turno = tomarTurno(root, 'claude-code', { now });
  assert.deepEqual(turno, { orquestador: 'claude-code', desde: now.toISOString(), actividad: now.toISOString() });
  assert.deepEqual(leerTurno(root), turno);

  soltarTurno(root);
  assert.equal(leerTurno(root), null);
  soltarTurno(root);

  writeFileSync(turnoFile(root), '{ roto', 'utf8');
  assert.equal(leerTurno(root), null);
});

test('orquestador: registrarActividad no toca el turno de terminal ni roba el ajeno', (t) => {
  const root = carpeta(t);
  const t1 = new Date('2026-12-02T10:00:00Z');

  assert.equal(registrarActividad(root, 'terminal', { now: t1 }), null);
  assert.equal(leerTurno(root), null);

  assert.deepEqual(registrarActividad(root, 'claude-code', { now: t1 }), {
    orquestador: 'claude-code', desde: t1.toISOString(), actividad: t1.toISOString(),
  });

  const t2 = new Date('2026-12-02T10:15:00Z');
  assert.deepEqual(registrarActividad(root, 'claude-code', { now: t2 }), {
    orquestador: 'claude-code', desde: t1.toISOString(), actividad: t2.toISOString(),
  });

  const t3 = new Date('2026-12-02T11:00:00Z');
  const ajeno = registrarActividad(root, 'antigravity', { now: t3 });
  assert.equal(ajeno.orquestador, 'claude-code');
  assert.equal(ajeno.actividad, t2.toISOString());
  assert.deepEqual(leerTurno(root), ajeno);
});

test('orquestador: comprobarTurno respeta terminal, el turno propio y la ventana de actividad', (t) => {
  const root = carpeta(t);
  const base = new Date('2026-12-02T10:00:00Z');

  assert.deepEqual(comprobarTurno(root, 'claude-code', { now: base }), { ok: true });
  tomarTurno(root, 'claude-code', { now: base });
  assert.deepEqual(comprobarTurno(root, 'claude-code', { now: base }), { ok: true });
  assert.deepEqual(comprobarTurno(root, 'terminal', { now: base }), { ok: true });

  tomarTurno(root, 'antigravity', { now: base });
  const dentro = comprobarTurno(root, 'claude-code', { now: new Date(base.getTime() + 30 * 60 * 1000) });
  assert.equal(dentro.ok, false);
  assert.equal(dentro.turno.orquestador, 'antigravity');
  assert.equal(dentro.mensaje, 'El turno es de Antigravity (última actividad hace 30 min). Si ya no trabaja, ejecuta: agentrelay turno tomar');

  const fuera = comprobarTurno(root, 'claude-code', { now: new Date(base.getTime() + 121 * 60 * 1000) });
  assert.deepEqual(fuera, { ok: true });
});

test('orquestador: resumenRelevo cuenta turno, notas, ejecuciones y avisa de notas ajenas', (t) => {
  const root = carpeta(t);
  assert.equal(resumenRelevo(root, 'claude-code'), '');

  const desde = new Date(2026, 11, 2, 12, 30);
  tomarTurno(root, 'antigravity', { now: desde });
  anadirNota(root, 'Nota uno', { orquestador: 'antigravity', now: new Date(2026, 11, 2, 12, 0) });
  anadirNota(root, 'Nota dos', { orquestador: 'claude-code', now: new Date(2026, 11, 2, 12, 10) });

  const texto = resumenRelevo(root, 'claude-code', { ejecucionesPorRevisar: [{ id: 'run-1', title: 'Revisar algo' }] });
  assert.match(texto, /^AgentRelay · relevo entre orquestadores\n\nTurno: Antigravity desde 12:30 del 02-12\n\nÚltimas notas:\n/);
  assert.match(texto, /- 02-12 12:00 · Antigravity: Nota uno\n- 02-12 12:10 · Claude Code: Nota dos\n\nPendiente de revisión:\n- run-1 · Revisar algo\n\nLee las notas del otro orquestador antes de seguir y deja las tuyas con agentrelay nota\.$/);

  const rootPropio = carpeta(t);
  tomarTurno(rootPropio, 'antigravity', { now: desde });
  anadirNota(rootPropio, 'Solo mía', { orquestador: 'antigravity', now: new Date(2026, 11, 2, 12, 0) });
  const propio = resumenRelevo(rootPropio, 'antigravity');
  assert.doesNotMatch(propio, /Lee las notas del otro orquestador/);

  const soloEjecuciones = resumenRelevo(carpeta(t), 'claude-code', { ejecucionesPorRevisar: [{ id: 'run-2', title: 'Otra' }] });
  assert.match(soloEjecuciones, /^AgentRelay · relevo entre orquestadores\n\nPendiente de revisión:\n- run-2 · Otra$/);
  assert.doesNotMatch(soloEjecuciones, /Lee las notas del otro orquestador/);
});
