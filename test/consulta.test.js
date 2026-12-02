import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { consultar, INSTRUCCIONES_CONSULTA, obtenerDiff, resolverClaude } from '../src/consulta.js';
import { installHint } from '../src/executors/antigravity.js';
import { git, makeRepo } from './helpers.js';

const INSTRUCCION = 'Lee y sigue las instrucciones del archivo .agentrelay-consulta.md de la carpeta actual y responde.';

function tempDir(t) {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'agentrelay-consulta-test-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function fakeRun(respuesta, llamadas) {
  return async (command, args, options) => {
    llamadas.push({ command, args, options });
    return typeof respuesta === 'function' ? respuesta() : respuesta;
  };
}

test('consulta antigravity: argumentos, env, archivo de instrucciones y lectura del JSON', async (t) => {
  const cwd = tempDir(t);
  const llamadas = [];
  let visto = null;
  const run = async (command, args, options) => {
    llamadas.push({ command, args, options });
    visto = readFileSync(path.join(cwd, '.agentrelay-consulta.md'), 'utf8');
    return {
      code: 0,
      stdout: '{"status":"SUCCESS","response":"hola","usage":{"input_tokens":11,"output_tokens":3,"cache_read_tokens":0}}',
      stderr: '',
      durationMs: 42,
    };
  };

  const res = await consultar({ con: 'antigravity', modelo: 'auto', pregunta: '¿Qué ves?', cwd, run });

  assert.equal(res.ok, true);
  assert.equal(res.texto, 'hola');
  assert.equal(res.error, null);
  assert.deepEqual(res.usage, { inputTokens: 11, outputTokens: 3, cacheReadTokens: 0 });
  assert.equal(res.durationMs, 42);

  const [llamada] = llamadas;
  const inicio = llamada.args.indexOf('-p');
  assert.deepEqual(llamada.args.slice(inicio), [
    '-p', INSTRUCCION, '--mode', 'plan', '--output-format', 'json',
    '--disable-slash-commands', '--print-timeout', '600s',
  ]);
  assert.deepEqual(llamada.options.env, { AGENTRELAY_EXECUTOR: '1' });
  assert.equal(llamada.options.cwd, cwd);
  assert.equal(llamada.options.timeoutMs, 660_000);
  assert.equal(visto, `${INSTRUCCIONES_CONSULTA}\n\n¿Qué ves?`);
  assert.equal(existsSync(path.join(cwd, '.agentrelay-consulta.md')), false, 'el archivo de instrucciones se borra');
});

test('consulta antigravity: añade el modelo y el tiempo indicado', async (t) => {
  const cwd = tempDir(t);
  const llamadas = [];
  const run = fakeRun({
    code: 0,
    stdout: '{"status":"SUCCESS","response":"ok"}',
    stderr: '',
    durationMs: 1,
  }, llamadas);

  await consultar({ con: 'antigravity', modelo: 'claude-sonnet', pregunta: 'x', cwd, run, timeoutSeconds: 30 });

  assert.deepEqual(llamadas[0].args.slice(-4), ['--print-timeout', '30s', '--model', 'claude-sonnet']);
  assert.equal(llamadas[0].options.timeoutMs, 90_000);
});

test('consulta claude: argumentos, env, archivo de instrucciones y lectura del JSON', async (t) => {
  const cwd = tempDir(t);
  const llamadas = [];
  let visto = null;
  const run = async (command, args, options) => {
    llamadas.push({ command, args, options });
    visto = readFileSync(path.join(cwd, '.agentrelay-consulta.md'), 'utf8');
    return {
      code: 0,
      stdout: '{"result":"respuesta de claude","is_error":false,"usage":{"input_tokens":5,"output_tokens":7}}',
      stderr: '',
      durationMs: 9,
    };
  };

  const res = await consultar({ con: 'claude', claudeCommand: '/bin/claude', pregunta: 'hola', cwd, run });

  assert.equal(res.ok, true);
  assert.equal(res.texto, 'respuesta de claude');
  assert.deepEqual(res.usage, { input_tokens: 5, output_tokens: 7 });

  const [llamada] = llamadas;
  assert.equal(llamada.command, '/bin/claude');
  assert.deepEqual(llamada.args, ['-p', INSTRUCCION, '--permission-mode', 'plan', '--output-format', 'json']);
  assert.deepEqual(llamada.options.env, { AGENTRELAY_EXECUTOR: '1' });
  assert.equal(visto, `${INSTRUCCIONES_CONSULTA}\n\nhola`);
  assert.equal(existsSync(path.join(cwd, '.agentrelay-consulta.md')), false);
});

