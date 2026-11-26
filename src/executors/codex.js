// Adaptador para OpenAI Codex CLI (paquete npm "@openai/codex" o la extensión
// de OpenAI para VS Code).
//
// Se ejecuta en modo no interactivo con salida JSONL (codex exec --json) y usa
// el inicio de sesión de ChatGPT del usuario: no necesita claves de API. El
// prompt completo se guarda en un archivo y a Codex se le pasa una instrucción
// corta de una línea que le indica leerlo. El informe final se pide con un
// esquema JSON (--output-schema) para que llegue siempre con el mismo formato.

import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
import { runInteractive, runProcess } from '../proc.js';
import { classifyExecutorError, clip, extractAgentReport, firstLine, instructionFor, makeLineHandler, maskSecrets, relativize, tail } from './common.js';
import { agentrelayHome } from '../config.js';
import { fechaDeRenovacion, isExhausted, loadQuota, markQuotaAvailable, markQuotaExhausted } from '../quota-state.js';
import { cuentaActiva, entornoCuenta, hayOtraCuentaConCuota, quotaIdCuenta } from '../cuentas.js';

export const name = 'codex';

export function apiProfileDir() {
  return path.join(agentrelayHome(), 'codex-api');
}

export function hasApiProfile() {
  return existsSync(path.join(apiProfileDir(), 'auth.json'));
}

/** Modelos visibles de la caché local de Codex; nunca falla si no está disponible. */
export async function listModels(executor, { codexHome = process.env.CODEX_HOME || path.join(os.homedir(), '.codex') } = {}) {
  try {
    const cached = JSON.parse(readFileSync(path.join(codexHome, 'models_cache.json'), 'utf8'));
    if (!Array.isArray(cached.models)) return [];
    return cached.models.filter((item) => item?.visibility === 'list' && typeof item.slug === 'string').map((item) => ({
      id: item.slug,
      efforts: Array.isArray(item.supported_reasoning_levels) ? item.supported_reasoning_levels.map((entry) => entry.effort).filter((effort) => typeof effort === 'string') : [],
      defaultEffort: item.default_reasoning_level ?? null,
    }));
  } catch { return []; }
}

// Qué hacer si el ejecutor no está disponible (lo muestra `agentrelay doctor`).
export const installHint = 'Instala la extensión de OpenAI para VS Code o Codex CLI (npm i -g @openai/codex) e inicia sesión con "codex login".';
export const accountHint = 'Si aún no tienes cuenta de ChatGPT, puedes crear una gratis en https://chatgpt.com (GPT-6 Luna está incluido en el plan gratuito).';

// Esquema que se le pasa a Codex para el informe final; se escribe junto al prompt.
const REPORT_FILE = 'codex-report.schema.json';

const EXTENSION_PREFIX = 'openai.chatgpt-';
const PROJECT_ROOT = fileURLToPath(new URL('../../', import.meta.url));
export const loginHint = `Ejecuta "agentrelay login" para conectar tu cuenta de ChatGPT. ${accountHint}`;

/** Informe final esperado (el mismo que se pide en las instrucciones del prompt). */
export const REPORT_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['status', 'summary', 'filesChanged', 'checks', 'issues', 'questions', 'needsEscalation'],
  properties: {
    status: { type: 'string', enum: ['done', 'partial', 'blocked'] },
    summary: { type: 'string' },
    filesChanged: { type: 'array', items: { type: 'string' } },
    checks: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['command', 'result'],
        properties: {
          command: { type: 'string' },
          result: { type: 'string', enum: ['pass', 'fail', 'not-run'] },
        },
      },
    },
    issues: { type: 'array', items: { type: 'string' } },
    questions: { type: 'array', items: { type: 'string' } },
    needsEscalation: { type: 'boolean' },
  },
};

function listDir(dir, readdir) {
  try {
    return readdir(dir);
  } catch {
    // El directorio no existe (o no se puede leer): no es un error.
    return [];
  }
}

/**
 * Localiza el binario de Codex. Primero en el PATH (CLI instalada con npm) y,
 * si no está, en la copia que trae la extensión de OpenAI para VS Code (la
 * versión más nueva primero). Devuelve null si no encuentra ninguna.
 */
