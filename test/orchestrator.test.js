import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { applyReview, executorHooks, routerHooks, startRun } from '../src/orchestrator.js';
import { readEvents } from '../src/events.js';
import { listRunIds, runDir } from '../src/store.js';
import { normalizeTask } from '../src/task.js';
import { baseTask, fakePlan, git, makeRepo, testConfig } from './helpers.js';

const GOOD = { write: { 'hello.txt': 'hi\n' } };
const BAD = { write: { 'hello.txt': 'bye\n' } };

async function run(repo, { task = {}, config = {}, plan, allowDirty, orchestrator } = {}) {
  fakePlan(repo, plan);
  return startRun({
    root: repo.dir, task: normalizeTask(baseTask(task)), config: testConfig(config), allowDirty, orchestrator,
  });
}

function prompt(repo, state, n) {
  const attempt = state.attempts[n - 1];
  return readFileSync(path.join(runDir(repo.dir, state.id), `attempt-${n}-${attempt.kind}.prompt.md`), 'utf8');
}

/** Adaptador simulado: registra el tipo y escribe hello.txt al ejecutarse. */
function fakeExecutor(type, cwd, calls) {
  return {
    name: type,
    version: async () => `${type} 1.0.0`,
    authStatus: async () => ({ ok: true, message: '' }),
    listModels: async () => [],
    run: async () => {
      calls.push(type);
      writeFileSync(path.join(cwd, 'hello.txt'), 'hi\n');
      return {
        ok: true, exitCode: 0, timedOut: false, finishReason: 'completed',
        text: '', report: { status: 'done', needsEscalation: false, summary: 'ok', checks: [], issues: [], questions: [] },
        usage: null, model: { provider: null, id: 'auto' }, iterations: null, toolCalls: 0,
        durationMs: 1, error: null, rawOutput: '', rawError: '',
      };
    },
  };
}

test('implementa, valida y queda pendiente de revisión', async () => {
  const repo = makeRepo();
  try {
    const state = await run(repo, { plan: { implement: GOOD } });
    assert.equal(state.status, 'awaiting_review');
    assert.deepEqual(state.attempts.map((a) => a.kind), ['implement']);
    assert.equal(state.selfReview.mode, 'inline');
    assert.ok(state.lastCheck.passed);
    assert.deepEqual(state.lastCheck.files, [{ status: 'A', path: 'hello.txt' }]);
    assert.equal(state.attempts[0].report.status, 'done');
    assert.equal(state.usage.inputTokens, 1000);

    const text = prompt(repo, state, 1);
    assert.match(text, /AgentRelay-Phase: implement/);
    assert.match(text, /Self-review before finishing/);
    assert.match(text, /hello.txt contiene hi/);

    const dir = runDir(repo.dir, state.id);
    assert.match(readFileSync(path.join(dir, 'report.md'), 'utf8'), /pendiente de revisión/);
    assert.match(readFileSync(path.join(dir, 'diff.patch'), 'utf8'), /\+hi/);

    // Argumentos reales que recibe OpenCode.
    const [call] = repo.calls();
    assert.deepEqual(call.args.slice(0, 6), ['run', '--auto', '--format', 'json', '-m', 'fake-model']);
    assert.match(call.args[6], /^Read the file .* in the working directory and carry out the task it describes exactly\./);

    // AgentRelay no toca el índice ni crea commits en el repositorio del usuario.
    assert.equal(git(repo.dir, 'status', '--porcelain').trim(), '?? hello.txt');
    assert.equal(git(repo.dir, 'rev-list', '--count', 'HEAD').trim(), '1');
  } finally {
    repo.cleanup();
  }
});

test('normaliza effort y model opcionales de la tarea', () => {
  const defaults = normalizeTask(baseTask());
  assert.equal(defaults.effort, null);
  assert.equal(defaults.model, null);
  const task = normalizeTask(baseTask({ effort: 'high', model: 'modelo-tarea' }));
  assert.equal(task.effort, 'high');
  assert.equal(task.model, 'modelo-tarea');
  assert.throws(() => normalizeTask(baseTask({ effort: 'ultra' })), /"effort" debe ser none \| low \| medium \| high \| xhigh \| max/);
});

