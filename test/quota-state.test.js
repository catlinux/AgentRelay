import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  clearExhausted, fechaDeRenovacion, getQuotaState, isAvailable, isExhausted, lastQuotaEvent, loadQuota,
  markCredentialInvalid, markQuotaAvailable, markQuotaExhausted,
} from '../src/quota-state.js';

function makeHome() {
  const root = mkdtempSync(path.join(os.tmpdir(), 'agentrelay-quota-state-'));
  const home = path.join(root, 'home');
  const previous = process.env.AGENTRELAY_HOME;
  process.env.AGENTRELAY_HOME = home;
  return {
    home,
    cleanup() {
      if (previous === undefined) delete process.env.AGENTRELAY_HOME;
      else process.env.AGENTRELAY_HOME = previous;
      rmSync(root, { recursive: true, force: true });
    },
  };
}

test('guarda el reset indicado por el error con un minuto de margen', () => {
  const context = makeHome();
  try {
    const now = new Date('2026-10-09T10:00:00.000Z');
    const record = markQuotaExhausted('vendor/model', {
      home: context.home, now, errorText: '{"resets_in_seconds": 120}', reason: 'sin cuota',
    });
    assert.equal(record.until, new Date(now.getTime() + 180_000).toISOString());
    assert.equal(record.fuente, 'error');
    assert.equal(record.resetKnown, true);
    assert.equal(record.strikes, 1);
    assert.deepEqual(getQuotaState('vendor/model', { home: context.home, now }), {
      state: 'exhausted', until: new Date(now.getTime() + 180_000), source: 'error',
    });
    assert.deepEqual(lastQuotaEvent(loadQuota(context.home), 'vendor/model'), {
      at: now.toISOString(), id: 'vendor/model', event: 'agotada', until: record.until,
      resetKnown: true, reason: 'sin cuota',
    });
  } finally { context.cleanup(); }
});

test('aplica backoff de 10, 30 y 60 minutos y restablece la racha', () => {
  const context = makeHome();
  try {
    const now = new Date('2026-10-09T10:00:00.000Z');
    const first = markQuotaExhausted('vendor/model', { home: context.home, now });
    assert.equal(first.until, new Date(now.getTime() + 10 * 60_000).toISOString());
    assert.equal(first.fuente, 'estimacion');
    assert.equal(first.resetKnown, false);
    assert.equal(first.strikes, 1);

    const secondAt = new Date(now.getTime() + 10 * 60_000);
    const second = markQuotaExhausted('vendor/model', { home: context.home, now: secondAt });
    assert.equal(second.until, new Date(secondAt.getTime() + 30 * 60_000).toISOString());
    assert.equal(second.strikes, 2);

    const thirdAt = new Date(secondAt.getTime() + 30 * 60_000);
    const third = markQuotaExhausted('vendor/model', { home: context.home, now: thirdAt });
    assert.equal(third.until, new Date(thirdAt.getTime() + 60 * 60_000).toISOString());
    assert.equal(third.strikes, 3);
    assert.deepEqual(getQuotaState('vendor/model', { home: context.home, now: thirdAt }), {
      state: 'unknown', nextProbe: new Date(third.until),
    });

    assert.equal(markQuotaAvailable('vendor/model', { home: context.home, now: thirdAt }), true);
    assert.equal(getQuotaState('vendor/model', { home: context.home, now: thirdAt }).state, 'available');
    assert.equal(lastQuotaEvent(loadQuota(context.home), 'vendor/model').event, 'restablecida');
    const afterRecovery = markQuotaExhausted('vendor/model', { home: context.home, now: thirdAt });
    assert.equal(afterRecovery.until, new Date(thirdAt.getTime() + 10 * 60_000).toISOString());
    assert.equal(afterRecovery.strikes, 1);
  } finally { context.cleanup(); }
});

test('permite mantener fijo en diez minutos el reintento de Codex', () => {
  const context = makeHome();
  try {
    const now = new Date('2026-10-09T10:00:00.000Z');
    markQuotaExhausted('codex:chatgpt', { home: context.home, now, unknownDelayMs: 10 * 60_000 });
    const secondAt = new Date(now.getTime() + 10 * 60_000);
    const second = markQuotaExhausted('codex:chatgpt', {
      home: context.home, now: secondAt, unknownDelayMs: 10 * 60_000,
    });
    assert.equal(second.until, new Date(secondAt.getTime() + 10 * 60_000).toISOString());
    assert.equal(second.strikes, 2);
    assert.equal(second.fuente, 'estimacion');
  } finally { context.cleanup(); }
});