export function findCodex({ root = PROJECT_ROOT, env = process.env, home = os.homedir(), exists = existsSync, readdir = readdirSync, platform = process.platform } = {}) {
  const win = platform === 'win32';

  const bundled = path.join(root, 'node_modules', '@openai', 'codex', 'bin', 'codex.js');
  if (exists(bundled)) return [process.execPath, bundled];

  const pathValue = env.PATH || env.Path || '';
  for (const dir of String(pathValue).split(path.delimiter)) {
    if (!dir) continue;
    for (const fileName of win ? ['codex.exe', 'codex.cmd'] : ['codex']) {
      const candidate = path.join(dir, fileName);
      if (exists(candidate)) return [candidate];
    }
  }

  const binaryNames = win ? ['codex.exe'] : ['codex'];
  const bases = [
    path.join(home, '.vscode', 'extensions'),
    path.join(home, '.vscode-insiders', 'extensions'),
  ];
  for (const base of bases) {
    const folders = listDir(base, readdir)
      .filter((folder) => folder.startsWith(EXTENSION_PREFIX))
      .sort((a, b) => b.localeCompare(a, undefined, { numeric: true }));
    for (const folder of folders) {
      const binDir = path.join(base, folder, 'bin');
      for (const sub of listDir(binDir, readdir)) {
        for (const binary of binaryNames) {
          const candidate = path.join(binDir, sub, binary);
          if (exists(candidate)) return [candidate];
        }
      }
    }
  }
  return null;
}

/**
 * "codex" (valor por defecto) usa el binario localizado en el PATH o en la
 * extensión de VS Code y, si no existe, el del PATH. Cualquier otro valor se
 * usa tal cual.
 */
export function commandParts(command) {
  if (command === 'codex') {
    const found = findCodex();
    if (found) return found;
  }
  const parts = Array.isArray(command) ? command.map(String) : [String(command)];
  if (!parts.length || !parts[0]) throw new Error('executor.command está vacío');
  return parts;
}

/**
 * Argumentos de `codex exec`. El proveedor se ignora: Codex usa la sesión de
 * ChatGPT del usuario.
 */
export function buildArgs(executor, instruction, schemaFile, platform = process.platform) {
  const sandboxed = executor.sandbox !== false;
  const args = ['exec', '--json', '--ephemeral', '-s', sandboxed ? 'workspace-write' : 'danger-full-access', '--output-schema', schemaFile];
  if (executor.model) args.push('-m', executor.model);
  // Sin comillas: proc.js rechaza comillas dobles en los argumentos de cmd.exe
  // (Windows) por seguridad. Codex parsea el valor como TOML y, si falla, usa la
  // cadena tal cual, así que `model_reasoning_effort=high` equivale a "high".
  if (executor.thinking && executor.thinking !== 'none') args.push('-c', `model_reasoning_effort=${executor.thinking}`);
  // El sandbox de Codex corta la red por defecto; sin esto el ejecutor no puede consultar páginas ni APIs.
  if (sandboxed && executor.network !== false) args.push('-c', 'sandbox_workspace_write.network_access=true');
  // El sandbox elevado de Windows falla en algunos equipos («apply deny-read ACLs») y Codex no puede crear ningún
  // proceso; el no elevado funciona en todos. Solo se omite si el usuario ya fija windows.sandbox en extraArgs.
  const extra = executor.extraArgs || [];
  if (platform === 'win32' && !extra.some((a) => String(a).startsWith('windows.sandbox'))) args.push('-c', 'windows.sandbox=unelevated');
  args.push(...extra, instruction);
  return args;
}

/** Extrae el resultado estructurado de la salida JSONL de Codex. */
export function parseOutput(output) {
  const parsed = {
    finishReason: null,
    text: '',
    usage: null,
    model: null,
    iterations: null,
    toolCalls: 0,
    errors: [],
    threadId: null,
  };
  for (const line of output.split(/\r?\n/)) {
    if (!line.startsWith('{')) continue;
    let event;
    try {
      event = JSON.parse(line);
    } catch {
      continue;
    }
    if (event.type === 'thread.started') {
      parsed.threadId = event.thread_id ?? null;
    } else if (event.type === 'item.completed') {
      const item = event.item ?? {};
      if (item.type === 'agent_message') parsed.text = item.text ?? '';
      else if (item.type === 'command_execution' || item.type === 'file_change' || item.type === 'mcp_tool_call') parsed.toolCalls += 1;
      else if (item.type === 'error') parsed.errors.push(String(item.message ?? 'error desconocido'));
    } else if (event.type === 'turn.completed') {
      parsed.finishReason = 'completed';
      // Codex no informa de coste en dinero: nunca inventamos uno.
      const usage = event.usage ?? {};
      parsed.usage = {
        inputTokens: usage.input_tokens,
        outputTokens: usage.output_tokens,
        cacheReadTokens: usage.cached_input_tokens,
      };
    } else if (event.type === 'turn.failed') {
      parsed.finishReason = 'failed';
      parsed.errors.push(String(event.error?.message ?? 'error desconocido'));
    } else if (event.type === 'error') {
      parsed.errors.push(String(event.message ?? 'error desconocido'));
    }
  }
  return parsed;
}

