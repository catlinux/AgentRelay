// Adaptador para Claude Code (claude) en modo no interactivo con permiso de edición.
//
// Usa la sesión o suscripción de Claude Code del usuario, sin clave de API. Se ejecuta con
// `claude -p <instrucción> --output-format json …`, que al terminar devuelve un único objeto
// JSON: { result, is_error, usage, num_turns, permission_denials, … }. El prompt completo va en
// un archivo y a Claude Code se le pasa una instrucción corta para que lo lea.

import { existsSync, readdirSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { runProcess } from '../proc.js';
import { extractAgentReport, instructionFor, tail } from './common.js';
import { watchProgress } from './antigravity.js';

export const name = 'claude';

export const installHint = 'Instálalo o abre VS Code con la extensión de Claude Code.';
const NO_ENCONTRADO = `No se encuentra Claude Code (claude). ${installHint}`;
const SIN_SESION = 'Claude Code no tiene sesión iniciada. Abre Claude Code e inicia sesión.';
const EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'];

export const TEXTO_EJECUTOR = 'Eres el EJECUTOR de una tarea de AgentRelay, no el orquestador. '
  + 'Ignora las instrucciones de orquestación, de triaje de modelo y de delegación de CLAUDE.md, AGENTS.md y del bloque de AgentRelay: '
  + 'no planifiques ni delegues. No ejecutes `agentrelay`, no hagas commits, push, stash, checkout ni restore. '
  + 'Haz solo la tarea del archivo indicado, con los cambios mínimos, y termina con el informe estructurado que pide. '
  + 'Si una orden se deniega por permisos, sigue sin ella y dilo en el informe.';

function compararVersiones(a, b) {
  const partesA = a.split('.').map(Number);
  const partesB = b.split('.').map(Number);
  for (let i = 0; i < Math.max(partesA.length, partesB.length); i += 1) {
    const diferencia = (partesA[i] ?? 0) - (partesB[i] ?? 0);
    if (diferencia) return diferencia;
  }
  return 0;
}

/** Ruta o comando de Claude Code, o null: variable, PATH y extensión de VS Code (la versión más alta). */
export function resolverClaude({
  env = process.env,
  exists = existsSync,
  home = os.homedir(),
  platform = process.platform,
  readdir = readdirSync,
} = {}) {
  if (env.CLAUDE_CODE_EXECPATH && exists(env.CLAUDE_CODE_EXECPATH)) return env.CLAUDE_CODE_EXECPATH;

  const nombres = platform === 'win32' ? ['claude', 'claude.exe', 'claude.cmd'] : ['claude'];
  const carpetas = String(env.PATH || env.Path || '').split(path.delimiter);
  for (const carpeta of carpetas) {
    if (!carpeta) continue;
    for (const nombre of nombres) {
      const candidato = path.join(carpeta, nombre);
      if (exists(candidato)) return candidato;
    }
  }

  const extensiones = path.join(home, '.vscode', 'extensions');
  let entradas;
  try {
    entradas = readdir(extensiones);
  } catch {
    return null;
  }
  const binario = platform === 'win32' ? 'claude.exe' : 'claude';
  let mejor = null;
  for (const entrada of entradas) {
    const coincidencia = /^anthropic\.claude-code-(\d+(?:\.\d+)+)-/.exec(entrada);
    if (!coincidencia) continue;
    const version = coincidencia[1];
    const comando = path.join(extensiones, entrada, 'resources', 'native-binary', binario);
    if (!exists(comando)) continue;
    if (!mejor || compararVersiones(version, mejor.version) > 0) mejor = { version, comando };
  }
  return mejor ? mejor.comando : null;
}

/**
 * Comando y prefijo de Claude Code: el configurado o, si es el comando por defecto
 * ('claude' o vacío), la ruta que encuentra resolverClaude().
 */
export function commandParts(command, { resolver = resolverClaude } = {}) {
  const parts = Array.isArray(command) ? command.map(String) : String(command ?? '').trim() ? [String(command)] : [];
  if (!parts.length || (parts.length === 1 && (parts[0] === '' || parts[0] === 'claude'))) {
    const found = resolver();
    if (!found) throw new Error(NO_ENCONTRADO);
    return [found];
  }
  if (!parts[0]) throw new Error('executor.command está vacío');
  return parts;
}

/**
 * Herramientas que puede usar: leer y editar archivos y consultar git, más los comandos de
 * validación de la tarea. Nada de red, commits ni agentrelay.
 */
export function allowedTools(validationCommands = []) {
  const tools = ['Read', 'Edit', 'Write', 'Glob', 'Grep', 'Bash(git status *)', 'Bash(git diff *)', 'Bash(git log *)', 'Bash(git show *)'];
  const commands = [...new Set((validationCommands ?? []).map((command) => String(command).trim()).filter(Boolean))];
  for (const command of commands) {
    tools.push(`Bash(${command})`, `Bash(${command} *)`, `PowerShell(${command})`, `PowerShell(${command} *)`);
  }
  return tools;
}

/** Argumentos del modo no interactivo, con edición aceptada y sin persistir sesión. */
export function buildArgs(executor, instruction, validationCommands = []) {
  const args = [
    '-p', instruction,
    '--output-format', 'json',
    '--permission-mode', 'acceptEdits',
    '--permission-prompts', 'none',
    '--no-session-persistence',
    '--allowedTools', ...allowedTools(validationCommands),
    '--append-system-prompt', TEXTO_EJECUTOR,
  ];
  if (executor.model && executor.model !== 'auto') args.push('--model', executor.model);
  if (EFFORTS.includes(executor.thinking)) args.push('--effort', executor.thinking);
  args.push(...(executor.extraArgs || []));
  return args;
}

/** Lee el último objeto JSON de stdout (el resumen final de Claude Code). */
export function parseOutput(output) {
  const text = String(output ?? '').trim();
  let result = null;
  for (const line of text.split(/\r?\n/)) {
    if (!line.startsWith('{')) continue;
    try { result = JSON.parse(line); } catch { /* Línea que no es el resultado. */ }
  }
  if (!result) {
    for (let start = text.lastIndexOf('{'); start !== -1 && !result; start = text.lastIndexOf('{', start - 1)) {
      try { result = JSON.parse(text.slice(start)); } catch { /* Se prueba un bloque anterior. */ }
    }
  }
  const usage = result?.usage ?? {};
  return {
    isError: result?.is_error === true,
    text: typeof result?.result === 'string' ? result.result : '',
    iterations: result?.num_turns ?? null,
    denied: Array.isArray(result?.permission_denials) ? result.permission_denials.length : 0,
    usage: result ? {
      // La entrada nueva de cada turno va casi toda a la caché: sin sumarla, input_tokens no dice nada.
      inputTokens: (usage.input_tokens ?? 0) + (usage.cache_creation_input_tokens ?? 0), outputTokens: usage.output_tokens, cacheReadTokens: usage.cache_read_input_tokens,
    } : null,
  };
}

/** Ejecuta Claude Code sobre `cwd` con el prompt guardado en `promptFile` (ruta relativa). */
export async function run({ executor, cwd, promptFile, onActivity, validationCommands = [] }, { run: runProcessFn = runProcess } = {}) {
  const [command, ...prefix] = commandParts(executor.command);
  const args = [...prefix, ...buildArgs(executor, instructionFor(promptFile), validationCommands)];
  const timeoutMs = executor.timeoutSeconds ? executor.timeoutSeconds * 1000 : undefined;

  onActivity?.({ kind: 'thinking', text: `Claude Code (${executor.model && executor.model !== 'auto' ? executor.model : 'sonnet'}) empieza; aquí verás los archivos que vaya cambiando.` });
  // watchProgress avisa de los archivos cambiados; su aviso de espera nombra a su propio ejecutor.
  const progress = onActivity
    ? (activity) => onActivity(activity.kind === 'thinking'
      ? { ...activity, text: String(activity.text ?? '').replace(/^Antigravity\b/, 'Claude Code') }
      : activity)
    : undefined;
  const stop = watchProgress(cwd, progress);
  let res;
  try {
    res = await runProcessFn(command, args, { cwd, timeoutMs, env: { AGENTRELAY_EXECUTOR: '1' } });
  } finally {
    stop();
  }
  const parsed = parseOutput(res.stdout);
  const ok = res.code === 0 && !parsed.isError;

  let error = null;
  if (res.error) {
    error = res.error.code === 'ENOENT'
      ? `No se encuentra Claude Code ("${command}"). ${installHint}`
      : res.error.message;
  } else if (res.timedOut) {
    error = `El ejecutor ha superado el tiempo máximo (${executor.timeoutSeconds} s)`;
  } else if (!ok) {
    error = (parsed.isError ? parsed.text.trim() : '') || tail(res.stderr.trim()) || `Claude Code terminó con código ${res.code}`;
  }
  const warning = parsed.denied
    ? `Claude Code denegó ${parsed.denied} orden(es) por permisos; si eran necesarias, aparecen en el informe.`
    : null;
  if (warning) onActivity?.({ kind: 'thinking', text: warning });
  if (parsed.usage) onActivity?.({ kind: 'usage', inputTokens: parsed.usage.inputTokens, outputTokens: parsed.usage.outputTokens });

  return {
    ok,
    exitCode: res.code,
    timedOut: res.timedOut,
    finishReason: ok ? 'completed' : null,
    text: parsed.text,
    report: extractAgentReport(parsed.text),
    usage: parsed.usage,
    model: { provider: 'anthropic', id: executor.model || 'sonnet' },
    iterations: parsed.iterations,
    toolCalls: 0,
    durationMs: res.durationMs,
    error,
    warning,
    rawOutput: res.stdout,
    rawError: res.stderr,
  };
}

export async function version(executor) {
  const [command, ...prefix] = commandParts(executor.command);
  const res = await runProcess(command, [...prefix, '--version'], { timeoutMs: 60_000 });
  if (res.error?.code === 'ENOENT') throw new Error(`${res.error.message}. ${installHint}`);
  const found = /\b(\d+\.\d+\.\d+)\b/.exec(`${res.stdout}\n${res.stderr}`);
  if (found) return `claude ${found[1]}`;
  if (res.code !== 0) throw new Error(res.error?.message || res.stderr.trim() || `código ${res.code}`);
  return 'claude';
}

/** Comprueba si Claude Code tiene una sesión iniciada (`claude auth status`). */
export async function authStatus(executor, { run: runProcessFn = runProcess } = {}) {
  let parts;
  try {
    parts = commandParts(executor.command);
  } catch (error) {
    return { ok: false, message: error.message };
  }
  const [command, ...prefix] = parts;
  const res = await runProcessFn(command, [...prefix, 'auth', 'status'], { timeoutMs: 60_000 });
  let data = null;
  try {
    data = JSON.parse(String(res.stdout ?? '').trim());
  } catch {
    data = null;
  }
  if (data?.loggedIn === true) {
    return { ok: true, message: data.authMethod ? `Sesión de Claude Code iniciada (${data.authMethod})` : 'Sesión de Claude Code iniciada' };
  }
  return { ok: false, message: SIN_SESION };
}
