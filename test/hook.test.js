import { test } from 'node:test';
import assert from 'node:assert/strict';
import { hookDecision, sessionStartOutput } from '../src/hook.js';

const now = 1_800_000_000_000;
const event = (tool_name = 'Edit', session_id = 'session-1') => JSON.stringify({
  session_id, cwd: '/project', tool_name, tool_input: { file_path: '/project/file.js' },
});

function decide(input, marker = null, agentRelay = true) {
  const writes = [];
  const result = hookDecision({
    input, now,
    readMarker: () => marker,
    writeMarker: (...args) => writes.push(args),
    usesAgentRelay: () => agentRelay,
  });
  return { result, writes };
}

test('hookDecision: recuerda una edición en un proyecto AgentRelay', () => {
  const { result, writes } = decide(event());
  assert.equal(result.hookSpecificOutput.hookEventName, 'PreToolUse');
  assert.match(result.hookSpecificOutput.additionalContext, /agentrelay run/);
  assert.deepEqual(writes, [['session-1', now]]);
});

test('hookDecision: omite herramientas ajenas a edición y proyectos sin AgentRelay', () => {
  assert.equal(decide(event('Read')).result, null);
  assert.equal(decide(event(), null, false).result, null);
});

test('hookDecision: limita el recordatorio a uno cada 15 minutos por sesión', () => {
  assert.equal(decide(event(), String(now - 14 * 60 * 1000)).result, null);
  const afterInterval = hookDecision({
    input: event(), now,
    readMarker: () => String(now - 15 * 60 * 1000),
    writeMarker() {}, usesAgentRelay: () => true,
  });
  assert.ok(afterInterval);
});

test('hookDecision: trata entrada vacía, JSON inválido y excepciones como no-op', () => {
  assert.equal(decide('').result, null);
  assert.equal(decide('{').result, null);
  assert.equal(hookDecision({ input: event(), now, readMarker() { throw Error(); }, writeMarker() {}, usesAgentRelay: () => true }), null);
});

test('hookDecision: sanea el identificador de sesión', () => {
  const { writes } = decide(event('Edit', '../a b'));
  assert.equal(writes[0][0], '___a_b');
});

const startEvent = (extra = {}) => JSON.stringify({ hookEventName: 'SessionStart', cwd: '/project', ...extra });

function start(input = startEvent(), { formato = 'claude', env = {}, agentRelay = true, resumen = () => 'relevo' } = {}) {
  const dirs = [];
  const result = sessionStartOutput({
    input, formato, env,
    usesAgentRelay: (dir) => { dirs.push(dir); return agentRelay; },
    resumen: (dir) => { dirs.push(dir); return resumen(dir); },
  });
  return { result, dirs };
}

test('sessionStartOutput: inyecta el relevo al empezar sesión en Claude Code', () => {
  const { result, dirs } = start();
  assert.deepEqual(result, { hookSpecificOutput: { hookEventName: 'SessionStart', additionalContext: 'relevo' } });
  assert.deepEqual(dirs, ['/project', '/project']);
  assert.deepEqual(start(startEvent(), { resumen: () => 'Me llamo Antigravity' }).result.hookSpecificOutput.additionalContext, 'Me llamo Antigravity');
});

test('sessionStartOutput: usa injectSteps con el formato de Antigravity', () => {
  assert.deepEqual(start(startEvent(), { formato: 'antigravity' }).result, {
    injectSteps: [{ systemMessage: { systemMessage: 'relevo' } }],
  });
});

test('sessionStartOutput: toma el directorio de workspacePaths si no hay cwd', () => {
  const input = JSON.stringify({ hookEventName: 'SessionStart', workspacePaths: ['/workspace'] });
  assert.deepEqual(start(input).dirs, ['/workspace', '/workspace']);
});

test('sessionStartOutput: no actúa si lo lanzó AgentRelay como ejecutor', () => {
  const { result, dirs } = start(startEvent(), { env: { AGENTRELAY_EXECUTOR: '1' } });
  assert.equal(result, null);
  assert.deepEqual(dirs, []);
});

test('sessionStartOutput: no actúa en proyectos sin AgentRelay ni sin resumen', () => {
  assert.equal(start(startEvent(), { agentRelay: false }).result, null);
  assert.equal(start(startEvent(), { resumen: () => '' }).result, null);
});

test('sessionStartOutput: trata entradas y errores inválidos como no-op', () => {
  assert.equal(start('').result, null);
  assert.equal(start('{').result, null);
  assert.equal(start(JSON.stringify({ hookEventName: 'SessionStart', cwd: 42 })).result, null);
  assert.equal(sessionStartOutput({ input: startEvent(), formato: 'claude', usesAgentRelay() { throw Error(); }, resumen: () => 'x' }), null);
  assert.equal(sessionStartOutput({ input: startEvent(), formato: 'claude', usesAgentRelay: () => true, resumen() { throw Error(); } }), null);
});

test('agentrelay hook inyecta el relevo con el formato real de cada orquestador', async () => {
  const { spawnSync } = await import('node:child_process');
  const { mkdtempSync, mkdirSync, writeFileSync, rmSync } = await import('node:fs');
  const os = await import('node:os');
  const path = await import('node:path');
  const { fileURLToPath } = await import('node:url');
  const bin = fileURLToPath(new URL('../bin/agentrelay.js', import.meta.url));
  const dir = mkdtempSync(path.join(os.tmpdir(), 'agentrelay-hook-'));
  try {
    writeFileSync(path.join(dir, 'AGENTS.md'), '<!-- agentrelay:start -->\nbloque\n<!-- agentrelay:end -->\n');
    mkdirSync(path.join(dir, '.agentrelay'));
    writeFileSync(path.join(dir, '.agentrelay', 'notas.jsonl'), `${JSON.stringify({ at: new Date().toISOString(), orquestador: 'antigravity', texto: 'falta el paso 3' })}\n`);
    const env = { ...process.env };
    delete env.AGENTRELAY_EXECUTOR;
    const claude = spawnSync(process.execPath, [bin, 'hook'], { input: JSON.stringify({ hook_event_name: 'SessionStart', cwd: dir, session_id: 's' }), encoding: 'utf8', env });
    assert.match(JSON.parse(claude.stdout).hookSpecificOutput.additionalContext, /falta el paso 3/);
    const agy = spawnSync(process.execPath, [bin, 'hook', '--antigravity'], { input: JSON.stringify({ hookEventName: 'SessionStart', workspacePaths: [dir] }), encoding: 'utf8', env });
    assert.match(JSON.parse(agy.stdout).injectSteps[0].systemMessage.systemMessage, /falta el paso 3/);
    const ejecutor = spawnSync(process.execPath, [bin, 'hook', '--antigravity'], { input: JSON.stringify({ hookEventName: 'SessionStart', workspacePaths: [dir] }), encoding: 'utf8', env: { ...env, AGENTRELAY_EXECUTOR: '1' } });
    assert.deepEqual(JSON.parse(ejecutor.stdout), {});
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