/** Convierte una línea JSONL ya parseada de Codex en un evento de actividad (o null). */
export function toActivity(event, cwd) {
  if (!event || typeof event !== 'object') return null;
  if (event.type === 'error') return { kind: 'error', message: String(event.message ?? '') };
  if (event.type === 'turn.failed') return { kind: 'error', message: String(event.error?.message ?? '') };
  if (event.type === 'turn.completed') {
    const usage = event.usage ?? {};
    return { kind: 'usage', inputTokens: usage.input_tokens, outputTokens: usage.output_tokens };
  }
  if (event.type === 'item.started') {
    const item = event.item ?? {};
    if (item.type === 'command_execution') {
      return { kind: 'tool', tool: 'command', detail: clip(relativize(item.command, cwd)) };
    }
    return null;
  }
  if (event.type === 'item.completed') {
    const item = event.item ?? {};
    if (item.type === 'file_change') {
      const paths = (item.changes || []).map((change) => change?.path ?? '').join(', ');
      return { kind: 'tool', tool: 'edit', detail: clip(relativize(paths, cwd)) };
    }
    if (item.type === 'reasoning') {
      return { kind: 'thinking', text: clip(firstLine(item.text)) };
    }
    return null;
  }
  return null;
}

/** Ejecuta Codex sobre `cwd` con el prompt guardado en `promptFile` (ruta relativa). */
export async function run({ executor, cwd, promptFile, onActivity }) {
  const [command, ...prefix] = commandParts(executor.command);
  const schemaFile = path.join(cwd, path.dirname(promptFile), REPORT_FILE);
  writeFileSync(schemaFile, JSON.stringify(REPORT_SCHEMA, null, 2));
  const args = [...prefix, ...buildArgs(executor, instructionFor(promptFile), schemaFile)];
  const timeoutMs = executor.timeoutSeconds ? executor.timeoutSeconds * 1000 : undefined;

  const apiEnabled = executor.apiFallback !== false && hasApiProfile();
  // Cuenta de ChatGPT: la que elige el orquestador (executor.account) o, si no elige, la activa. Cada una tiene su carpeta y su cuota.
  const cuenta = executor.account ?? cuentaActiva('luna');
  const freeQuotaId = quotaIdCuenta('luna', cuenta);
  const accountEnv = entornoCuenta('luna', cuenta);
  let quotaExhausted = false;
  if (apiEnabled) {
    try {
      quotaExhausted = isExhausted(loadQuota(agentrelayHome()), freeQuotaId);
    } catch {
      quotaExhausted = false;
    }
  }
  const runCodex = async (useApi) => {
    const res = await runProcess(command, args, {
      cwd,
      timeoutMs,
      env: useApi ? { CODEX_HOME: apiProfileDir() } : accountEnv,
      onStdout: onActivity ? makeLineHandler(toActivity, cwd, onActivity) : undefined,
    });
    const parsed = parseOutput(`${res.stdout}\n${res.stderr}`);
    const ok = res.code === 0 && parsed.finishReason === 'completed';

    let error = null;
    if (res.error) {
      error = res.error.code === 'ENOENT'
        ? `No se encuentra Codex CLI ("${command}"). Instala la extensión de OpenAI para VS Code o Codex CLI (npm i -g @openai/codex), inicia sesión con "codex login" y vuelve a probar, o ajusta executor.command.`
        : res.error.message;
    } else if (res.timedOut) {
      error = `El ejecutor ha superado el tiempo máximo (${executor.timeoutSeconds} s)`;
    } else if (!ok) {
      error = parsed.errors.join('\n')
        || (parsed.finishReason ? `Finalización no completada: ${parsed.finishReason}` : '')
        || tail(res.stderr.trim())
        || `El ejecutor terminó con código ${res.code}`;
    }

    return {
      ok,
      exitCode: res.code,
      timedOut: res.timedOut,
      finishReason: parsed.finishReason,
      text: parsed.text,
      report: extractAgentReport(parsed.text),
      usage: parsed.usage,
      model: executor.model ? { provider: 'openai', id: executor.model } : null,
      iterations: parsed.iterations,
      toolCalls: parsed.toolCalls,
      durationMs: res.durationMs,
      error,
      rawOutput: res.stdout,
      rawError: res.stderr,
      billing: useApi ? 'api' : 'chatgpt',
    };
  };

  const exhaustedRecord = () => {
    try { return loadQuota(agentrelayHome()).exhausted[freeQuotaId] ?? null; } catch { return null; }
  };
  const quotaResetAt = () => {
    const until = exhaustedRecord()?.until;
    return Number.isFinite(Date.parse(until)) ? new Date(until).toISOString() : undefined;
  };
  // El enrutador elige él mismo entre la cuota gratuita y la API (routing.mode = "auto").
  if (executor.forceApi) return runCodex(true);
  if (quotaExhausted) {
    const apiResult = await runCodex(true);
    const resetAt = quotaResetAt();
    return resetAt ? { ...apiResult, quotaResetAt: resetAt } : apiResult;
  }

  const result = await runCodex(false);
  if (result.ok) {
    try { markQuotaAvailable(freeQuotaId, { home: agentrelayHome() }); } catch { /* El registro no debe alterar la ejecución gratuita. */ }
    return result;
  }
  if (!apiEnabled || classifyExecutorError(`${result.error ?? ''} ${result.rawError ?? ''}`) !== 'quota') return result;
  // Mientras quede otra cuenta de ChatGPT con cuota, el orquestador rota a ella (y marca esta): la API espera.
  if (hayOtraCuentaConCuota('luna', cuenta, { home: agentrelayHome() })) return result;

  const now = new Date();
  const errorText = `${result.error ?? ''} ${result.rawError ?? ''}`;
  let until = new Date(now.getTime() + 10 * 60 * 1000);
  try {
    const record = await marcarCuentaAgotada(executor, cuenta, errorText, { now, unknownDelayMs: 10 * 60 * 1000 });
    until = new Date(record.until);
  } catch {
    // Un fallo al guardar el límite no debe impedir el intento con la API.
  }
  const hour = `${String(until.getHours()).padStart(2, '0')}:${String(until.getMinutes()).padStart(2, '0')}`;
  onActivity?.({ kind: 'thinking', text: `Cuota gratuita de ChatGPT agotada (se vuelve a probar a las ${hour}): sigo con tu clave de API (de pago).` });
  const apiResult = await runCodex(true);
  const storedReset = quotaResetAt();
  return {
    ...apiResult,
    fellBackFromQuota: true,
    ...(storedReset ? { quotaResetAt: storedReset } : { quotaResetAt: until.toISOString() }),
  };
}

