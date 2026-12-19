import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EXECUTOR_DEFAULTS } from '../src/config.js';
import { executorFor, parsePaidEntry, pickEntry, routeEntries } from '../src/router.js';
import './aislar.js';

test('routeEntries ordena Luna gratis, freeOrder y entradas de pago sin duplicados', () => {
  const entries = routeEntries({
    config: {
      executor: { type: 'codex', model: 'gpt-custom' },
      routing: {
        freeOrder: ['opencode:provider/free-a', 'opencode:provider/free-b', 'opencode:provider/free-a'],
        paidOrder: ['opencode:provider/free-a', 'opencode:fake/paid-a', 'opencode:fake/paid-a', 'codex:gpt-custom', 'codex-api:gpt-paid', 'opencode:provider/paid'],
      },
    },
  });

  assert.deepEqual(entries.map((entry) => entry.key), [
    'codex:gpt-custom',
    'opencode:provider/free-a',
    'opencode:provider/free-b',
    'opencode:fake/paid-a',
    'codex-api:gpt-paid',
    'opencode:provider/paid',
  ]);
  assert.equal(entries[0].quotaId, 'codex:chatgpt');
  assert.deepEqual(entries[1], {
    key: 'opencode:provider/free-a', type: 'opencode', model: 'provider/free-a', api: false, paid: false,
    quotaId: 'provider/free-a', tier: null, trainsOnData: null, label: 'provider/free-a (gratis)',
  });
});

test('con antigravityPlan pro y el orden por defecto añade Claude Sonnet 5.5', () => {
  const entries = routeEntries({
    config: {
      executor: { type: 'opencode', model: 'configured' },
      routing: { freeOrder: ['antigravity:auto'], antigravityPlan: 'pro', antigravity: true, paidOrder: [] },
    },
  });
  const antigravity = entries.filter((entry) => entry.type === 'antigravity');
  assert.deepEqual(antigravity.map((entry) => entry.key), ['antigravity:auto', 'antigravity:claude-sonnet-5-5']);
  for (const entry of antigravity) assert.match(entry.label, /\(incluida en Google AI Pro\)$/);
  assert.equal(antigravity[1].quotaId, 'antigravity:claude');

  const free = routeEntries({
    config: {
      executor: { type: 'opencode' },
      routing: { freeOrder: ['antigravity:auto'], antigravityPlan: 'free', antigravity: true, paidOrder: [] },
    },
  });
  assert.match(free.find((entry) => entry.key === 'antigravity:auto').label, /cuota semanal gratuita de Google/);
});

test('con antigravityPlan pro se respeta un freeOrder personalizado', () => {
  const entries = routeEntries({
    config: {
      executor: { type: 'opencode', model: 'configured' },
      routing: { freeOrder: ['opencode:provider/free-a'], antigravityPlan: 'pro', paidOrder: [] },
    },
  });
  assert.deepEqual(
    entries.filter((entry) => !entry.paid && entry.type !== 'codex').map((entry) => entry.key),
    ['opencode:provider/free-a'],
  );
});

test('routeEntries omite Antigravity salvo con routing.antigravity true', () => {
  const base = {
    executor: { type: 'opencode', model: 'configured' },
    routing: { freeOrder: ['antigravity:auto', 'opencode:provider/free-a'], paidOrder: [] },
  };
  for (const routing of [base.routing, { ...base.routing, antigravity: false }]) {
    const entries = routeEntries({ config: { ...base, routing } });
    assert.ok(!entries.some((entry) => entry.type === 'antigravity'));
    assert.deepEqual(entries.map((entry) => entry.key), ['codex:gpt-6-luna', 'opencode:provider/free-a']);
  }
  const activo = routeEntries({ config: { ...base, routing: { ...base.routing, antigravity: true } } });
  assert.deepEqual(activo.map((entry) => entry.key), ['codex:gpt-6-luna', 'antigravity:auto', 'opencode:provider/free-a']);
});

test('routeEntries mantiene freeOrder con cualquier esfuerzo', () => {
  for (const effort of [null, 'low', 'high', 'xhigh', 'max']) {
    const entries = routeEntries({
      config: {
        executor: { type: 'opencode', model: 'configured' },
        routing: { freeOrder: ['opencode:provider/free-a'], paidOrder: ['opencode:fake/paid-a'] },
      },
      effort,
    });

    assert.deepEqual(entries.map((entry) => entry.key), [
      'codex:gpt-6-luna', 'opencode:provider/free-a', 'opencode:fake/paid-a',
    ]);
  }
});

