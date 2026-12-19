import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { canonicalSetting, parseSettingValue } from '../src/settings.js';

const bin = fileURLToPath(new URL('../bin/agentrelay.js', import.meta.url));
const temp = () => mkdtempSync(path.join(os.tmpdir(), 'agentrelay-settings-'));
function run(args, cwd, home, codexHome) {
  return spawnSync(process.execPath, [bin, ...args], { cwd, encoding: 'utf8', env: { ...process.env, AGENTRELAY_HOME: home, CODEX_HOME: codexHome, AGENTRELAY_NO_MIGRATE: '1' } });
}
function initRepo(dir) { execFileSync('git', ['init', '-q'], { cwd: dir }); }

test('aliases y valores españoles conservan su parsing', () => {
  assert.equal(canonicalSetting('effort'), 'executor.thinking');
  assert.equal(canonicalSetting('validation.timeoutSeconds'), 'validation.timeoutSeconds');
  for (const [input, expected] of [['bajo', 'low'], ['MEDIO', 'medium'], ['alto', 'high'], ['extremo', 'xhigh'], ['máximo', 'max'], ['ninguno', 'none']]) assert.deepEqual(parseSettingValue('effort', input), { value: expected });
  assert.deepEqual(parseSettingValue('timeout', '900'), { value: 900 });
  assert.deepEqual(parseSettingValue('model', 'default'), { unset: true });
  assert.throws(() => parseSettingValue('timeout', '0'), /número positivo/);
  assert.equal(canonicalSetting('level'), null);
});

test('routing admite alias y valida sus ajustes', () => {
  assert.equal(canonicalSetting('routing'), 'routing.mode');
  assert.equal(canonicalSetting('routing.mode'), 'routing.mode');
  assert.equal(canonicalSetting('routing.maxSwitches'), 'routing.maxSwitches');
  for (const input of ['off', 'no', 'desactivado']) assert.deepEqual(parseSettingValue('routing', input), { value: 'off' });
  for (const input of ['auto', 'automatico', 'automático']) assert.deepEqual(parseSettingValue('routing.mode', input), { value: 'auto' });
  assert.deepEqual(parseSettingValue('routing.maxSwitches', '20'), { value: 20 });
  assert.deepEqual(parseSettingValue('routing.maxSwitches', '0'), { value: 0 });
  assert.throws(() => parseSettingValue('routing.mode', 'si'), /off o auto/);
  assert.throws(() => parseSettingValue('routing.maxSwitches', '21'), /entero entre 0 y 20/);
  assert.throws(() => parseSettingValue('routing.maxSwitches', '1.5'), /entero entre 0 y 20/);
  assert.equal(canonicalSetting('routing.antigravity'), 'routing.antigravity');
  assert.equal(canonicalSetting('antigravity-en-ruta'), 'routing.antigravity');
  assert.deepEqual(parseSettingValue('routing.antigravity', 'true'), { value: true });
  assert.deepEqual(parseSettingValue('antigravity-en-ruta', 'FALSE'), { value: false });
  assert.throws(() => parseSettingValue('routing.antigravity', 'si'), /true o false/);
});