export async function version(executor) {
  const [command, ...prefix] = commandParts(executor.command);
  const res = await runProcess(command, [...prefix, '--version'], { timeoutMs: 60_000 });
  if (res.code !== 0) {
    throw new Error(res.error?.message || res.stderr.trim() || `código ${res.code}`);
  }
  return res.stdout.trim();
}

/** Comprueba si Codex tiene una sesión de ChatGPT activa. */
export async function authStatus(executor, { env = entornoCuenta('luna') } = {}) {
  try {
    const [command, ...prefix] = commandParts(executor.command);
    const res = await runProcess(command, [...prefix, 'login', 'status'], { timeoutMs: 60_000, env });
    const message = maskSecrets(`${res.stdout}\n${res.stderr}`.split(/\r?\n/).find((line) => line.trim())?.trim());
    if (res.code === 0) return { ok: true, message: message || 'Sesión activa' };
    return { ok: false, message: maskSecrets(res.error?.message || `No hay sesión iniciada. ${loginHint}`) };
  } catch (error) {
    return { ok: false, message: maskSecrets(error.message) };
  }
}

/** Inicia sesión con el navegador o con un código de dispositivo. */
export async function login(executor, { device = false, env = entornoCuenta('luna') } = {}) {
  const [command, ...prefix] = commandParts(executor.command);
  const res = await runInteractive(command, [...prefix, 'login', ...(device ? ['--device-auth'] : [])], { env });
  return res.code;
}

/** Convierte una ventana de límite de Codex (camelCase del servidor o snake_case de los registros). */
function rateWindow(window) {
  if (!window || typeof window !== 'object') return null;
  const used = Number(window.usedPercent ?? window.used_percent);
  const minutes = Number(window.windowDurationMins ?? window.window_minutes);
  const resetsAt = Number(window.resetsAt ?? window.resets_at);
  return {
    usedPercent: Number.isFinite(used) ? Math.round(used) : null,
    windowMinutes: Number.isFinite(minutes) ? minutes : null,
    resetAt: Number.isFinite(resetsAt) && resetsAt > 0 ? new Date(resetsAt * 1000).toISOString() : null,
  };
}

