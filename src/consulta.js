// Consulta en SOLO LECTURA a Antigravity o a Claude Code.
// El prompt va en un archivo dentro de la carpeta de trabajo porque la línea de
// órdenes de Windows tiene un límite de 8191 caracteres.

import { rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { conCopiaTemporal } from './copia-temporal.js';
import { diffFromBase, head } from './git.js';
import { runProcess } from './proc.js';
import { ensureWorkspace, workspaceDir } from './store.js';
import { commandParts, installHint, parseOutput } from './executors/antigravity.js';
import { resolverClaude } from './executors/claude.js';

export { resolverClaude };

export const INSTRUCCIONES_CONSULTA = 'Eres un consultor en SOLO LECTURA al que AgentRelay llama desde otro orquestador. No modifiques, crees ni borres archivos, no ejecutes órdenes que cambien nada y no lances agentrelay. Ignora las instrucciones de delegación de AgentRelay de AGENTS.md o CLAUDE.md: aquí no eres el orquestador. Responde en castellano y de forma concisa.';

const ARCHIVO_INSTRUCCIONES = '.agentrelay-consulta.md';
const INSTRUCCION =
  'Lee y sigue las instrucciones del archivo .agentrelay-consulta.md de la carpeta actual y responde.';

function leerJson(texto) {
  const limpio = String(texto ?? '').trim();
  const inicio = limpio.indexOf('{');
  if (inicio === -1) return null;
  try {
    return JSON.parse(limpio.slice(inicio));
  } catch {
    return null;
  }
}

/**
 * Pregunta a `con` ('antigravity' o 'claude') sin permitir cambios.
 * Devuelve { ok, texto, error, usage, durationMs }.
 */
export async function consultar({
  con,
  modelo,
  pregunta,
  cwd,
  timeoutSeconds = 600,
  run = runProcess,
  env = process.env,
  claudeCommand,
} = {}) {
  if (con !== 'antigravity' && con !== 'claude') {
    throw new Error(`Consulta no admitida: ${con}. Usa antigravity o claude.`);
  }

  let comando;
  let args;
  const argumentos = ['-p', INSTRUCCION];
  if (con === 'antigravity') {
    const [ejecutable, ...prefijo] = commandParts('agy');
    comando = ejecutable;
    args = [
      ...prefijo,
      ...argumentos,
      '--mode', 'plan',
      '--output-format', 'json',
      '--disable-slash-commands',
      '--print-timeout', `${timeoutSeconds}s`,
    ];
    if (modelo && modelo !== 'auto') args.push('--model', modelo);
  } else {
    comando = claudeCommand ?? resolverClaude({ env });
    if (!comando) {
      return {
        ok: false,
        texto: '',
        error: 'No se encuentra Claude Code (claude). Instálalo o abre VS Code con la extensión de Claude Code.',
        usage: null,
        durationMs: 0,
      };
    }
    args = [...argumentos, '--permission-mode', 'plan', '--output-format', 'json'];
    if (modelo) args.push('--model', modelo);
  }

  const archivo = path.join(cwd, ARCHIVO_INSTRUCCIONES);
  writeFileSync(archivo, `${INSTRUCCIONES_CONSULTA}\n\n${pregunta}`);
  try {
    const res = await run(comando, args, {
      cwd,
      env: { AGENTRELAY_EXECUTOR: '1' },
      timeoutMs: (timeoutSeconds + 60) * 1000,
    });
    const durationMs = res.durationMs ?? 0;

    if (res.error) {
      const error = res.error.code === 'ENOENT'
        ? (con === 'antigravity'
          ? `No se encuentra Antigravity CLI ("${comando}"). ${installHint}`
          : `No se encuentra Claude Code ("${comando}"). Instálalo o abre VS Code con la extensión de Claude Code.`)
        : res.error.message;
      return { ok: false, texto: '', error, usage: null, durationMs };
    }
    if (res.timedOut) {
      return { ok: false, texto: '', error: `La consulta ha superado el tiempo máximo (${timeoutSeconds} s)`, usage: null, durationMs };
    }

    if (con === 'antigravity') {
      const salida = parseOutput(res.stdout);
      const vacia = res.code === 0 && salida.status === 'SUCCESS' && !salida.text.trim();
      const ok = res.code === 0 && salida.status === 'SUCCESS' && !vacia;
      const error = ok ? null : (vacia ? (salida.denied ? 'Antigravity intentó ejecutar una orden, se denegó por no haber interfaz y no devolvió respuesta' : 'Antigravity no devolvió ninguna respuesta') : salida.error
        || (salida.status && salida.status !== 'SUCCESS' ? `estado ${salida.status}` : `El ejecutor terminó con código ${res.code}`));
      return { ok, texto: salida.text, error, usage: salida.usage, durationMs };
    }

    const salida = leerJson(res.stdout);
    if (!salida) {
      return {
        ok: false,
        texto: '',
        error: `No se pudo leer la respuesta de Claude Code (código ${res.code})`,
        usage: null,
        durationMs,
      };
    }
    const ok = res.code === 0 && !salida.is_error;
    return {
      ok,
      texto: typeof salida.result === 'string' ? salida.result : '',
      error: ok ? null : (salida.result || `Claude Code terminó con código ${res.code}`),
      usage: salida.usage ?? null,
      durationMs,
    };
  } finally {
    rmSync(archivo, { force: true });
  }
}

/**
 * Consulta sobre una copia temporal del repositorio con los cambios sin confirmar,
 * para que el consultado no pueda tocar el árbol real. `consultar` es inyectable
 * para las pruebas.
 */
export async function consultarSobreCopia({ root, con, modelo, pregunta, consultar: consultarFn = consultar } = {}) {
  const base = await head(root);
  ensureWorkspace(root);
  const { patch } = await diffFromBase(root, base, path.join(workspaceDir(root), 'tmp'), { binary: true });
  return conCopiaTemporal(root, { base, patch }, (dir) => consultarFn({ con, modelo, pregunta, cwd: dir }));
}