test('consulta claude: con modelo lo añade y con is_error devuelve el fallo', async (t) => {
  const cwd = tempDir(t);
  const llamadas = [];
  const run = fakeRun({
    code: 0,
    stdout: '{"result":"no puedo","is_error":true}',
    stderr: '',
    durationMs: 3,
  }, llamadas);

  const res = await consultar({ con: 'claude', claudeCommand: 'claude', modelo: 'sonnet', pregunta: 'x', cwd, run });

  assert.deepEqual(llamadas[0].args, ['-p', INSTRUCCION, '--permission-mode', 'plan', '--output-format', 'json', '--model', 'sonnet']);
  assert.equal(res.ok, false);
  assert.equal(res.error, 'no puedo');
});

test('consulta: un ejecutable que no existe se explica con cómo instalarlo', async (t) => {
  const cwd = tempDir(t);
  const enoent = async () => ({ code: null, stdout: '', stderr: '', timedOut: false, durationMs: 0, error: Object.assign(new Error('spawn ENOENT'), { code: 'ENOENT' }) });

  const agy = await consultar({ con: 'antigravity', pregunta: 'x', cwd, run: enoent });
  assert.equal(agy.ok, false);
  assert.match(agy.error, /No se encuentra Antigravity CLI/);
  assert.ok(agy.error.includes(installHint));

  const claude = await consultar({ con: 'claude', claudeCommand: 'claude', pregunta: 'x', cwd, run: enoent });
  assert.equal(claude.ok, false);
  assert.match(claude.error, /No se encuentra Claude Code/);
  assert.equal(existsSync(path.join(cwd, '.agentrelay-consulta.md')), false);
});

test('consulta: rechaza un origen no admitido', async () => {
  await assert.rejects(
    consultar({ con: 'codex', pregunta: 'x', cwd: os.tmpdir() }),
    /Consulta no admitida: codex\. Usa antigravity o claude\./,
  );
});

test('resolverClaude: CLAUDE_CODE_EXECPATH, PATH y la extensión más alta de VS Code', () => {
  assert.equal(
    resolverClaude({ env: { CLAUDE_CODE_EXECPATH: '/bin/claude' }, exists: (file) => file === '/bin/claude' }),
    '/bin/claude',
  );

  const enPath = path.join('/dos', 'claude');
  assert.equal(
    resolverClaude({
      platform: 'linux',
      env: { PATH: ['/uno', '/dos'].join(path.delimiter) },
      exists: (file) => file === enPath,
    }),
    enPath,
  );

  // La versión se compara numéricamente: 2.1.334 es mayor que 2.1.99.
  const home = path.join(os.tmpdir(), 'agentrelay-home-falso');
  const extensiones = path.join(home, '.vscode', 'extensions');
  const encontrada = resolverClaude({
    platform: 'win32',
    home,
    env: { PATH: '' },
    readdir: () => [
      'anthropic.claude-code-2.1.99-win32-x64',
      'anthropic.claude-code-2.1.334-win32-x64',
      'otra.extension-1.0.0',
    ],
    exists: (file) => file.endsWith(path.join('resources', 'native-binary', 'claude.exe')),
  });
  assert.ok(encontrada, 'encuentra el binario de la extensión');
  assert.match(encontrada, /anthropic\.claude-code-2\.1\.334-win32-x64/);
});

