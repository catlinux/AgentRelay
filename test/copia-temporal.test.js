import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { conCopiaTemporal } from '../src/copia-temporal.js';
import { diffFromBase } from '../src/git.js';
import { git } from './helpers.js';

function makeRepo() {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'agentrelay-copia-test-'));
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

test('copia temporal: aplica el diff fuera del repositorio y no deja rastro', async () => {
  const dir = makeRepo();
  try {
    writeFileSync(path.join(dir, 'base.txt'), 'uno\ndos\n');
    writeFileSync(path.join(dir, 'nuevo.txt'), 'nuevo\n');
    const base = git(dir, 'rev-parse', 'HEAD').trim();
    const statusBefore = git(dir, 'status', '--porcelain', '--untracked-files=all');
    const { patch } = await diffFromBase(dir, base, os.tmpdir());

    let copia = null;
    const result = await conCopiaTemporal(dir, { base, patch, id: 'test-ok' }, async (copiaDir) => {
      copia = copiaDir;
      assert.equal(existsSync(path.join(copiaDir, 'base.txt')), true);
      assert.equal(readFileSync(path.join(copiaDir, 'base.txt'), 'utf8'), 'uno\ndos\n');
      assert.equal(readFileSync(path.join(copiaDir, 'nuevo.txt'), 'utf8'), 'nuevo\n');
      return readFileSync(path.join(copiaDir, 'nuevo.txt'), 'utf8');
    });

    assert.equal(result, 'nuevo\n');
    assert.equal(existsSync(copia), false, 'la carpeta temporal se borra');
    assert.equal(existsSync(path.join(os.tmpdir(), 'agentrelay-copia-test-ok.patch')), false, 'el patch temporal se borra');
    assert.equal(git(dir, 'status', '--porcelain', '--untracked-files=all'), statusBefore, 'el repositorio original no cambia');
    assert.deepEqual(worktrees(dir), [git(dir, 'rev-parse', '--show-toplevel').trim()], 'solo queda el worktree principal');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('copia temporal: también limpia cuando fn lanza un error', async () => {
  const dir = makeRepo();
  try {
    writeFileSync(path.join(dir, 'base.txt'), 'uno\ndos\n');
    const base = git(dir, 'rev-parse', 'HEAD').trim();
    const { patch } = await diffFromBase(dir, base, os.tmpdir());

    let copia = null;
    await assert.rejects(
      conCopiaTemporal(dir, { base, patch, id: 'test-error' }, async (copiaDir) => {
        copia = copiaDir;
        assert.equal(readFileSync(path.join(copiaDir, 'base.txt'), 'utf8'), 'uno\ndos\n');
        throw new Error('fallo dentro de la copia');
      }),
      /fallo dentro de la copia/,
    );

    assert.equal(existsSync(copia), false, 'la carpeta temporal se borra aunque fn falle');
    assert.deepEqual(worktrees(dir), [git(dir, 'rev-parse', '--show-toplevel').trim()], 'solo queda el worktree principal');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('copia temporal: un diff que no aplica da un error claro y no deja worktree', async () => {
  const dir = makeRepo();
  try {
    const base = git(dir, 'rev-parse', 'HEAD').trim();
    const patch = [
      'diff --git a/base.txt b/base.txt',
      '--- a/base.txt',
      '+++ b/base.txt',
      '@@ -1 +1 @@',
      '-lo que no existe',
      '+otra cosa',
      '',
    ].join('\n');

    await assert.rejects(
      conCopiaTemporal(dir, { base, patch, id: 'test-invalido' }, () => {}),
      /No se pudo aplicar el diff en la copia temporal/,
    );
    assert.deepEqual(worktrees(dir), [git(dir, 'rev-parse', '--show-toplevel').trim()], 'solo queda el worktree principal');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
