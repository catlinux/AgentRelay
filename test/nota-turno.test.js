import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { leerTurno, tomarTurno } from '../src/orquestador.js';
import { baseTask, makeRepo } from './helpers.js';

const bin = fileURLToPath(new URL('../bin/agentrelay.js', import.meta.url));

function cli(repo, args, { orquestador = 'terminal' } = {}) {
  return spawnSync(process.execPath, [bin, ...args], {
    cwd: repo.dir,
    encoding: 'utf8',
    env: {
      ...process.env,
      AGENTRELAY_NO_MIGRATE: '1',
      AGENTRELAY_NO_STATE: '1',
      AGENTRELAY_ORQUESTADOR: orquestador,
    },
  });
}

test('nota guarda el texto con el orquestador y sin texto lista las últimas', () => {
  const repo = makeRepo();
  try {
    let result = cli(repo, ['nota'], { orquestador: 'claude-code' });
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stdout, 'No hay notas.\n');

    result = cli(repo, ['nota', 'Revisar', 'el', 'turno'], { orquestador: 'claude-code' });
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stdout, 'Nota guardada (Claude Code).\n');

    result = cli(repo, ['nota'], { orquestador: 'antigravity' });
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /^\d{2}-\d{2} \d{2}:\d{2} · Claude Code: Revisar el turno\n$/);

    result = cli(repo, ['nota', '--json']);
    assert.equal(result.status, 0, result.stderr);
    const notas = JSON.parse(result.stdout);
    assert.equal(notas.length, 1);
    assert.equal(notas[0].texto, 'Revisar el turno');
    assert.equal(notas[0].orquestador, 'claude-code');
  } finally {
    repo.cleanup();
  }
});

test('turno muestra, toma y libera el turno y rechaza acciones desconocidas', () => {
  const repo = makeRepo();
  try {
    let result = cli(repo, ['turno']);
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stdout, 'Nadie tiene el turno.\n');

    result = cli(repo, ['turno', 'tomar'], { orquestador: 'antigravity' });
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /^Turno: Antigravity desde \d{2}-\d{2} \d{2}:\d{2} · última actividad hace 0 min\n$/);
    assert.equal(leerTurno(repo.dir).orquestador, 'antigravity');

    result = cli(repo, ['turno'], { orquestador: 'claude-code' });
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /^Turno: Antigravity desde /);

    result = cli(repo, ['turno', 'soltar']);
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stdout, 'Turno liberado.\n');
    assert.equal(leerTurno(repo.dir), null);

    result = cli(repo, ['turno', 'tomar']);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /Solo un orquestador \(Claude Code o Antigravity\) puede tomar el turno; usa AGENTRELAY_ORQUESTADOR para indicarlo\./);

    result = cli(repo, ['turno', 'otra']);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /Uso: agentrelay turno \[tomar\|soltar\]/);
  } finally {
    repo.cleanup();
  }
});

test('run comprueba el turno antes de empezar: rechaza el ajeno reciente y no se lo impide a terminal', () => {
  const repo = makeRepo();
  const tareas = mkdtempSync(path.join(os.tmpdir(), 'agentrelay-turno-tarea-'));
  try {
    const file = path.join(tareas, 'tarea.json');
    writeFileSync(file, JSON.stringify(baseTask({ references: ['no-existe.md'] })));
    tomarTurno(repo.dir, 'antigravity');

    const ajeno = cli(repo, ['run', file], { orquestador: 'claude-code' });
    assert.equal(ajeno.status, 1);
    assert.match(ajeno.stderr, /El turno es de Antigravity \(última actividad hace 0 min\)/);

    // Con terminal no se comprueba el turno: startRun sigue y falla por la guía inexistente.
    const terminal = cli(repo, ['run', file]);
    assert.equal(terminal.status, 1);
    assert.doesNotMatch(terminal.stderr, /El turno es de/);
    assert.match(terminal.stderr, /No existen estos archivos de "references": no-existe\.md/);
  } finally {
    repo.cleanup();
    rmSync(tareas, { recursive: true, force: true });
  }
});
