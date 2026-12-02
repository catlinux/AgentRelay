import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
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

// Claude Code simulado que guarda el prompt recibido y responde con un veredicto.
function fakeClaude(dir, promptFile) {
  const script = path.join(dir, 'fake-claude.mjs');
  writeFileSync(script, [
    "import { readFileSync, writeFileSync } from 'node:fs';",
    "const prompt = readFileSync('.agentrelay-consulta.md', 'utf8');",
    'writeFileSync(process.env.FAKE_CLAUDE_PROMPT, prompt);',
    "const texto = 'He revisado el cambio.\\n```json\\n{\"veredicto\":\"dudas\",\"problemas\":[\"falta un test\"],\"riesgos\":[\"ninguno\"]}\\n```';",
    "console.log(JSON.stringify({ result: texto, is_error: false }));",
  ].join('\n'));
  const bin = path.join(dir, process.platform === 'win32' ? 'fake-claude.cmd' : 'fake-claude');
  if (process.platform === 'win32') writeFileSync(bin, `@echo off\r\n"${process.execPath}" "${script}" %*\r\n`);
  else {
    writeFileSync(bin, `#!/bin/sh\nexec "${process.execPath}" "${script}" "$@"\n`);
    chmodSync(bin, 0o755);
  }
  return { bin, promptFile };
}

function runConsultaConClaude(args, cwd, claude) {
  return spawnSync(process.execPath, [BIN, ...args], {
    cwd,
    encoding: 'utf8',
    input: '',
    env: {
      ...process.env,
      AGENTRELAY_NO_MIGRATE: '1',
      AGENTRELAY_NO_STATE: '1',
      AGENTRELAY_HOME: path.join(cwd, 'agentrelay-home'),
      CLAUDE_CODE_EXECPATH: claude.bin,
      FAKE_CLAUDE_PROMPT: claude.promptFile,
    },
  });
}

test('consulta claude --diff: envía el diff dentro del prompt y muestra el veredicto', () => {
  const dir = makeRepo();
  try {
    writeFileSync(path.join(dir, 'base.txt'), 'uno\ndos\n');
    git(dir, 'commit', '-q', '-am', 'cambio');
    const claude = fakeClaude(dir, path.join(dir, 'prompt-recibido.txt'));

    const result = runConsultaConClaude(['consulta', 'claude', '--diff', 'HEAD~1..HEAD', 'audita este cambio'], dir, claude);
    assert.equal(result.status, 0, result.stderr);

    const prompt = readFileSync(claude.promptFile, 'utf8');
    assert.match(prompt, /audita este cambio/);
    assert.match(prompt, /^\+dos$/m);
    assert.match(result.stdout, /Veredicto: dudas/);
    assert.match(result.stdout, /Problemas:\n- falta un test/);
    assert.match(result.stdout, /Riesgos:\n- ninguno/);

    const json = runConsultaConClaude(['consulta', 'claude', '--diff', 'HEAD~1..HEAD', '--json', 'audita este cambio'], dir, claude);
    assert.equal(json.status, 0, json.stderr);
    const salida = JSON.parse(json.stdout);
    assert.equal(salida.veredicto.veredicto, 'dudas');
    assert.deepEqual(salida.veredicto.problemas, ['falta un test']);
    assert.equal(salida.diff.que, 'HEAD~1..HEAD');
    assert.ok(salida.diff.caracteres > 0);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('consulta --diff: un valor que empieza por guion o una referencia inexistente dan un error claro', () => {
  const dir = makeRepo();
  try {
    const claude = fakeClaude(dir, path.join(dir, 'prompt-recibido.txt'));
    const guion = runConsultaConClaude(['consulta', 'claude', '--diff=-x', 'audita'], dir, claude);
    assert.equal(guion.status, 1);
    assert.match(guion.stderr, /Valor no admitido para --diff: -x/);

    const inexistente = runConsultaConClaude(['consulta', 'claude', '--diff', 'no-existe', 'audita'], dir, claude);
    assert.equal(inexistente.status, 1);
    assert.match(inexistente.stderr, /No se pudo obtener el diff de no-existe/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