test('aplica la marca del proveedor al modelo y permite reintentar al vencer', () => {
  const context = makeHome();
  try {
    const now = new Date('2026-10-09T10:00:00.000Z');
    const provider = markQuotaExhausted('provider:vendor', {
      home: context.home, now, errorText: '{"resets_in_seconds": 120}',
    });
    assert.deepEqual(getQuotaState('vendor/model', { home: context.home, now }), {
      state: 'exhausted', until: new Date(provider.until), source: 'error',
    });
    assert.equal(isAvailable('vendor/model', new Date(now.getTime() + 179_999), { home: context.home }), false);
    assert.equal(isAvailable('vendor/model', new Date(provider.until), { home: context.home }), true);
  } finally { context.cleanup(); }
});

test('isExhausted y clearExhausted trabajan sobre quota.json y el registro se limita a 30', () => {
  const context = makeHome();
  try {
    const now = new Date('2026-10-09T10:00:00.000Z');
    markQuotaExhausted('vendor/model', { home: context.home, now });
    assert.equal(isExhausted(loadQuota(context.home), 'vendor/model', now), true);
    assert.equal(isExhausted(loadQuota(context.home), 'vendor/model', new Date(now.getTime() + 10 * 60_000)), false);
    assert.equal(clearExhausted(context.home, 'vendor/model'), true);
    assert.equal(clearExhausted(context.home, 'vendor/model'), false);
    for (let i = 0; i < 40; i += 1) markQuotaExhausted(`vendor/m${i}`, { home: context.home, now });
    assert.equal(loadQuota(context.home).quotaLog.length, 30);
  } finally { context.cleanup(); }
});

test('registra de dónde sale la fecha: servidor, error o estimación', () => {
  const context = makeHome();
  try {
    const now = new Date('2026-10-09T10:00:00.000Z');
    const resetAt = new Date(now.getTime() + 20 * 24 * 60 * 60_000);

    const servidor = markQuotaExhausted('vendor/servidor', { home: context.home, now, resetAt });
    assert.equal(servidor.fuente, 'servidor');
    assert.equal(servidor.resetKnown, true);
    assert.equal(servidor.source, undefined);
    assert.equal(servidor.until, resetAt.toISOString());
    assert.deepEqual(getQuotaState('vendor/servidor', { home: context.home, now }), {
      state: 'exhausted', until: resetAt, source: 'servidor',
    });

    const error = markQuotaExhausted('vendor/error', {
      home: context.home, now, errorText: '{"resets_in_seconds": 120}',
    });
    assert.equal(error.fuente, 'error');
    assert.equal(error.resetKnown, true);
    assert.equal(error.until, new Date(now.getTime() + 180_000).toISOString());
    assert.deepEqual(getQuotaState('vendor/error', { home: context.home, now }), {
      state: 'exhausted', until: new Date(now.getTime() + 180_000), source: 'error',
    });

    const estimacion = markQuotaExhausted('vendor/estimacion', { home: context.home, now });
    assert.equal(estimacion.fuente, 'estimacion');
    assert.equal(estimacion.resetKnown, false);
    assert.equal(estimacion.until, new Date(now.getTime() + 10 * 60_000).toISOString());
    assert.deepEqual(getQuotaState('vendor/estimacion', { home: context.home, now }), {
      state: 'unknown', nextProbe: new Date(estimacion.until),
    });
  } finally { context.cleanup(); }
});

test('admite renovaciones de hasta 35 días y descarta las más lejanas', () => {
  const context = makeHome();
  try {
    const now = new Date('2026-10-09T10:00:00.000Z');
    const twentyDays = new Date(now.getTime() + 20 * 24 * 60 * 60_000);
    const twenty = markQuotaExhausted('vendor/veinte', { home: context.home, now, resetAt: twentyDays });
    assert.equal(twenty.fuente, 'servidor');
    assert.equal(twenty.until, twentyDays.toISOString());

    const forty = markQuotaExhausted('vendor/cuarenta', {
      home: context.home, now, resetAt: new Date(now.getTime() + 40 * 24 * 60 * 60_000),
    });
    assert.equal(forty.fuente, 'estimacion');
    assert.equal(forty.until, new Date(now.getTime() + 10 * 60_000).toISOString());

    const texto = markQuotaExhausted('vendor/texto', { home: context.home, now, errorText: 'try again in 20 days' });
    assert.equal(texto.fuente, 'error');
    assert.equal(texto.until, new Date(now.getTime() + 20 * 24 * 60 * 60_000 + 60_000).toISOString());

    const textoLejano = markQuotaExhausted('vendor/texto-lejano', { home: context.home, now, errorText: 'try again in 40 days' });
    assert.equal(textoLejano.fuente, 'estimacion');
  } finally { context.cleanup(); }
});