test('resolverClaude: sin Claude Code devuelve null', () => {
  assert.equal(
    resolverClaude({ platform: 'linux', home: '/home/yo', env: { PATH: '' }, readdir: () => [], exists: () => false }),
    null,
  );
});

test('consulta antigravity: una respuesta vacía con acciones denegadas es un fallo explicado', async (t) => {
  const cwd = tempDir(t);
  const denegada = fakeRun({
    code: 0,
    stdout: '{"status":"SUCCESS","response":"","denied_actions":[{"action":"command","display_name":"Bash"}]}',
    stderr: '',
    durationMs: 1,
  }, []);
  const res = await consultar({ con: 'antigravity', pregunta: 'x', cwd, run: denegada });
  assert.equal(res.ok, false);
  assert.match(res.error, /intentó ejecutar una orden/);

  const vacia = fakeRun({ code: 0, stdout: '{"status":"SUCCESS","response":"  "}', stderr: '', durationMs: 1 }, []);
  const res2 = await consultar({ con: 'antigravity', pregunta: 'x', cwd, run: vacia });
  assert.equal(res2.ok, false);
  assert.match(res2.error, /no devolvió ninguna respuesta/);
});

test('obtenerDiff: pendiente, un commit, un rango y un id de ejecución', async (t) => {
  const repo = makeRepo();
  t.after(() => repo.cleanup());
  const check = path.join(repo.dir, 'check.js');
  const original = readFileSync(check, 'utf8');

  await assert.rejects(obtenerDiff({ root: repo.dir, que: 'pendiente' }), /No hay cambios que auditar/);

  writeFileSync(check, `${original}// línea nueva\n`);
  const pendiente = await obtenerDiff({ root: repo.dir, que: 'pendiente' });
  assert.match(pendiente, /diff --git a\/check\.js b\/check\.js/);
  assert.match(pendiente, /^\+.*línea nueva$/m);

  git(repo.dir, 'commit', '-q', '-am', 'cambio');
  const deCommit = await obtenerDiff({ root: repo.dir, que: 'HEAD' });
  assert.match(deCommit, /^\+.*línea nueva$/m);

  const deRango = await obtenerDiff({ root: repo.dir, que: 'HEAD~1..HEAD' });
  assert.match(deRango, /^\+.*línea nueva$/m);

  // El primer commit se compara con el árbol vacío y también devuelve su diff.
  const primerCommit = git(repo.dir, 'rev-list', '--max-parents=0', 'HEAD').trim();
  const dePrimero = await obtenerDiff({ root: repo.dir, que: primerCommit });
  assert.match(dePrimero, /check\.js/);

  const id = '20260101-120000-abcd';
  const dirEjecucion = path.join(repo.dir, '.agentrelay', 'runs', id);
  mkdirSync(dirEjecucion, { recursive: true });
  writeFileSync(path.join(dirEjecucion, 'diff.patch'), 'diff --git a/x b/x\n');
  assert.equal(await obtenerDiff({ root: repo.dir, que: id }), 'diff --git a/x b/x\n');
});

test('obtenerDiff: rechaza valores que empiezan por guion, vacíos, refs o ids inexistentes', async (t) => {
  const repo = makeRepo();
  t.after(() => repo.cleanup());

  await assert.rejects(obtenerDiff({ root: repo.dir, que: '-x' }), /Valor no admitido para --diff: -x/);
  await assert.rejects(obtenerDiff({ root: repo.dir, que: '   ' }), /Indica qué diff quieres/);
  await assert.rejects(obtenerDiff({ root: repo.dir, que: 'no-existe' }), /No se pudo obtener el diff de no-existe/);
  await assert.rejects(
    obtenerDiff({ root: repo.dir, que: '20260101-120000-abcd' }),
    /No existe el diff de la ejecución 20260101-120000-abcd/,
  );
});
