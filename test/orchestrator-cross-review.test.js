import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { applyReview, crossReviewHooks, startRun } from '../src/orchestrator.js';
import { formatEvent } from '../src/events.js';
import { runDir } from '../src/store.js';
import { normalizeTask } from '../src/task.js';
import { baseTask, fakePlan, makeRepo, testConfig } from './helpers.js';

const GOOD = { write: { 'hello.txt': 'hi\n' } };

/** Revisor falso: guarda los argumentos y devuelve el veredicto pedido. */
function fakeReview(overrides = {}) {
  const calls = [];
  const revisar = async (options) => {
    calls.push(options);
    return {
      at: new Date().toISOString(),
      revisor: 'Antigravity',
      con: 'antigravity',
      modelo: null,
      cambiado: false,
      veredicto: 'ok',
      problemas: [],
      riesgos: [],
      error: null,
      durationMs: 1500,
      ...overrides,
    };
  };
  return { calls, revisar };
}

async function run(repo, { task = {}, config = {}, onEvent } = {}) {
  fakePlan(repo, { implement: GOOD });
  return startRun({
    root: repo.dir, task: normalizeTask(baseTask(task)), config: testConfig(config), onEvent,
  });
}

function report(repo, state) {
  return readFileSync(path.join(runDir(repo.dir, state.id), 'report.md'), 'utf8');
}