test('los registros antiguos sin fuente se leen como antes', () => {
  const context = makeHome();
  try {
    const now = new Date('2026-10-09T10:00:00.000Z');
    const until = new Date(now.getTime() + 60 * 60_000);
    mkdirSync(context.home, { recursive: true });
    writeFileSync(path.join(context.home, 'quota.json'), JSON.stringify({ exhausted: {
      'vendor/error': { at: now.toISOString(), until: until.toISOString(), resetKnown: true, source: 'error' },
      'vendor/backoff': { at: now.toISOString(), until: until.toISOString(), resetKnown: false, source: 'backoff' },
      'vendor/sin-fecha': { at: now.toISOString(), until: until.toISOString(), resetKnown: false },
    }, quotaLog: [] }), 'utf8');

    assert.deepEqual(getQuotaState('vendor/error', { home: context.home, now }), {
      state: 'exhausted', until, source: 'error',
    });
    assert.deepEqual(getQuotaState('vendor/backoff', { home: context.home, now }), { state: 'unknown', nextProbe: until });
    assert.deepEqual(getQuotaState('vendor/sin-fecha', { home: context.home, now }), { state: 'unknown', nextProbe: until });
  } finally { context.cleanup(); }
});

test('markCredentialInvalid deja la credencial inutilizable hasta restablecerla', () => {
  const context = makeHome();
  try {
    const now = new Date('2026-10-09T10:00:00.000Z');
    const record = markCredentialInvalid('vendor/model', { home: context.home, now, reason: 'sesión caducada' });
    assert.deepEqual(record, { at: now.toISOString(), until: null, reason: 'sesión caducada', fuente: 'credencial' });
    assert.deepEqual(getQuotaState('vendor/model', { home: context.home, now }), { state: 'credential', since: now });
    assert.equal(isAvailable('vendor/model', now, { home: context.home }), false);
    assert.equal(isExhausted(loadQuota(context.home), 'vendor/model', now), true);
    assert.equal(lastQuotaEvent(loadQuota(context.home), 'vendor/model').event, 'credencial');

    markQuotaExhausted('provider:vendor', { home: context.home, now, errorText: '{"resets_in_seconds": 600}' });
    assert.equal(getQuotaState('vendor/model', { home: context.home, now }).state, 'credential');

    assert.equal(markQuotaAvailable('vendor/model', { home: context.home, now }), true);
    assert.equal(loadQuota(context.home).exhausted['vendor/model'], undefined);
    assert.equal(getQuotaState('vendor/model', { home: context.home, now }).state, 'exhausted');
    assert.equal(lastQuotaEvent(loadQuota(context.home), 'vendor/model').event, 'restablecida');

    markCredentialInvalid('codex:chatgpt', { home: context.home, now });
    assert.equal(clearExhausted(context.home, 'codex:chatgpt'), true);
    assert.equal(isExhausted(loadQuota(context.home), 'codex:chatgpt', now), false);
  } finally { context.cleanup(); }
});

test('fechaDeRenovacion elige la renovación más lejana de las ventanas agotadas', () => {
  const now = new Date('2026-10-09T10:00:00.000Z');
  const soon = new Date(now.getTime() + 60 * 60_000).toISOString();
  const later = new Date(now.getTime() + 2 * 60 * 60_000).toISOString();

  assert.equal(fechaDeRenovacion([], now), null);
  assert.equal(fechaDeRenovacion([{ usedPercent: 40, windowMinutes: 300, resetAt: soon }], now), null);
  assert.deepEqual(fechaDeRenovacion([{ usedPercent: 100, windowMinutes: 300, resetAt: soon }], now), new Date(soon));
  assert.deepEqual(fechaDeRenovacion([
    { usedPercent: 100, windowMinutes: 300, resetAt: soon },
    { usedPercent: 100, windowMinutes: 10_080, resetAt: later },
  ], now), new Date(later));
  assert.equal(fechaDeRenovacion([{ usedPercent: 100, windowMinutes: 300, resetAt: null }], now), null);
  assert.equal(fechaDeRenovacion([{ usedPercent: 100, windowMinutes: 300, resetAt: new Date(now.getTime() - 1000).toISOString() }], now), null);
});

test('quota.json se escribe de forma atómica y no deja archivos temporales', () => {
  const context = makeHome();
  try {
    const now = new Date('2026-10-09T10:00:00.000Z');
    markQuotaExhausted('vendor/model', { home: context.home, now, errorText: '{"resets_in_seconds": 120}' });
    markCredentialInvalid('vendor/otra', { home: context.home, now });
    markQuotaAvailable('vendor/otra', { home: context.home, now });
    assert.equal(existsSync(path.join(context.home, 'quota.json')), true);
    assert.deepEqual(readdirSync(context.home).filter((name) => name.endsWith('.tmp')), []);
  } finally { context.cleanup(); }
});
