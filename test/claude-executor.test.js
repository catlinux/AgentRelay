import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { authStatus, commandParts, parseOutput, resolverClaude, run, TEXTO_EJECUTOR, version } from '../src/executors/claude.js';
import { instructionFor } from '../src/executors/common.js';
import { getExecutor } from '../src/executors/index.js';

function fakeProcess(stdout, { code = 0, ...rest } = {}) {
  const calls = [];
  const fn = async (command, args, options) => {
    calls.push({ command, args, options });
    return { code, stdout, stderr: '', timedOut: false, durationMs: 12, ...rest };
  };
  return { calls, fn };
}

function tempDir(t) {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'agentrelay-claude-test-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

const RESULTADO = JSON.stringify({
  result: 'hecho',
  is_error: false,
  num_turns: 4,
  usage: { input_tokens: 100, output_tokens: 20, cache_read_input_tokens: 30, total_cost_usd: 0.25 },
});

test('claude: argumentos del modo no interactivo con edición aceptada y herramientas de validación', async (t) => {
  const cwd = tempDir(t);
  const fake = fakeProcess(RESULTADO);
  const result = await run({
    executor: { command: [process.execPath, 'claude-falso.mjs'], model: 'sonnet', thinking: 'high', timeoutSeconds: 30, extraArgs: ['--verbose'] },
    cwd,
    promptFile: 'prompt.md',
    validationCommands: ['npm test', 'npm test', ''],
  }, { run: fake.fn });

  const [call] = fake.calls;
  assert.equal(call.command, process.execPath);
  assert.deepEqual(call.args, [
    'claude-falso.mjs',
    '-p', instructionFor('prompt.md'),
    '--output-format', 'json',
    '--permission-mode', 'acceptEdits',
    '--permission-prompts', 'none',
    '--no-session-persistence',
    '--allowedTools',
    'Read', 'Edit', 'Write', 'Glob', 'Grep',
    'Bash(git status *)', 'Bash(git diff *)', 'Bash(git log *)', 'Bash(git show *)',
    'Bash(npm test)', 'Bash(npm test *)', 'PowerShell(npm test)', 'PowerShell(npm test *)',
    '--append-system-prompt', TEXTO_EJECUTOR,
    '--model', 'sonnet',
    '--effort', 'high',
    '--verbose',
  ]);
  for (const prohibido of ['--dangerously-skip-permissions', 'bypassPermissions', '--bare']) {
    assert.ok(!call.args.includes(prohibido), `no se pasa ${prohibido}`);
  }
  assert.deepEqual(call.options.env, { AGENTRELAY_EXECUTOR: '1' });
  assert.equal(call.options.cwd, cwd);
  assert.equal(call.options.timeoutMs, 30_000);

  assert.equal(result.ok, true);
  assert.equal(result.text, 'hecho');
  assert.deepEqual(result.usage, { inputTokens: 100, outputTokens: 20, cacheReadTokens: 30 });
  assert.deepEqual(result.model, { provider: 'anthropic', id: 'sonnet' });
  assert.equal(result.iterations, 4);
  assert.equal(result.toolCalls, 0);
  assert.equal(result.error, null);
});

test('claude: esfuerzo none y modelo auto no se pasan', async () => {
  const fake = fakeProcess('{"result":"","is_error":false}');
  await run({
    executor: { command: [process.execPath, 'claude-falso.mjs'], model: 'auto', thinking: 'none' },
    cwd: os.tmpdir(),
    promptFile: 'prompt.md',
  }, { run: fake.fn });

  const { args, options } = fake.calls[0];
  assert.ok(!args.includes('--effort'));
  assert.ok(!args.includes('--model'));
  assert.equal(options.timeoutMs, undefined);
});

test('claude: parseOutput lee el éxito, el error y las órdenes denegadas sin coste', () => {
  const salida = `aviso previo\n${JSON.stringify({
    is_error: false,
    result: 'hola',
    num_turns: 3,
    usage: { input_tokens: 10, cache_creation_input_tokens: 40, output_tokens: 5, cache_read_input_tokens: 2, total_cost_usd: 0.5 },
    permission_denials: [{ tool_name: 'Bash' }, { tool_name: 'Write' }],
  })}`;
  const parsed = parseOutput(salida);
  assert.equal(parsed.isError, false);
  assert.equal(parsed.text, 'hola');
  assert.equal(parsed.iterations, 3);
  assert.equal(parsed.denied, 2);
  assert.deepEqual(parsed.usage, { inputTokens: 50, outputTokens: 5, cacheReadTokens: 2 });
  assert.ok(!('totalCost' in parsed.usage), 'no se informa del coste de API: aquí se usa la suscripción');

  const fallo = parseOutput('{"is_error":true,"result":"Invalid API key"}');
  assert.equal(fallo.isError, true);
  assert.equal(fallo.text, 'Invalid API key');
  assert.equal(fallo.denied, 0);
  assert.deepEqual(parseOutput('').usage, null);
});

test('claude: las órdenes denegadas avisan sin hacer fallar la tarea y el error devuelve el resultado', async () => {
  const denegada = fakeProcess(JSON.stringify({ result: 'hecho', is_error: false, permission_denials: [{ tool_name: 'Bash' }] }));
  const ok = await run({ executor: { command: [process.execPath, 'x'] }, cwd: os.tmpdir(), promptFile: 'p.md' }, { run: denegada.fn });
  assert.equal(ok.ok, true);
  assert.match(ok.warning, /1 orden/);

  const fallo = fakeProcess(JSON.stringify({ result: 'Your credit balance is too low', is_error: true }), { code: 1 });
  const ko = await run({ executor: { command: [process.execPath, 'x'] }, cwd: os.tmpdir(), promptFile: 'p.md' }, { run: fallo.fn });
  assert.equal(ko.ok, false);
  assert.equal(ko.error, 'Your credit balance is too low');
});

test('claude: un binario que no existe se explica', async () => {
  const enoent = async () => ({
    code: null, stdout: '', stderr: '', timedOut: false, durationMs: 0, error: Object.assign(new Error('spawn ENOENT'), { code: 'ENOENT' }),
  });
  const res = await run({ executor: { command: [process.execPath, 'x'] }, cwd: os.tmpdir(), promptFile: 'p.md' }, { run: enoent });
  assert.equal(res.ok, false);
  assert.match(res.error, /No se encuentra Claude Code/);
});

test('claude: resolverClaude no encontrado da un error claro y el comando por defecto lo usa', () => {
  assert.equal(commandParts('claude', { resolver: () => '/bin/claude' })[0], '/bin/claude');
  assert.deepEqual(commandParts('', { resolver: () => 'C:\\claude.cmd' }), ['C:\\claude.cmd']);
  assert.throws(() => commandParts('claude', { resolver: () => null }), /No se encuentra Claude Code \(claude\)/);
  assert.deepEqual(commandParts([process.execPath, 'x']), [process.execPath, 'x']);

  assert.equal(resolverClaude({ env: { CLAUDE_CODE_EXECPATH: '/bin/claude' }, exists: (file) => file === '/bin/claude' }), '/bin/claude');
  assert.equal(resolverClaude({ platform: 'linux', home: '/home/yo', env: { PATH: '' }, readdir: () => [], exists: () => false }), null);
});

test('claude: está registrado como ejecutor e informa de su versión y de la sesión', async (t) => {
  assert.equal(getExecutor('claude').name, 'claude');

  const dir = tempDir(t);
  const script = path.join(dir, 'fake-claude.mjs');
  writeFileSync(script, "console.log('2.1.334 (Claude Code)');\n");
  assert.equal(await version({ command: [process.execPath, script] }), 'claude 2.1.334');

  const conSesion = async () => ({ code: 0, stdout: '{"loggedIn":true,"authMethod":"claude.ai"}', stderr: '', durationMs: 1 });
  assert.deepEqual(await authStatus({ command: [process.execPath, 'x'] }, { run: conSesion }), {
    ok: true, message: 'Sesión de Claude Code iniciada (claude.ai)',
  });
  const sinSesion = async () => ({ code: 1, stdout: '{"loggedIn":false}', stderr: '', durationMs: 1 });
  assert.deepEqual(await authStatus({ command: [process.execPath, 'x'] }, { run: sinSesion }), {
    ok: false, message: 'Claude Code no tiene sesión iniciada. Abre Claude Code e inicia sesión.',
  });
});