test('con la revisión cruzada desactivada no se llama al revisor', async () => {
  const repo = makeRepo();
  const { calls, revisar } = fakeReview();
  crossReviewHooks.revisar = revisar;
  try {
    const state = await run(repo);
    assert.equal(calls.length, 0);
    assert.equal(state.crossReview, undefined);
    assert.doesNotMatch(report(repo, state), /## Revisión cruzada/);
  } finally {
    crossReviewHooks.revisar = null;
    repo.cleanup();
  }
});

test('con la revisión cruzada siempre se guarda el resultado y aparece en el informe', async () => {
  const repo = makeRepo();
  const { calls, revisar } = fakeReview({ veredicto: 'dudas', problemas: ['falta un test'], riesgos: ['ninguno'] });
  crossReviewHooks.revisar = revisar;
  try {
    const events = [];
    const state = await run(repo, {
      config: { policy: { crossReview: 'always' } },
      onEvent: (event) => events.push(event),
    });

    assert.equal(calls.length, 1);
    assert.equal(calls[0].base, state.baseline.head);
    assert.equal(calls[0].crossReviewer, 'antigravity');
    assert.equal(calls[0].maxDiffChars, 60000);
    assert.deepEqual(calls[0].ejecutor, { type: 'opencode', model: 'fake-model' });

    assert.equal(state.status, 'awaiting_review');
    assert.equal(state.crossReview.veredicto, 'dudas');
    assert.equal(state.crossReview.reason, 'la política revisa siempre');
    assert.ok(state.statusReasons.includes('revisión cruzada (Antigravity): dudas'));

    const text = report(repo, state);
    assert.match(text, /## Revisión cruzada\n\n- Revisor: Antigravity\n- Motivo: la política revisa siempre\n- Veredicto: \*\*dudas\*\*\n- Duración: 2 s\n\n\*\*Problemas:\*\*\n- falta un test\n\n\*\*Riesgos:\*\*\n- ninguno/);
    assert.ok(text.indexOf('## Revisión cruzada') < text.indexOf('## Intentos'));

    const types = events.map((event) => event.type);
    const start = events.find((event) => event.type === 'cross_review_start');
    assert.equal(start.reviewer, 'Antigravity');
    assert.equal(start.reason, 'la política revisa siempre');
    const done = events.find((event) => event.type === 'cross_review');
    assert.deepEqual(
      { reviewer: done.reviewer, verdict: done.verdict, problems: done.problems, risks: done.risks, error: done.error },
      { reviewer: 'Antigravity', verdict: 'dudas', problems: 1, risks: 1, error: null },
    );
    assert.ok(types.lastIndexOf('status') < types.indexOf('cross_review_start'));
  } finally {
    crossReviewHooks.revisar = null;
    repo.cleanup();
  }
});

test('un veredicto rechazar devuelve a revisión una ejecución aceptada', async () => {
  const repo = makeRepo();
  const { revisar } = fakeReview({ veredicto: 'rechazar', problemas: ['rompe la API'] });
  crossReviewHooks.revisar = revisar;
  try {
    const events = [];
    const state = await run(repo, {
      config: { policy: { review: 'on-failure', selfReview: { normal: 'none' }, crossReview: 'always' } },
      onEvent: (event) => events.push(event),
    });
    assert.equal(state.status, 'awaiting_review');
    assert.equal(state.acceptedBy, undefined);
    assert.ok(state.statusReasons.includes('revisión cruzada (Antigravity): rechazar'));

    const status = events.filter((event) => event.type === 'status').at(-1);
    assert.equal(status.status, 'awaiting_review');
    assert.match(report(repo, state), /pendiente de revisión[\s\S]*Veredicto: \*\*rechazar\*\*/);
  } finally {
    crossReviewHooks.revisar = null;
    repo.cleanup();
  }
});

test('un error del revisor no cambia el estado de la ejecución', async () => {
  const repo = makeRepo();
  const { revisar } = fakeReview({ veredicto: null, error: 'cuota agotada' });
  crossReviewHooks.revisar = revisar;
  try {
    const events = [];
    const state = await run(repo, {
      config: { policy: { review: 'on-failure', selfReview: { normal: 'none' }, crossReview: 'always' } },
      onEvent: (event) => events.push(event),
    });
    assert.equal(state.status, 'accepted');
    assert.equal(state.acceptedBy, 'policy');
    assert.equal(state.crossReview.error, 'cuota agotada');
    assert.ok(!state.statusReasons.some((reason) => reason.includes('revisión cruzada')));
    assert.equal(events.filter((event) => event.type === 'status').length, 1);
    assert.match(report(repo, state), /## Revisión cruzada\n\n- Revisor: Antigravity\n- Motivo: la política revisa siempre\n- Error: cuota agotada/);
  } finally {
    crossReviewHooks.revisar = null;
    repo.cleanup();
  }
});

test('una excepción inesperada del revisor queda anotada sin cambiar el estado', async () => {
  const repo = makeRepo();
  crossReviewHooks.revisar = async () => { throw new Error('boom'); };
  try {
    const state = await run(repo, {
      config: { policy: { review: 'on-failure', selfReview: { normal: 'none' }, crossReview: 'always' } },
    });
    assert.equal(state.status, 'accepted');
    assert.equal(state.crossReview.error, 'boom');
    assert.ok(!state.statusReasons.some((reason) => reason.includes('revisión cruzada')));
    assert.match(report(repo, state), /- Error: boom/);
  } finally {
    crossReviewHooks.revisar = null;
    repo.cleanup();
  }
});

test('la revisión cruzada se repite tras una corrección pedida por el orquestador', async () => {
  const repo = makeRepo();
  const { calls, revisar } = fakeReview();
  crossReviewHooks.revisar = revisar;
  try {
    fakePlan(repo, { implement: GOOD, fix: GOOD });
    const state = await startRun({
      root: repo.dir,
      task: normalizeTask(baseTask()),
      config: testConfig({ policy: { crossReview: 'always' } }),
    });
    assert.equal(calls.length, 1);

    const reviewed = await applyReview({ root: repo.dir, id: state.id, decision: 'fix', feedback: 'Revisa el texto' });
    assert.equal(calls.length, 2);
    assert.equal(reviewed.status, 'awaiting_review');
    assert.equal(reviewed.crossReview.veredicto, 'ok');
  } finally {
    crossReviewHooks.revisar = null;
    repo.cleanup();
  }
});

test('formatEvent muestra el inicio y el resultado de la revisión cruzada', () => {
  assert.equal(
    formatEvent({ type: 'cross_review_start', reviewer: 'Antigravity', reason: 'la política revisa siempre' }),
    '▶ Revisión cruzada con Antigravity (la política revisa siempre)',
  );
  assert.equal(
    formatEvent({ type: 'cross_review', reviewer: 'Antigravity', verdict: 'dudas', problems: 2, risks: 1, error: null }),
    '  · veredicto: dudas · 2 problema(s), 1 riesgo(s)',
  );
  assert.equal(
    formatEvent({ type: 'cross_review', reviewer: 'Antigravity', verdict: null, problems: 0, risks: 0, error: 'cuota agotada' }),
    '  · la revisión cruzada ha fallado: cuota agotada',
  );
});