test('set routing auto --local actualiza la configuración del proyecto', () => {
  const dir = temp(), home = path.join(dir, 'home'), codexHome = path.join(dir, 'codex'), file = path.join(dir, 'agentrelay.config.json');
  try {
    initRepo(dir);
    const result = run(['set', 'routing', 'auto', '--local'], dir, home, codexHome);
    assert.equal(result.status, 0, result.stderr);
    assert.match(readFileSync(file, 'utf8'), /"mode": "auto",/);
    assert.match(readFileSync(file, 'utf8'), /"paidOrder": \[/);
    assert.match(readFileSync(file, 'utf8'), /"maxSwitches": 5,/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('set crea config.json desde la plantilla y conserva sus comentarios', () => {
  const dir = temp(), home = path.join(dir, 'home'), codexHome = path.join(dir, 'codex');
  try {
    const result = run(['set', 'timeout', '900'], dir, home, codexHome);
    assert.equal(result.status, 0, result.stderr);
    const text = readFileSync(path.join(home, 'config.json'), 'utf8');
    assert.match(text, /Configuración personal de AgentRelay/);
    assert.match(text, /"timeoutSeconds": 900,/);
    assert.ok(text.includes('// Para ajustes del proyecto, usa agentrelay.config.json'));
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('set conserva todos los comentarios existentes', () => {
  const dir = temp(), home = path.join(dir, 'home'), codexHome = path.join(dir, 'codex');
  try {
    mkdirSync(home, { recursive: true });
    const file = path.join(home, 'config.json');
    const original = '{\n  // comentario uno\n  "executor": {\n    "timeoutSeconds": 600, // comentario en línea\n    "thinking": "low"\n  },\n  // comentario dos\n  "report": {\n    // comentario anidado\n    "maxDiffChars": 1000\n  }\n}\n';
    writeFileSync(file, original);
    const result = run(['set', 'timeout', '900'], dir, home, codexHome);
    assert.equal(result.status, 0, result.stderr);
    const updated = readFileSync(file, 'utf8');
    for (const comment of ['// comentario uno', '// comentario en línea', '// comentario dos', '// comentario anidado']) assert.ok(updated.includes(comment));
    assert.match(updated, /"timeoutSeconds": 900,/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('set --project escribe agentrelay.config.json y --local es un alias', () => {
  const dir = temp(), home = path.join(dir, 'home'), codexHome = path.join(dir, 'codex'), file = path.join(dir, 'agentrelay.config.json');
  try {
    initRepo(dir);
    let result = run(['set', 'timeout', '900', '--project'], dir, home, codexHome);
    assert.equal(result.status, 0, result.stderr);
    assert.match(readFileSync(file, 'utf8'), /"timeoutSeconds": 900,/);
    assert.match(result.stdout, /solo en este proyecto: agentrelay\.config\.json/);
    result = run(['set', 'effort', 'alto', '--local'], dir, home, codexHome);
    assert.equal(result.status, 0, result.stderr);
    assert.match(readFileSync(file, 'utf8'), /"thinking": "high",/);
    assert.ok(!existsSync(path.join(dir, 'agentrelay.config.local.json')));
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('unset restaura la línea comentada de la plantilla', () => {
  const dir = temp(), home = path.join(dir, 'home'), codexHome = path.join(dir, 'codex');
  try {
    let result = run(['set', 'timeout', '900'], dir, home, codexHome);
    assert.equal(result.status, 0, result.stderr);
    result = run(['unset', 'timeout'], dir, home, codexHome);
    assert.equal(result.status, 0, result.stderr);
    const text = readFileSync(path.join(home, 'config.json'), 'utf8');
    assert.match(text, /\/\/ "timeoutSeconds": 1200,/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('cambiar executor.type elimina model, provider y command', () => {
  const dir = temp(), home = path.join(dir, 'home'), codexHome = path.join(dir, 'codex'), file = path.join(home, 'config.json');
  try {
    mkdirSync(home, { recursive: true });
    writeFileSync(file, '{\n  "executor": {\n    "type": "codex",\n    "model": "saved",\n    "provider": "p",\n    "command": "custom"\n  }\n}\n');
    const result = run(['set', 'executor', 'opencode'], dir, home, codexHome);
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /Se eliminaron model, provider y command/);
    const updated = readFileSync(file, 'utf8');
    assert.match(updated, /"type": "opencode"/);
    for (const key of ['model', 'provider', 'command']) assert.doesNotMatch(updated, new RegExp(`^\\s*"${key}"\\s*:`, 'm'));
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('un valor inválido no se guarda y restaura exactamente el archivo', () => {
  const dir = temp(), home = path.join(dir, 'home'), codexHome = path.join(dir, 'codex'), file = path.join(home, 'config.json');
  try {
    mkdirSync(home, { recursive: true });
    const original = '{\n  // comentario que debe sobrevivir al rollback\n  "report": { "maxDiffChars": 1000 }\n}\n';
    writeFileSync(file, original);
    const result = run(['set', 'executor', 'no-existe'], dir, home, codexHome);
    assert.equal(result.status, 1);
    assert.equal(readFileSync(file, 'utf8'), original);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('unset también puede escribir la configuración del proyecto', () => {
  const dir = temp(), home = path.join(dir, 'home'), codexHome = path.join(dir, 'codex'), file = path.join(dir, 'agentrelay.config.json');
  try {
    initRepo(dir);
    writeFileSync(file, '{\n  "executor": {\n    "timeoutSeconds": 600\n  }\n}\n');
    const result = run(['unset', 'timeout', '--project'], dir, home, codexHome);
    assert.equal(result.status, 0, result.stderr);
    assert.match(readFileSync(file, 'utf8'), /\/\/ "timeoutSeconds": 1200,/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('revisión cruzada y revisor admiten alias y validan sus valores', () => {
  assert.equal(canonicalSetting('revision-cruzada'), 'policy.crossReview');
  assert.equal(canonicalSetting('policy.crossReview'), 'policy.crossReview');
  assert.equal(canonicalSetting('revisor'), 'policy.crossReviewer');
  assert.equal(canonicalSetting('policy.crossReviewer'), 'policy.crossReviewer');
  for (const [input, expected] of [['off', 'off'], ['no', 'off'], ['selective', 'selective'], ['selectiva', 'selective'], ['always', 'always'], ['siempre', 'always'], ['ALWAYS', 'always']]) {
    assert.deepEqual(parseSettingValue('revision-cruzada', input), { value: expected });
  }
  for (const value of ['antigravity', 'antigravity:gemini-2.5-pro', 'claude', 'claude:opus']) {
    assert.deepEqual(parseSettingValue('revisor', value), { value });
  }
  assert.throws(() => parseSettingValue('revision-cruzada', 'a veces'), /off, selective o always/);
  assert.throws(() => parseSettingValue('revisor', 'gemini'), /antigravity, antigravity:<modelo>, claude o claude:<modelo>/);
  assert.throws(() => parseSettingValue('revisor', 'claude:'), /policy\.crossReviewer/);
});

test('set revision-cruzada y revisor escriben la configuración de usuario', () => {
  const dir = temp(), home = path.join(dir, 'home'), codexHome = path.join(dir, 'codex'), file = path.join(home, 'config.json');
  try {
    let result = run(['set', 'revision-cruzada', 'selective'], dir, home, codexHome);
    assert.equal(result.status, 0, result.stderr);
    assert.match(readFileSync(file, 'utf8'), /"crossReview": "selective",/);
    result = run(['set', 'revisor', 'claude'], dir, home, codexHome);
    assert.equal(result.status, 0, result.stderr);
    assert.match(readFileSync(file, 'utf8'), /"crossReviewer": "claude",/);
    result = run(['set', 'policy.crossReview', 'siempre'], dir, home, codexHome);
    assert.equal(result.status, 0, result.stderr);
    assert.match(readFileSync(file, 'utf8'), /"crossReview": "always",/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
