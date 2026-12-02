import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { consultarSobreCopia } from '../src/consulta.js';
import { git } from './helpers.js';

const BIN = fileURLToPath(new URL('../bin/agentrelay.js', import.meta.url));

function run(args, cwd) {
  return spawnSync(process.execPath, [BIN, ...args], {
    cwd,
    encoding: 'utf8',
    input: '',
    env: {
      ...process.env,
      AGENTRELAY_NO_MIGRATE: '1',
      AGENTRELAY_NO_STATE: '1',
      AGENTRELAY_HOME: path.join(cwd, 'agentrelay-home'),
    },
  });
}

function makeRepo() {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'agentrelay-consulta-cli-'));
  git(dir, 'init', '-q');
  git(dir, 'config', 'user.name', 'Test');
  git(dir, 'config', 'user.email', 'test@example.invalid');
  git(dir, 'config', 'core.autocrlf', 'false');
  writeFileSync(path.join(dir, 'base.txt'), 'uno\n');
  git(dir, 'add', '-A');
  git(dir, 'commit', '-q', '-m', 'init');
  return dir;
}

function worktrees(dir) {
  return git(dir, 'worktree', 'list', '--porcelain')
    .split(/\r?\n/)
    .filter((line) => line.startsWith('worktree '))
    .map((line) => line.slice('worktree '.length));
}

test('consulta: el consultado ve los cambios sin commit en una copia fuera del repositorio y el original queda igual', async () => {
  const dir = makeRepo();
  try {
    writeFileSync(path.join(dir, 'base.txt'), 'uno\ndos\n');
    writeFileSync(path.join(dir, 'nuevo.txt'), 'nuevo\n');
    const statusBefore = git(dir, 'status', '--porcelain', '--untracked-files=all');

    let recibido = null;
    let enCopia = null;
    const res = await consultarSobreCopia({
      root: dir,
      con: 'antigravity',
      pregunta: '¿Qué ves?',
      consultar: async (opciones) => {
        recibido = opciones;
        enCopia = {
          base: readFileSync(path.join(opciones.cwd, 'base.txt'), 'utf8'),
          nuevo: readFileSync(path.join(opciones.cwd, 'nuevo.txt'), 'utf8'),
        };
        return { ok: true, texto: 'veo dos', error: null, usage: null, durationMs: 1 };
      },
    });

    assert.equal(res.texto, 'veo dos');
    assert.ok(recibido, 'se llamó al consultado');
    assert.notEqual(path.resolve(recibido.cwd), path.resolve(dir), 'el consultado trabaja fuera del repositorio');
    assert.equal(recibido.pregunta, '¿Qué ves?');
    assert.equal(recibido.con, 'antigravity');
    assert.deepEqual(enCopia, { base: 'uno\ndos\n', nuevo: 'nuevo\n' });
    assert.equal(existsSync(recibido.cwd), false, 'la copia se borra al terminar');

    assert.equal(git(dir, 'status', '--porcelain', '--untracked-files=all'), statusBefore, 'el repositorio original no cambia');
    assert.equal(readFileSync(path.join(dir, 'base.txt'), 'utf8'), 'uno\ndos\n');
    assert.deepEqual(worktrees(dir), [git(dir, 'rev-parse', '--show-toplevel').trim()], 'solo queda el worktree principal');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('consulta sin destino o con destino desconocido muestra el uso y sale con 1', () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'agentrelay-consulta-uso-'));
  try {
    for (const args of [['consulta'], ['consulta', 'opencode', 'hola']]) {
      const result = run(args, dir);
      assert.equal(result.status, 1);
      assert.equal(result.stdout, '');
      assert.match(result.stderr, /Uso: agentrelay consulta <antigravity\|claude> \[--model <modelo>\] <pregunta…>/);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('agentrelay help consulta muestra la ayuda', () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'agentrelay-consulta-help-'));
  try {
    const result = run(['help', 'consulta'], dir);
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /agentrelay consulta: Pregunta al otro orquestador en solo lectura\./);
    assert.match(result.stdout, /--model <modelo>/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
