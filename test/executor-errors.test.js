import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readEvents } from '../src/events.js';
import { startRun } from '../src/orchestrator.js';
import { normalizeTask } from '../src/task.js';
import { classifyExecutorError } from '../src/executors/common.js';
import { isExhausted, loadQuota } from '../src/quota-state.js';
import { baseTask, fakePlan, makeRepo, testConfig } from './helpers.js';

test('clasifica errores de credenciales', () => {
  for (const text of ['401 Unauthorized', 'Authentication Fails', 'invalid API key', 'incorrect api key', 'invalid_api_key', 'Not logged in', 'Session expired']) {
    assert.equal(classifyExecutorError(text), 'credentials', text);
  }
});

test('clasifica una sesión de ChatGPT caducada y una clave de OpenCode no válida como credenciales', () => {
  for (const text of [
    'Your access token could not be refreshed because your refresh token has expired. Please log out and sign in again.',
    'Your access token could not be refreshed because your refresh token was revoked. Please log out and sign in again.',
    'Your access token could not be refreshed because your refresh token was already used. Please log out and sign in again.',
    'ChatGPT auth is missing an access token',
    'ChatGPT auth is missing a refresh token',
    'Error: Invalid credential',
    'Invalid credentials',
  ]) {
    assert.equal(classifyExecutorError(text), 'credentials', text);
  }
  // Un token de un servidor MCP no invalida la cuenta del ejecutor.
  assert.equal(classifyExecutorError('MCP OAuth refresh token was rejected'), null);
});

test('clasifica errores de cuota o saldo', () => {
  for (const text of [
    'insufficient_quota', 'Quota exceeded', 'exceeded your current quota', 'billing issue', 'insufficient balance', 'out of credits', 'payment required', 'HTTP 402',
    "You've hit your usage limit. Upgrade to Pro or try again in 3 hours",
    "You've reached your usage limit",
    'usage limit reached', 'usage_limit_reached',
    '5-hour usage limit', 'weekly usage limit',
    'Usage limit reached; try again at midnight',
    'plan limit',
  ]) {
    assert.equal(classifyExecutorError(text), 'quota', text);
  }
});

test('clasifica modelos no disponibles sin confundir errores normales', () => {
  for (const text of [
    'HTTP 410 Gone: model retired',
    'status: 404 endpoint not found',
    'HTTP 404 from /v1/models/example',
    'model not found',
    'model_not_found',
    'ProviderModelNotFoundError: provider/model',
    'unknown model provider/model',
    'no such model provider/model',
    'model provider/model is not available',
    'model provider/model not supported',
    'model deprecated',
    'model retired',
    'model is no longer available',
    'model is no longer supported',
    'model decommissioned',
  ]) {
    assert.equal(classifyExecutorError(text), 'unavailable', text);
  }
  for (const [text, kind] of [
    ['404', null],
    ['GET /unrelated-url returned 404', null],
    ['HTTP 404 from /v1/unrelated-resource', null],
    ['DeprecationWarning: Buffer() is deprecated', null],
    ['insufficient_quota; model not found', 'quota'],
    ['401 unauthorized; model not found', 'credentials'],
  ]) {
    assert.equal(classifyExecutorError(text), kind, text);
  }
});

test('no clasifica límites de velocidad ni errores normales', () => {
  for (const text of ['429', 'rate limit', 'too many requests', '429 too many requests', 'network timeout', 'at file.js:401', 'took 402 ms', '']) {
    assert.equal(classifyExecutorError(text), null, text);
  }
});

test('detiene errores de credenciales, cuota y modelo no disponible sin reintentos ni self-review', async () => {
  for (const [error, reason] of [
    ['invalid api key', /credenciales.*agentrelay doctor.*agentrelay login/],
    ['insufficient_quota', /cuota o saldo.*elige otro ejecutor\.[\s\S]*Alternativas \(no se cambia nada solo; elige una\):[\s\S]*agentrelay use codex[\s\S]*Con el enrutado automático \(agentrelay set routing auto\) este cambio se hace solo\./],
    ['ProviderModelNotFoundError: provider/model', /el modelo configurado ya no está disponible en el proveedor: elige otro con agentrelay use/],
  ]) {
    const repo = makeRepo();
    try {
      fakePlan(repo, { implement: { error, report: null } });
      const oldHome = process.env.AGENTRELAY_HOME;
      const oldExecutors = process.env.AGENTRELAY_EXECUTORS_DIR;
      process.env.AGENTRELAY_HOME = repo.dir;
      process.env.AGENTRELAY_EXECUTORS_DIR = repo.dir;
      let state;
      try {
        state = await startRun({
          root: repo.dir,
          task: normalizeTask(baseTask({ complexity: 'complex' })),
          config: testConfig({ level: 3 }),
        });
      } finally {
        if (oldHome === undefined) delete process.env.AGENTRELAY_HOME;
        else process.env.AGENTRELAY_HOME = oldHome;
        if (oldExecutors === undefined) delete process.env.AGENTRELAY_EXECUTORS_DIR;
        else process.env.AGENTRELAY_EXECUTORS_DIR = oldExecutors;
      }
      assert.equal(state.status, 'failed');
      assert.equal(state.attempts.length, 1);
      assert.equal(state.attempts[0].kind, 'implement');
      assert.match(state.statusReasons.join(' '), reason);
      const events = readEvents(repo.dir, state.id);
      assert.equal(events.some((event) => event.type === 'retry'), false);
      assert.equal(events.some((event) => event.type.startsWith('self_review')), false);
      assert.equal(repo.calls().length, 1);
    } finally {
      repo.cleanup();
    }
  }
});

test('un error normal continúa reintentándose', async () => {
  const repo = makeRepo();
  try {
    fakePlan(repo, {
      implement: { error: 'network timeout', report: null },
      fix: {},
    });
    const state = await startRun({
      root: repo.dir,
      task: normalizeTask(baseTask()),
      config: testConfig({ level: 3 }),
    });
    assert.deepEqual(state.attempts.slice(0, 2).map((attempt) => attempt.kind), ['implement', 'fix']);
    assert.equal(readEvents(repo.dir, state.id).some((event) => event.type === 'retry'), true);
  } finally {
    repo.cleanup();
  }
});

test('marca agotado un modelo de OpenCode cuando la ejecución falla por cuota', async () => {
  const repo = makeRepo();
  const home = `${repo.dir}/agentrelay-home`;
  const oldHome = process.env.AGENTRELAY_HOME;
  process.env.AGENTRELAY_HOME = home;
  try {
    const model = 'opencode/nemotron-3-ultra-free';
    fakePlan(repo, { implement: { error: 'insufficient_quota', report: null } });
    const state = await startRun({
      root: repo.dir,
      task: normalizeTask(baseTask()),
      config: testConfig({
        executor: { model },
      }),
    });

    assert.equal(state.status, 'failed');
    assert.equal(isExhausted(loadQuota(home), model), true);
  } finally {
    if (oldHome === undefined) delete process.env.AGENTRELAY_HOME;
    else process.env.AGENTRELAY_HOME = oldHome;
    repo.cleanup();
  }
});

test('un prompt mayor que el límite de tokens por minuto del plan es modelo no disponible, no cuota', () => {
  const text = 'Request too large for model `openai/gpt-oss-safeguard-20b` on tokens per minute (TPM): Limit 2000, Requested 7930, please reduce your message size. Upgrade to Dev Tier today at https://console.groq.com/settings/billing';
  assert.equal(classifyExecutorError(text), 'unavailable');
  assert.equal(classifyExecutorError('insufficient_quota'), 'quota');
});