/** Traduce la respuesta de account/rateLimits/read a { plan, windows: [{ usedPercent, windowMinutes, resetAt }] }. */
export function parseRateLimits(result) {
  const snapshot = result?.rateLimits ?? result ?? {};
  const windows = [rateWindow(snapshot.primary), rateWindow(snapshot.secondary)].filter(Boolean);
  return { plan: snapshot.planType ?? snapshot.plan_type ?? null, windows };
}

/**
 * Cuota de la cuenta de ChatGPT en Codex (sus ventanas de uso) y su correo: porcentaje usado y hora de
 * renovación. Pregunta al servidor local de Codex (codex app-server), sin gastar cuota.
 */
export async function readRateLimits(executor, { timeoutMs = 20_000, spawnImpl = spawn, env = entornoCuenta('luna') } = {}) {
  let parts;
  try { parts = commandParts(executor?.command ?? 'codex'); } catch (error) { return { ok: false, message: error.message }; }
  const [command, ...prefix] = parts;
  return new Promise((resolve) => {
    let settled = false;
    let buffer = '';
    let email = null;
    const options = { stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true, env: { ...process.env, ...env } };
    if (process.platform === 'win32' && /\.cmd$/i.test(command)) options.shell = true;
    let child;
    const finish = (value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try { child?.stdin.end(); child?.kill(); } catch { /* Ya cerrado. */ }
      resolve(value);
    };
    const timer = setTimeout(() => finish({ ok: false, message: 'Codex no respondió a tiempo' }), timeoutMs);
    try {
      child = spawnImpl(command, [...prefix, 'app-server'], options);
    } catch (error) {
      finish({ ok: false, message: error.message });
      return;
    }
    child.once('error', (error) => finish({ ok: false, message: error.message }));
    child.once('close', () => finish({ ok: false, message: 'Codex terminó sin responder' }));
    child.stdout.on('data', (chunk) => {
      buffer += chunk;
      let index;
      while ((index = buffer.indexOf('\n')) >= 0) {
        const line = buffer.slice(0, index).trim();
        buffer = buffer.slice(index + 1);
        let message;
        try { message = JSON.parse(line); } catch { continue; }
        if (message.id === 0) {
          child.stdin.write(`${JSON.stringify({ method: 'initialized' })}\n`);
          child.stdin.write(`${JSON.stringify({ id: 2, method: 'account/read', params: {} })}\n`);
          child.stdin.write(`${JSON.stringify({ id: 1, method: 'account/rateLimits/read' })}\n`);
        } else if (message.id === 2) {
          email = message.result?.account?.email ?? null;
        } else if (message.id === 1) {
          if (message.error) finish({ ok: false, email, message: /authentication required/i.test(message.error.message) ? `sin sesión de ChatGPT. ${loginHint}` : String(message.error.message) });
          else finish({ ok: true, email, ...parseRateLimits(message.result) });
        }
      }
    });
    child.stdin.on('error', () => {});
    child.stdin.write(`${JSON.stringify({ id: 0, method: 'initialize', params: { clientInfo: { name: 'agentrelay', version: '1' } } })}\n`);
  });
}

/**
 * Marca agotada la cuota gratuita de una cuenta de ChatGPT. La fecha de recuperación se pide antes al servidor
 * de Codex (no gasta cuota): es la única fuente fiable. Si no responde, se usa la del texto del error y, si
 * tampoco la trae, una espera estimada (quota-state distingue las tres con `fuente`).
 */
export async function marcarCuentaAgotada(executor, cuenta, errorText, {
  home = agentrelayHome(), now = new Date(), leer = readRateLimits, unknownDelayMs,
} = {}) {
  let resetAt;
  try {
    const res = await leer(executor, { env: entornoCuenta('luna', cuenta, home), timeoutMs: 10_000 });
    if (res.ok) resetAt = fechaDeRenovacion(res.windows, now) ?? undefined;
  } catch { /* Sin respuesta del servidor: se sigue con el texto del error. */ }
  return markQuotaExhausted(quotaIdCuenta('luna', cuenta), {
    home, now, errorText, resetAt, unknownDelayMs, reason: 'cuota gratuita de ChatGPT agotada',
  });
}