test('usa effort y model de la tarea solo para esa ejecución', async () => {
  const repo = makeRepo();
  try {
    const config = testConfig({ executor: { thinking: 'low', model: 'fake-model' } });
    const state = await run(repo, {
      task: { effort: 'high', model: 'modelo-tarea' }, config, plan: { implement: GOOD },
    });
    const [call] = repo.calls();
    assert.ok(call.args.includes('modelo-tarea'));
    assert.equal(state.task.effort, 'high');
    assert.equal(config.executor.model, 'fake-model');
    assert.equal(config.executor.thinking, 'low');
  } finally {
    repo.cleanup();
  }
});

test('task.executor ejecuta con ese ejecutor aunque la configuración diga otro', async () => {
  const repo = makeRepo();
  const calls = [];
  executorHooks.get = (type) => fakeExecutor(type, repo.dir, calls);
  try {
    const config = testConfig({ executor: { thinking: 'low', timeoutSeconds: 90, extraArgs: ['--viejo'], provider: 'openai' } });
    const state = await startRun({
      root: repo.dir, task: normalizeTask(baseTask({ executor: 'antigravity' })), config,
    });
    assert.equal(state.status, 'awaiting_review');
    assert.deepEqual(calls, ['antigravity']);
    assert.equal(state.config.executor.type, 'antigravity');
    assert.equal(state.config.executor.model, 'auto');
    assert.equal(state.config.executor.provider, null);
    assert.deepEqual(state.config.executor.extraArgs, []);
    // Se conservan los ajustes comunes del ejecutor configurado.
    assert.equal(state.config.executor.thinking, 'low');
    assert.equal(state.config.executor.timeoutSeconds, 90);
    // No se ha llamado al ejecutor configurado (opencode simulado).
    assert.deepEqual(repo.calls(), []);
    const report = readFileSync(path.join(runDir(repo.dir, state.id), 'report.md'), 'utf8');
    assert.match(report, /- Ejecutor: antigravity · auto/);
    // La configuración recibida no se modifica.
    assert.equal(config.executor.type, 'opencode');
    assert.equal(config.executor.model, 'fake-model');
  } finally {
    executorHooks.get = null;
    repo.cleanup();
  }
});

test('task.executor desactiva el enrutado automático', async () => {
  const repo = makeRepo();
  const calls = [];
  let routed = false;
  executorHooks.get = (type) => fakeExecutor(type, repo.dir, calls);
  routerHooks.entries = () => {
    routed = true;
    return [];
  };
  try {
    const state = await run(repo, {
      task: { executor: 'antigravity' },
      config: { routing: { mode: 'auto', paidOrder: [] } },
      plan: { implement: GOOD },
    });
    assert.equal(routed, false);
    assert.equal(state.route, undefined);
    assert.equal(state.config.executor.type, 'antigravity');
    assert.deepEqual(calls, ['antigravity']);
  } finally {
    executorHooks.get = null;
    routerHooks.entries = null;
    repo.cleanup();
  }
});

test('task.executor claude llega al adaptador claude con los comandos de validación', async () => {
  const repo = makeRepo();
  const calls = [];
  let recibido = null;
  executorHooks.get = (type) => {
    const adapter = fakeExecutor(type, repo.dir, calls);
    return {
      ...adapter,
      run: async (params) => {
        recibido = params;
        return adapter.run();
      },
    };
  };
  try {
    const state = await startRun({
      root: repo.dir, task: normalizeTask(baseTask({ executor: 'claude' })), config: testConfig(),
    });
    assert.equal(state.status, 'awaiting_review');
    assert.deepEqual(calls, ['claude']);
    assert.equal(state.config.executor.type, 'claude');
    assert.equal(state.config.executor.model, 'sonnet');
    assert.deepEqual(recibido.validationCommands, ['node check.js']);
  } finally {
    executorHooks.get = null;
    repo.cleanup();
  }
});

