import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DEFAULT_CONFIG, loadConfig, parseJsonc } from '../src/config.js';
import { configTemplate } from '../src/config-template.js';
import { FAKE_CODEX } from './helpers.js';

const bin = fileURLToPath(new URL('../bin/agentrelay.js', import.meta.url));
const temp = () => mkdtempSync(path.join(os.tmpdir(), 'agentrelay-config-new-'));
function run(args, cwd, home, codexHome) {
  return spawnSync(process.execPath, [bin, ...args], { cwd, encoding: 'utf8', env: { ...process.env, AGENTRELAY_HOME: home, CODEX_HOME: codexHome, AGENTRELAY_NO_MIGRATE: '1' } });
}
function leaves(value, prefix = '', out = []) {
  if (value && typeof value === 'object' && !Array.isArray(value)) for (const [key, child] of Object.entries(value)) leaves(child, prefix ? `${prefix}.${key}` : key, out);
  else if (prefix) out.push(prefix);
  return out;
}

test('parseJsonc admite comentarios, cadenas, comas finales y BOM e informa línea y columna', () => {
  assert.deepEqual(parseJsonc('\uFEFF{\n "url": "https://host/a", // comentario\n "x": [1,],\n}', 'x.json'), { url: 'https://host/a', x: [1] });
  assert.deepEqual(parseJsonc('{"s":"/* no */ // no"}'), { s: '/* no */ // no' });
  assert.throws(() => parseJsonc('{\n  "x": }', 'bad.json'), /bad\.json \(línea 2, columna 8\)/);
});