test('parsePaidEntry reconoce Codex API, OpenCode y rechaza una cadena inválida', () => {
  const codexApi = parsePaidEntry('codex-api:gpt-paid');
  assert.equal(codexApi.type, 'codex');
  assert.equal(codexApi.api, true);
  assert.equal(codexApi.paid, true);
  assert.equal(codexApi.quotaId, 'paid:codex-api:gpt-paid');

  const opencode = parsePaidEntry('opencode:deepseek/deepseek-v4-pro');
  assert.equal(opencode.type, 'opencode');
  assert.equal(opencode.api, false);
  assert.equal(opencode.paid, true);
  assert.equal(opencode.quotaId, 'paid:opencode:deepseek/deepseek-v4-pro');

  assert.equal(parsePaidEntry('cline:deepseek/model'), null);

  assert.equal(parsePaidEntry('not-an-executor'), null);
});

test('pickEntry descarta cuotas agotadas y entradas no utilizables, y respeta exclude', async () => {
  const entries = [
    { key: 'exhausted', quotaId: 'quota-exhausted' },
    { key: 'unusable', quotaId: 'quota-unusable' },
    { key: 'excluded', quotaId: 'quota-excluded' },
    { key: 'usable', quotaId: 'quota-usable' },
  ];
  const checked = [];
  const result = await pickEntry(entries, {
    isAvailable: (quotaId) => quotaId !== 'quota-exhausted',
    isUsable: async (entry) => {
      checked.push(entry.key);
      return entry.key === 'unusable' ? { ok: false, reason: 'modelo no disponible' } : { ok: true };
    },
    exclude: ['excluded'],
  });

  assert.equal(result.entry, entries[3]);
  assert.deepEqual(result.skipped, [
    { key: 'exhausted', reason: 'cuota agotada' },
    { key: 'unusable', reason: 'modelo no disponible' },
  ]);
  assert.deepEqual(checked, ['unusable', 'usable']);
});

test('executorFor conserva los ajustes del mismo tipo y usa los valores por defecto al cambiar', () => {
  const base = {
    type: 'opencode', command: ['node', 'fake-opencode.mjs'], provider: null, model: 'configured',
    thinking: 'high', timeoutSeconds: 45, network: false, extraArgs: ['--custom'],
  };
  const sameType = executorFor({ type: 'opencode', model: 'fake/free-a', api: false }, base);
  assert.deepEqual(sameType.command, base.command);
  assert.equal(sameType.model, 'fake/free-a');
  assert.equal(sameType.provider, null);
  assert.deepEqual(sameType.extraArgs, ['--custom']);

  const codexApi = executorFor({ type: 'codex', model: 'gpt-paid', api: true }, base);
  assert.equal(codexApi.command, EXECUTOR_DEFAULTS.codex.command);
  assert.equal(codexApi.provider, EXECUTOR_DEFAULTS.codex.provider);
  assert.deepEqual(codexApi.extraArgs, []);
  assert.equal(codexApi.apiFallback, false);
  assert.equal(codexApi.forceApi, true);

  const codexFree = executorFor({ type: 'codex', model: 'gpt-free', api: false }, base);
  assert.equal(executorFor({ type: 'codex', model: 'gpt-free', api: false }, { ...base, sandbox: false }).sandbox, false);
  assert.equal(codexFree.apiFallback, false);
  assert.equal(codexFree.forceApi, false);
});

test('los modelos con cuota agotada siguen en la lista y se descartan al elegir con su motivo', async () => {
  const entries = routeEntries({
    config: {
      executor: { type: 'opencode' },
      routing: { freeOrder: ['opencode:provider/a', 'opencode:provider/a2'], paidOrder: [] },
    },
  });
  assert.ok(entries.some((entry) => entry.model === 'provider/a'));
  const { entry, skipped } = await pickEntry(entries.filter((candidate) => candidate.type === 'opencode'), {
    isAvailable: (quotaId) => quotaId !== 'provider/a',
  });
  assert.equal(entry.model, 'provider/a2');
  assert.deepEqual(skipped.map((item) => item.reason), ['cuota agotada']);
});