test('corrige automáticamente cuando fallan las validaciones', async () => {
  const repo = makeRepo();
  try {
    const state = await run(repo, { plan: { implement: BAD, fix: GOOD } });
    assert.deepEqual(state.attempts.map((a) => a.kind), ['implement', 'fix']);
    assert.equal(state.retriesUsed, 1);
    assert.equal(state.status, 'awaiting_review');
    const fixPrompt = prompt(repo, state, 2);
    assert.match(fixPrompt, /AgentRelay-Phase: fix/);
    assert.match(fixPrompt, /node check.js`: FAILED/);
  } finally {
    repo.cleanup();
  }
});

test('escala al orquestador al agotar los reintentos', async () => {
  const repo = makeRepo();
  try {
    const state = await run(repo, { plan: { implement: BAD, fix: BAD } });
    assert.equal(state.status, 'escalated');
    assert.equal(state.attempts.length, 3); // implementación + 2 correcciones (política por defecto)
    assert.match(state.statusReasons[0], /validaciones/);
  } finally {
    repo.cleanup();
  }
});

test('con review on-failure y sin self-review: aceptación automática si las validaciones pasan', async () => {
  const repo = makeRepo();
  try {
    const state = await run(repo, { config: { policy: { review: 'on-failure', selfReview: { normal: 'none' } } }, plan: { implement: GOOD } });
    assert.equal(state.status, 'accepted');
    assert.equal(state.acceptedBy, 'policy');
    assert.equal(state.selfReview.mode, 'none');
    assert.doesNotMatch(prompt(repo, state, 1), /Self-review before finishing/);
  } finally {
    repo.cleanup();
  }
});

test('con autoFix desactivado: los fallos van al orquestador sin corrección automática', async () => {
  const repo = makeRepo();
  try {
    const state = await run(repo, { config: { policy: { autoFix: false } }, plan: { implement: BAD } });
    assert.equal(state.status, 'awaiting_review');
    assert.equal(state.attempts.length, 1);
  } finally {
    repo.cleanup();
  }
});

test('self-review en pasada separada para tareas complejas', async () => {
  const repo = makeRepo();
  try {
    const state = await run(repo, {
      task: { complexity: 'complex' },
      plan: { implement: { write: { 'hello.txt': 'hi\n', 'notes.md': 'x\n' } }, 'self-review': {} },
    });
    assert.deepEqual(state.attempts.map((a) => a.kind), ['implement', 'self-review']);
    assert.equal(state.selfReview.pass.run, true);
    const reviewPrompt = prompt(repo, state, 2);
    assert.match(reviewPrompt, /AgentRelay-Phase: self-review/);
    assert.match(reviewPrompt, /\+hi/);
    assert.match(reviewPrompt, /node check.js`: PASSED/);
  } finally {
    repo.cleanup();
  }
});

test('omite la pasada separada cuando es redundante', async () => {
  const repo = makeRepo();
  try {
    const state = await run(repo, { task: { complexity: 'complex' }, plan: { implement: GOOD } });
    assert.deepEqual(state.attempts.map((a) => a.kind), ['implement']);
    assert.equal(state.selfReview.pass.run, false);
    assert.match(state.selfReview.pass.reason, /cubierto por validaciones/);
  } finally {
    repo.cleanup();
  }
});

test('escala sin reintentar cuando el ejecutor está bloqueado', async () => {
  const repo = makeRepo();
  try {
    const state = await run(repo, { plan: { implement: { report: { status: 'blocked', questions: ['¿Qué formato?'] } } } });
    assert.equal(state.status, 'escalated');
    assert.equal(state.attempts.length, 1);
  } finally {
    repo.cleanup();
  }
});

test('reintenta cuando el ejecutor falla', async () => {
  const repo = makeRepo();
  try {
    const state = await run(repo, {
      plan: { implement: { error: 'network timeout', report: null }, fix: GOOD },
    });
    assert.equal(state.attempts[0].ok, false);
    assert.deepEqual(state.attempts.map((a) => a.kind), ['implement', 'fix']);
    assert.equal(state.status, 'awaiting_review');
  } finally {
    repo.cleanup();
  }
});

test('detecta cambios en archivos protegidos', async () => {
  const repo = makeRepo();
  try {
    const state = await run(repo, {
      task: { doNotModify: ['check.js'] },
      plan: { implement: { write: { 'hello.txt': 'hi\n', 'check.js': 'process.exit(0)\n' } } },
    });
    assert.equal(state.status, 'escalated');
    assert.deepEqual(state.lastCheck.scopeViolations, ['check.js']);
    assert.match(prompt(repo, state, 2), /must not be modified/);
  } finally {
    repo.cleanup();
  }
});