test('capas y orígenes aplican usuario, proyecto, local y opciones', () => {
  const dir = temp(), home = path.join(dir, 'home');
  try {
    const user = path.join(home, 'config.json');
    mkdirSync(home, { recursive: true });
    writeFileSync(user, '{"executor":{"model":"user","timeoutSeconds":100}}');
    writeFileSync(path.join(dir, 'agentrelay.config.json'), '{"executor":{"model":"project","timeoutSeconds":200}}');
    writeFileSync(path.join(dir, 'agentrelay.config.local.json'), '{"validation":{"timeoutSeconds":300}}');
    const result = loadConfig({ cwd: dir, home, overrides: { executor: { timeoutSeconds: 500 } } });
    assert.equal(result.config.executor.model, 'project');
    assert.equal(result.config.executor.timeoutSeconds, 500);
    assert.equal(result.config.validation.timeoutSeconds, 300);
    assert.equal(result.origins['executor.model'], path.join(dir, 'agentrelay.config.json'));
    assert.equal(result.origins['executor.timeoutSeconds'], 'línea de comandos');
    assert.equal(result.sources.length, 3);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('valida valores con el origen y avisa de claves desconocidas con sugerencia', () => {
  const dir = temp();
  try {
    const file = path.join(dir, 'agentrelay.config.json');
    writeFileSync(file, '{"executor":{"timeoutSeconds":-1,"modle":"x"}}');
    assert.throws(() => loadConfig({ cwd: dir }), new RegExp(`${file.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}: executor.timeoutSeconds`));
    writeFileSync(file, '{"executor":{"modle":"x"}}');
    assert.match(loadConfig({ cwd: dir }).warnings.join(' '), /modle.*quizá quisiste decir model/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('la opción level de versiones anteriores se ignora con un aviso', () => {
  const dir = temp();
  try {
    const file = path.join(dir, 'agentrelay.config.json');
    writeFileSync(file, '{"level":4,"executor":{"model":"x"}}');
    const result = loadConfig({ cwd: dir, home: path.join(dir, 'home') });
    assert.equal(result.config.level, undefined);
    assert.equal(result.config.executor.model, 'x');
    assert.ok(result.warnings.some((warning) => warning.includes('La opción level ya no existe') && warning.includes(file)));
    assert.ok(!result.warnings.some((warning) => warning.includes('Clave desconocida level')));
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('avisa cuando existen archivos de configuración antiguos', () => {
  const dir = temp(), home = path.join(dir, 'home');
  try {
    mkdirSync(home, { recursive: true });
    const settings = path.join(home, 'settings.json');
    const local = path.join(dir, 'agentrelay.config.local.json');
    writeFileSync(settings, '{"level":2}');
    writeFileSync(local, '{"level":3}');
    const warnings = loadConfig({ cwd: dir, home }).warnings;
    assert.ok(warnings.includes(`Archivo antiguo ${settings}: ejecuta 'agentrelay config migrate'`));
    assert.ok(warnings.includes(`Archivo antiguo ${local}: ejecuta 'agentrelay config migrate'`));
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('valida estrictamente las familias de opciones y señala el archivo y la clave', () => {
  const dir = temp(), file = path.join(dir, 'agentrelay.config.json');
  try {
    const invalidValues = [
      [{ executor: { thinking: 'ultra' } }, 'executor.thinking'],
      [{ executor: { timeoutSeconds: 0 } }, 'executor.timeoutSeconds'],
      [{ executor: { extraArgs: [1] } }, 'executor.extraArgs'],
      [{ executor: { command: [1] } }, 'executor.command'],
      [{ validation: { timeoutSeconds: 0 } }, 'validation.timeoutSeconds'],
      [{ validation: { commands: 'npm test' } }, 'validation.commands'],
      [{ report: { maxDiffChars: 0 } }, 'report.maxDiffChars'],
      [{ report: { maxOutputChars: 1.5 } }, 'report.maxOutputChars'],
      [{ policy: { review: 'sometimes' } }, 'policy.review'],
      [{ policy: { maxRetries: -1 } }, 'policy.maxRetries'],
      [{ policy: { autoFix: 'yes' } }, 'policy.autoFix'],
      [{ policy: { requireValidation: 1 } }, 'policy.requireValidation'],
      [{ policy: { selfReview: { normal: 'high' } } }, 'policy.selfReview.normal'],
      [{ policy: { skipPassMaxFiles: -1 } }, 'policy.skipPassMaxFiles'],
      [{ policy: { crossReview: 'siempre' } }, 'policy.crossReview'],
      [{ policy: { crossReviewer: 'gemini:pro' } }, 'policy.crossReviewer'],
      [{ routing: [] }, 'routing'],
      [{ routing: { mode: 'manual' } }, 'routing.mode'],
      [{ routing: { freeOrder: ['codex:model'] } }, 'routing.freeOrder'],
      [{ routing: { freeOrder: ['opencode:'] } }, 'routing.freeOrder'],
      [{ routing: { paidOrder: ['openai:model'] } }, 'routing.paidOrder'],
      [{ routing: { paidOrder: ['codex:'] } }, 'routing.paidOrder'],
      [{ routing: { maxSwitches: 21 } }, 'routing.maxSwitches'],
      [{ routing: { antigravity: 'si' } }, 'routing.antigravity'],
    ];
    for (const [value, key] of invalidValues) {
      writeFileSync(file, JSON.stringify(value));
      assert.throws(() => loadConfig({ cwd: dir, home: path.join(dir, 'home') }), (error) => error.message.includes(file) && error.message.includes(key), key);
    }
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('routing tiene valores predeterminados y acepta valores válidos', () => {
  const dir = temp(), file = path.join(dir, 'agentrelay.config.json');
  try {
    const defaults = loadConfig({ cwd: dir, home: path.join(dir, 'home') }).config.routing;
    assert.deepEqual(defaults, {
      mode: 'off',
      freeOrder: ['antigravity:auto'],
      paidOrder: ['opencode:opencode-go/deepseek-v4.1-flash'],
      maxSwitches: 5,
      antigravityPlan: 'free',
      antigravity: false,
    });
    writeFileSync(file, JSON.stringify({ routing: { mode: 'auto', freeOrder: ['opencode:provider/free'], paidOrder: ['codex:gpt-6-luna', 'opencode:provider/paid'], maxSwitches: 0, antigravity: true } }));
    const result = loadConfig({ cwd: dir, home: path.join(dir, 'home') });
    assert.deepEqual(result.config.routing, {
      mode: 'auto', freeOrder: ['opencode:provider/free'], paidOrder: ['codex:gpt-6-luna', 'opencode:provider/paid'], maxSwitches: 0, antigravityPlan: 'free', antigravity: true,
    });
    assert.ok(!result.warnings.some((warning) => warning.includes('routing')));
    writeFileSync(file, JSON.stringify({ routing: { freeOrder: ['codex:model'] } }));
    assert.throws(() => loadConfig({ cwd: dir, home: path.join(dir, 'home') }), /routing\.freeOrder debe ser una lista de entradas antigravity:modelo u opencode:modelo válidas/);
    writeFileSync(file, JSON.stringify({ routing: { paidOrder: ['cline:deepseek/model'] } }));
    assert.throws(() => loadConfig({ cwd: dir, home: path.join(dir, 'home') }), /routing\.paidOrder debe ser una lista de entradas tipo:modelo válidas/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('migra configuraciones Cline a OpenCode sin modificar el archivo', () => {
  const dir = temp(), file = path.join(dir, 'agentrelay.config.json');
  const home = path.join(dir, 'home');
  try {
    for (const [oldModel, model, command] of [
      ['deepseek-v4-flash', 'deepseek/deepseek-flash', ['node', 'node_modules/cline/bin/cline']],
      ['deepseek-v4-pro', 'deepseek/deepseek-v4-pro', undefined],
    ]) {
      const source = JSON.stringify({ executor: { type: 'cline', model: oldModel, command, provider: 'deepseek', extraArgs: ['--old'] } });
      writeFileSync(file, source);
      const result = loadConfig({ cwd: dir, home });
      assert.deepEqual(result.config.executor, {
        ...DEFAULT_CONFIG.executor,
        type: 'opencode', command: 'opencode', provider: null, model, extraArgs: [],
      });
      assert.equal(result.warnings.filter((warning) => warning.includes('Cline se ha retirado')).length, 1);
      assert.ok(result.warnings.some((warning) => warning === `Cline se ha retirado: tu configuración se ha leído como OpenCode con ${model}. Cambia el archivo ${file} (agentrelay use opencode ${model}) para quitar este aviso.`));
      assert.equal(readFileSync(file, 'utf8'), source);
    }
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('migra perfiles Cline y avisa una vez por capa', () => {
  const dir = temp(), file = path.join(dir, 'agentrelay.config.json');
  const home = path.join(dir, 'home');
  try {
    const source = JSON.stringify({ profiles: {
      flash: { type: 'cline', model: 'deepseek-flash', thinking: 'high' },
      pro: { type: 'cline' },
    } });
    writeFileSync(file, source);
    const result = loadConfig({ cwd: dir, home });
    assert.deepEqual(result.config.profiles, {
      flash: { type: 'opencode', model: 'deepseek/deepseek-flash', thinking: 'high', command: 'opencode', provider: null, extraArgs: [] },
      pro: { type: 'opencode', model: 'deepseek/deepseek-v4-pro', command: 'opencode', provider: null, extraArgs: [] },
    });
    assert.equal(result.warnings.filter((warning) => warning.includes('Cline se ha retirado')).length, 1);
    assert.match(result.warnings.find((warning) => warning.includes('Cline se ha retirado')), /OpenCode con deepseek\/deepseek-flash/);
    assert.equal(readFileSync(file, 'utf8'), source);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('la plantilla comentada documenta routing', () => {
  const template = configTemplate({ scope: 'project' });
  assert.deepEqual(parseJsonc(template), {});
  assert.match(template, /"routing": \{/);
  assert.match(template, /"mode": "off",/);
  assert.match(template, /"freeOrder": \[/);
  assert.match(template, /"paidOrder": \[/);
  assert.match(template, /"maxSwitches": 5,/);
  assert.match(template, /executor\.apiFallback/);
});

test('plantillas comentadas parsean a objeto vacío y documentan cada hoja predeterminada', () => {
  const both = `${configTemplate({ scope: 'user' })}\n${configTemplate({ scope: 'project' })}`;
  assert.deepEqual(parseJsonc(configTemplate({ scope: 'user' })), {});
  for (const key of leaves(DEFAULT_CONFIG)) assert.ok(both.includes(`"${key.split('.').at(-1)}"`), `Falta documentar ${key}`);
});

test('config init, show, path y protección frente a sobrescritura', () => {
  const dir = temp(), home = path.join(dir, 'home');
  try {
    let result = run(['config', 'init'], dir, home);
    assert.equal(result.status, 0, result.stderr);
    const userFile = path.join(home, 'config.json');
    assert.ok(existsSync(userFile));
    assert.deepEqual(parseJsonc(readFileSync(userFile, 'utf8'), userFile), {});
    assert.match(run(['config'], dir, home).stdout, /executor\.model = "gpt-6-luna".*defecto del ejecutor codex/);
    assert.equal(run(['config', 'init'], dir, home).status, 1);
    assert.equal(run(['config', 'init', '--force'], dir, home).status, 0);
    assert.equal(run(['config', 'init', '--project'], dir, home).status, 0);
    const paths = run(['config', 'path'], dir, home).stdout;
    assert.match(paths, /Proyecto: .*existe/);
    assert.deepEqual(paths.trim().split(/\r?\n/).map((line) => line.split(':')[0]), ['Usuario', 'Proyecto']);
    writeFileSync(userFile, '{"executor":{"model":"gpt-5.5"}}');
    assert.match(run(['config'], dir, home).stdout, /executor\.model = "gpt-5\.5".*config\.json/);
    writeFileSync(path.join(dir, 'agentrelay.config.json'), '{"executor":{"model":"project-model"}}');
    assert.match(run(['config'], dir, home).stdout, /executor\.model = "project-model"/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('config init --local es alias de --project', () => {
  const dir = temp(), home = path.join(dir, 'home'), codexHome = path.join(dir, 'codex');
  try {
    const alias = run(['config', 'init', '--local'], dir, home, codexHome);
    assert.equal(alias.status, 0, alias.stderr);
    assert.ok(existsSync(path.join(dir, 'agentrelay.config.json')));
    assert.ok(!existsSync(path.join(dir, 'agentrelay.config.local.json')));
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('doctor muestra avisos de configuración sin cambiar su código de salida', () => {
  const dir = temp(), home = path.join(dir, 'home');
  try {
    execFileSync('git', ['init', '-q'], { cwd: dir });
    writeFileSync(path.join(dir, 'agentrelay.config.json'), JSON.stringify({ executor: { command: [process.execPath, FAKE_CODEX], modle: 'typo' } }));
    const result = spawnSync(process.execPath, [bin, '--cwd', dir, 'doctor'], {
      cwd: dir,
      encoding: 'utf8',
      env: { ...process.env, AGENTRELAY_HOME: home, FAKE_CODEX_LOGGED_IN: '1', FAKE_CODEX_LOG: path.join(dir, 'calls.log') },
    });
    assert.equal(result.status, 0, result.stdout + result.stderr);
    assert.match(result.stdout, /\[aviso\].*modle.*model/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('una configuración con Gemini CLI (retirado) se lee sin fallar y avisa', () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'agentrelay-gemini-retirado-'));
  try {
    writeFileSync(path.join(dir, 'agentrelay.config.json'), JSON.stringify({ executor: { type: 'gemini', model: 'auto' }, routing: { freeOrder: ['gemini:auto', 'antigravity:auto'] } }));
    const result = loadConfig({ cwd: dir, home: path.join(dir, 'home') });
    assert.equal(result.config.executor.type, 'codex');
    assert.deepEqual(result.config.routing.freeOrder, ['antigravity:auto']);
    assert.ok(result.warnings.some((w) => /Gemini CLI se ha retirado.*executor\.type/.test(w)));
    assert.ok(result.warnings.some((w) => /Gemini CLI se ha retirado.*freeOrder/.test(w)));
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('una configuración con modelos retirados de Antigravity los ignora y avisa', () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'agentrelay-antigravity-retirado-'));
  try {
    writeFileSync(path.join(dir, 'agentrelay.config.json'), JSON.stringify({ routing: { freeOrder: ['antigravity:claude-sonnet-4-6', 'antigravity:auto', 'antigravity:claude-opus-4-6', 'antigravity:gpt-oss-120b'] } }));
    const result = loadConfig({ cwd: dir, home: path.join(dir, 'home') });
    assert.deepEqual(result.config.routing.freeOrder, ['antigravity:auto']);
    assert.ok(result.warnings.some((w) => /Antigravity retiró Claude 4\.6 y GPT-OSS el 30-11-2026: se ignoran antigravity:claude-sonnet-4-6, antigravity:claude-opus-4-6, antigravity:gpt-oss-120b de routing\.freeOrder/.test(w)));
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('un plan de Antigravity desconocido se lee como free y avisa', () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'agentrelay-plan-antigravity-'));
  try {
    writeFileSync(path.join(dir, 'agentrelay.config.json'), JSON.stringify({ routing: { antigravityPlan: 'enterprise' } }));
    const result = loadConfig({ cwd: dir, home: path.join(dir, 'home') });
    assert.equal(result.config.routing.antigravityPlan, 'free');
    assert.ok(result.warnings.some((w) => /Plan de Antigravity no válido \("enterprise"\).*se lee como "free"/.test(w)));
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('un ejecutor antigravity con un modelo retirado se lee como auto y avisa', () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'agentrelay-antigravity-ejecutor-'));
  try {
    writeFileSync(path.join(dir, 'agentrelay.config.json'), JSON.stringify({ executor: { type: 'antigravity', model: 'claude-sonnet-4-6' } }));
    const result = loadConfig({ cwd: dir, home: path.join(dir, 'home') });
    assert.equal(result.config.executor.type, 'antigravity');
    assert.equal(result.config.executor.model, 'auto');
    assert.ok(result.warnings.some((w) => /Antigravity retiró Claude 4\.6 y GPT-OSS el 30-11-2026: .*executor\.model "claude-sonnet-4-6" y se lee como "auto"/.test(w)));
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