test('rechaza un repositorio con cambios salvo --allow-dirty', async () => {
  const repo = makeRepo();
  try {
    writeFileSync(path.join(repo.dir, 'pending.txt'), 'x');
    await assert.rejects(run(repo, { plan: { implement: GOOD } }), /sin confirmar/);
    const state = await run(repo, { plan: { implement: GOOD }, allowDirty: true });
    assert.deepEqual(state.baseline.pendingAtStart, ['?? pending.txt']);
  } finally {
    repo.cleanup();
  }
});

test('guarda el orquestador que lanza la ejecución y el que la revisa', async () => {
  const repo = makeRepo();
  const otro = makeRepo();
  try {
    const state = await run(repo, { plan: { implement: GOOD }, orchestrator: 'claude-code' });
    assert.equal(state.orchestrator, 'claude-code');
    const defaultState = await run(otro, { plan: { implement: GOOD } });
    assert.equal(defaultState.orchestrator, 'terminal');

    const dir = runDir(repo.dir, state.id);
    assert.match(readFileSync(path.join(dir, 'report.md'), 'utf8'), /^## Orquestación$/m);
    assert.match(readFileSync(path.join(dir, 'report.md'), 'utf8'), /^\*\*Orquestador:\*\* Claude Code$/m);

    const reviewed = await applyReview({ root: repo.dir, id: state.id, decision: 'accept', by: 'antigravity' });
    assert.equal(reviewed.reviews.at(-1).by, 'antigravity');
    assert.match(readFileSync(path.join(dir, 'report.md'), 'utf8'), /## Revisiones\n\n- \d{2}-\d{2} \d{2}:\d{2} · accept · Antigravity/);
  } finally {
    repo.cleanup();
    otro.cleanup();
  }
});

test('revisión: corrección solicitada por el orquestador y aceptación con validación final', async () => {
  const repo = makeRepo();
  try {
    let state = await run(repo, { plan: { implement: GOOD, fix: { write: { 'hello.txt': 'hi\n', 'README.md': 'doc\n' } } } });
    assert.equal(state.status, 'awaiting_review');

    await assert.rejects(applyReview({ root: repo.dir, id: state.id, decision: 'fix' }), /feedback/);
    state = await applyReview({ root: repo.dir, id: state.id, decision: 'fix', feedback: 'Añade un README.md' });
    assert.equal(state.status, 'awaiting_review');
    assert.equal(state.attempts[1].kind, 'fix');
    assert.equal(state.attempts[1].feedback, 'Añade un README.md');
    assert.ok(state.statusReasons.includes('corrección solicitada por el orquestador'));
    assert.match(prompt(repo, state, 2), /Añade un README.md/);

    // La aceptación ejecuta la validación final.
    writeFileSync(path.join(repo.dir, 'hello.txt'), 'roto\n');
    await assert.rejects(applyReview({ root: repo.dir, id: state.id, decision: 'accept' }), /validación final/);
    writeFileSync(path.join(repo.dir, 'hello.txt'), 'hi\n');
    state = await applyReview({ root: repo.dir, id: state.id, decision: 'accept' });
    assert.equal(state.status, 'accepted');
    assert.equal(state.acceptedBy, 'orchestrator');
    await assert.rejects(applyReview({ root: repo.dir, id: state.id, decision: 'reject' }), /cerrada/);
  } finally {
    repo.cleanup();
  }
});

test('revisión: límite de reintentos y escalado', async () => {
  const repo = makeRepo();
  try {
    let state = await run(repo, { config: { policy: { maxRetries: 1, skipPassMaxFiles: 0, selfReview: { normal: 'pass' } } }, plan: { implement: GOOD, 'self-review': {}, fix: GOOD } });
    state = await applyReview({ root: repo.dir, id: state.id, decision: 'fix', feedback: 'Otra vez' });
    await assert.rejects(
      applyReview({ root: repo.dir, id: state.id, decision: 'fix', feedback: 'Y otra' }),
      /máximo de reintentos/,
    );
    state = await applyReview({ root: repo.dir, id: state.id, decision: 'escalate', feedback: 'Lo hago yo' });
    assert.equal(state.status, 'escalated');
  } finally {
    repo.cleanup();
  }
});

test('falla pronto si el ejecutor no está disponible', async () => {
  const repo = makeRepo();
  try {
    await assert.rejects(
      run(repo, { config: { executor: { command: [process.execPath, 'no-existe.mjs'] } }, plan: {} }),
      /no está disponible/,
    );
    assert.equal(existsSync(path.join(repo.dir, '.agentrelay')), false);
  } finally {
    repo.cleanup();
  }
});

test('falla antes de crear una ejecución si el modelo no está disponible', async () => {
  const repo = makeRepo();
  try {
    await assert.rejects(
      run(repo, { config: { executor: { model: 'missing-model' } }, plan: { implement: GOOD } }),
      /missing-model.*agentrelay use opencode/,
    );
    assert.deepEqual(listRunIds(repo.dir), []);
    assert.equal(existsSync(path.join(repo.dir, '.agentrelay')), false);

    const state = await run(repo, {
      config: { executor: { model: 'fake-model' } },
      plan: { implement: GOOD },
    });
    assert.equal(state.status, 'awaiting_review');
    assert.equal(listRunIds(repo.dir).length, 1);
  } finally {
    repo.cleanup();
  }
});

test('registra eventos estructurados en events.ndjson y los emite en orden', async () => {
  const repo = makeRepo();
  try {
    fakePlan(repo, { implement: GOOD });
    const received = [];
    const state = await startRun({
      root: repo.dir,
      task: normalizeTask(baseTask()),
      config: testConfig(),
      onEvent: (event) => received.push(event),
    });

    const events = readEvents(repo.dir, state.id);
    assert.deepEqual(
      events.filter((e) => e.type !== 'activity').map((e) => e.type),
      ['run_start', 'attempt_start', 'attempt_end', 'check_start', 'validation', 'check', 'status'],
    );
    const tool = events.find((e) => e.type === 'activity' && e.kind === 'tool');
    assert.ok(tool);
    assert.equal(tool.detail, 'hello.txt');
    assert.equal(received.length, events.length);
  } finally {
    repo.cleanup();
  }
});

test('references: el ejecutor recibe las guías en el prompt, no puede tocarlas y una ruta inexistente se rechaza antes de empezar', async () => {
  const repo = makeRepo();
  try {
    await assert.rejects(run(repo, { task: { references: ['docs/no-existe.md'] }, plan: { implement: GOOD } }), /No existen estos archivos de "references": docs\/no-existe\.md/);
    assert.deepEqual(listRunIds(repo.dir), [], 'no se crea ninguna ejecución');
    await assert.rejects(run(repo, { task: { references: ['../fuera.md'] }, plan: { implement: GOOD } }), /solo admite archivos del repositorio: \.\.\/fuera\.md/);
    await assert.rejects(run(repo, { task: { references: [path.join(os.tmpdir(), 'x.md')] }, plan: { implement: GOOD } }), /solo admite archivos del repositorio/);

    writeFileSync(path.join(repo.dir, 'guia.md'), 'Usa siempre minúsculas.\n');
    git(repo.dir, 'add', 'guia.md');
    git(repo.dir, 'commit', '-q', '-m', 'guia');
    const ok = await run(repo, { task: { references: ['guia.md'] }, plan: { implement: GOOD } });
    assert.equal(ok.status, 'awaiting_review');
    assert.match(prompt(repo, ok, 1), /## Reference documents\nRead these files before starting and follow them; they are guidance, do not modify them:\n- guia\.md/);
    git(repo.dir, 'reset', '-q', '--hard');
    git(repo.dir, 'clean', '-qfd', '-e', '.agentrelay');

    const touched = await run(repo, {
      task: { references: ['guia.md'] },
      plan: { implement: { write: { 'hello.txt': 'hi\n', 'guia.md': 'cambiada\n' } } },
    });
    assert.deepEqual(touched.lastCheck.scopeViolations, ['guia.md']);
  } finally {
    repo.cleanup();
  }
});

test('references: una tarea sin guías no añade la sección al prompt', async () => {
  const repo = makeRepo();
  try {
    const state = await run(repo, { plan: { implement: GOOD } });
    assert.doesNotMatch(prompt(repo, state, 1), /Reference documents/);
  } finally {
    repo.cleanup();
  }
});
