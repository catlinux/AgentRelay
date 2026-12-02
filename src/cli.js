// Interfaz de línea de comandos.

import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { spawn } from 'node:child_process';
import { CONFIG_FILE, EXECUTOR_DEFAULTS, agentrelayHome, loadConfig, parseJsonc } from './config.js';
import { migrateConfig } from './config-migrate.js';
import { setConfigValue, unsetConfigValue } from './config-file.js';
import { configTemplate } from './config-template.js';
import { getExecutor } from './executors/index.js';
import { checkExecutorModel } from './executor-check.js';
import { commandsStatus, commandsTargetDir, installCommands, legacyCommandsStatus, listCommands, removeCommands, removeLegacyCommands } from './claude-commands.js';
import { canonicalSetting, parseSettingValue } from './settings.js';
import { CATALOG, executorsDir, getCatalogEntry, installExecutor, isInstalled } from './executors/catalog.js';
import { commitAll, commitPaths, isClean, isIgnored, repoRoot } from './git.js';
import { applyBlockToFile, blockStatus, EXECUTOR_BLOCK, executorInstructionsNotice, GLOBAL_BLOCK, hasExecutorBlock, projectBlockStatus, projectRulesForExecutor, globalInstructionsPath, initExplanation, PROJECT_BLOCK, removeBlockFromFile, setupExplanation } from './instructions.js';
import { antigravityConfigDir, antigravityStatus, installAntigravity, removeAntigravity } from './antigravity-setup.js';
import { applyReview, DECISIONS, recheck, startRun } from './orchestrator.js';
import {
  anadirNota, comprobarTurno, detectarOrquestador, leerNotas, leerTurno, nombreOrquestador,
  registrarActividad, resumenRelevo, soltarTurno, tomarTurno,
} from './orquestador.js';
import { confirm } from './prompt.js';
import { prepareRepository, scanFolder } from './prepare.js';
import { formatEvent, supportsLinks, useColor } from './events.js';
import { SELF_REVIEW_MODES } from './policy.js';
import { runProcess } from './proc.js';
import { latestRunId, listRunIds, loadState, runDir } from './store.js';
import { loadTask } from './task.js';
import { VERSION } from './version.js';
import { watchRuns } from './watch.js';
import { cmdUse } from './use.js';
import { cmdOrden } from './orden.js';
import { consultarSobreCopia, obtenerDiff } from './consulta.js';
import { leerVeredicto, promptRevision } from './revision-cruzada.js';
import { cmdCuota } from './cuota.js';
import { cmdCuenta } from './cuenta-cmd.js';
import { cuentaActiva, quotaIdCuenta } from './cuentas.js';
import { canOpenBrowser } from './platform.js';
import { createOutput } from './output.js';
import { isOrphaned, lastActivityMs } from './orphans.js';
import { appendEvent } from './events.js';
import { renderReport } from './report.js';
import { pendingChanges } from './git.js';
import { collectProjectState, refreshProjectState, renderProjectState, writeProjectState } from './project-state.js';
import { hookDecision, projectUsesAgentRelay, sessionStartOutput } from './hook.js';
import { hookStatus, installHook, removeHook } from './claude-hook.js';
import { clearCredentialInvalid, getQuotaState, isExhausted as quotaIsExhausted, lastQuotaEvent, loadQuota } from './quota-state.js';
import { commandNames, renderCommandHelp } from './help.js';
import { commandParts as opencodeCommandParts } from './executors/opencode.js';
import { apiProfileDir, commandParts as codexCommandParts, hasApiProfile } from './executors/codex.js';
import { maskSecrets } from './executors/common.js';
import { resumenCuentas } from './resumen-cuentas.js';

const HELP = `AgentRelay ${VERSION} — delega tareas de desarrollo a un agente ejecutor y devuelve el resultado validado.

Uso:
  agentrelay use                    Cambia de IA (ejecutor, modelo y esfuerzo) de forma interactiva
  agentrelay use <ejecutor> [modelo] [esfuerzo]   Cambia directamente (ej.: use opencode, use codex alto)
  agentrelay use <perfil>           Aplica un perfil guardado; guarda el actual con: use --save <nombre>
  agentrelay use --list             Lista todos los ejecutores y sus modelos
  agentrelay run <tarea.json | ->   Delega una tarea (JSON en archivo o por stdin)
  agentrelay show [id]              Muestra el informe de una ejecución (por defecto, la última)
  agentrelay review <id> --decision <accept|fix|escalate|reject> [--feedback <texto>]
                                    Registra la revisión del orquestador
  agentrelay check [id]             Repite las validaciones sin cambiar el estado
  agentrelay list                   Lista las ejecuciones del repositorio
  agentrelay status [--write] [--json] Resume el estado del proyecto
  agentrelay start [--yes]          Prepara el proyecto y deja todo listo para trabajar
  agentrelay recover [id]           Recupera ejecuciones interrumpidas
  agentrelay watch [id]             Sigue en directo una ejecución (sin id, sigue todas las nuevas)
  agentrelay nota [texto]           Guarda una nota para el otro orquestador (sin texto, lista las últimas)
  agentrelay turno [tomar|soltar]   Muestra, toma o libera el turno entre orquestadores
  agentrelay consulta <antigravity|claude> <pregunta>  Pregunta al otro orquestador en solo lectura
  agentrelay cuota [--json]         Cuánto queda de cada IA gratuita y cuándo se renueva
  agentrelay cuenta [openai [<número>] | nueva openai | quitar openai <número>]
                                    Varias cuentas gratuitas de Luna (OpenCode no se toca)
  agentrelay orden [gratis <modelos> | pago <nombres> | reset]
                                    Muestra o cambia el orden del enrutado (Luna, Antigravity, pago)
  agentrelay doctor [--fix]         Comprueba el entorno y puede arreglar problemas seguros
  agentrelay help [comando]         Muestra la ayuda general o la de un comando
  agentrelay config [show|path|init|migrate [--dry-run]] Muestra, localiza, crea o migra la configuración
  agentrelay login [antigravity | opencode | --api [--remove]] [--device] Conecta la cuenta del ejecutor o configura el respaldo por API
  agentrelay setup                  Instala el bloque global y los comandos de Claude Code
  agentrelay update [--check] [--yes]   Actualiza AgentRelay a la última versión
  agentrelay init                   Prepara el proyecto: instrucciones en CLAUDE.md y AGENTS.md si existe, y el repositorio git si hace falta

  agentrelay executors [add <nombre>]
                                    Instala ejecutores opcionales

Avanzado:
  agentrelay set <clave> <valor> [--local] Cambia un ajuste suelto (ejemplo: set timeout 1800)
  agentrelay unset <clave> [--local]       Restablece un ajuste

Opciones comunes:
  --cwd <dir>             Repositorio de trabajo (por defecto, el directorio actual)
  --config <archivo>      Archivo de configuración alternativo
  --json                  Salida en JSON
  -q, --quiet             Solo errores, avisos y resultados esenciales
  -v, --verbose           Añade detalles para diagnosticar problemas
  -h, --help              Muestra esta ayuda
  -V, --version           Muestra la versión

Opciones de run:
  --self-review <modo>    Fuerza el modo de self-review: ${SELF_REVIEW_MODES.join(' | ')}
  --allow-dirty           Permite delegar con cambios sin confirmar

Opciones de review:
  --feedback <texto>      Problemas a corregir (obligatorio con fix)
  --feedback-file <ruta>  Lee el feedback de un archivo
  --force                 Acepta sin superar la validación final, o corrige por encima del límite

Opciones de setup:
  --uninstall             Retira el bloque y los comandos de Claude Code
  --no-commands            No instala los comandos de Claude Code
  --no-hook                No instala el hook de delegación de Claude Code
  --yes                   Aplica sin pedir confirmación
  --login                 Conecta la cuenta de ChatGPT sin preguntar
  --executors <lista>     Instala ejecutores opcionales separados por comas
  --antigravity           Prepara solo Antigravity como orquestador (~/.gemini/config)
  --claude-dir <dir>      Directorio .claude (por defecto, ~/.claude)

Opciones de login:
  --device                Usa el código de dispositivo
  --browser               Fuerza el inicio de sesión con navegador
  --api                   Configura el respaldo con una clave de API de pago (se lee desde stdin o el terminal)
  --remove                Con --api, elimina el perfil de respaldo por API

Opciones de init:
  --yes                   Aplica sin pedir confirmación (git init, primer commit, commit de instrucciones)
  --with-config           Crea además ${CONFIG_FILE}

Opciones de doctor:
  --fix                   Pregunta antes de aplicar arreglos seguros (con --yes, sin preguntar)

Opciones de config init:
  --project               Crea ${CONFIG_FILE} en el proyecto
  --local                 Alias obsoleto de --project
  --force                 Sobrescribe el archivo de configuración existente

Códigos de salida: 0 correcto · 1 error · 2 tarea escalada al orquestador.
`;

const OPTIONS = {
  cwd: { type: 'string' },
  config: { type: 'string' },
  json: { type: 'boolean' },
  'self-review': { type: 'string' },
  'allow-dirty': { type: 'boolean' },
  quiet: { type: 'boolean', short: 'q' },
  verbose: { type: 'boolean', short: 'v' },
  decision: { type: 'string' },
  feedback: { type: 'string' },
  'feedback-file': { type: 'string' },
  force: { type: 'boolean' },
  all: { type: 'boolean' },
  'dry-run': { type: 'boolean' },
  fix: { type: 'boolean' },
  yes: { type: 'boolean' },
  check: { type: 'boolean' },
  uninstall: { type: 'boolean' },
  'no-commands': { type: 'boolean' },
  'no-hook': { type: 'boolean' },
  antigravity: { type: 'boolean' },
  'antigravity-dir': { type: 'string' },
  'claude-dir': { type: 'string' },
  'with-config': { type: 'boolean' },
  project: { type: 'boolean' },
  local: { type: 'boolean' },
  device: { type: 'boolean' },
  browser: { type: 'boolean' },
  api: { type: 'boolean' },
  remove: { type: 'boolean' },
  login: { type: 'boolean' },
  executors: { type: 'string' },
  save: { type: 'string' },
  list: { type: 'boolean' },
  write: { type: 'boolean' },
  models: { type: 'string' },
  model: { type: 'string' },
  runs: { type: 'string' },
  diff: { type: 'string' },
  'no-apply': { type: 'boolean' },
  revert: { type: 'boolean' },
  help: { type: 'boolean', short: 'h' },
  version: { type: 'boolean', short: 'V' },
};

async function resolveRoot(values) {
  const cwd = path.resolve(values.cwd || process.cwd());
  const root = await repoRoot(cwd);
  if (!root) throw new Error(`${cwd} no es un repositorio git. Ejecuta "agentrelay init" para prepararlo (hace git init, crea un .gitignore con patrones de secretos y un primer commit, pidiendo confirmación).`);
  return root;
}

function resolveRunId(root, id) {
  const runId = id || latestRunId(root);
  if (!runId) throw new Error('No hay ejecuciones en este repositorio');
  return runId;
}

function printResult(state, root, json, values = {}) {
  const dir = runDir(root, state.id);
  if (json) {
    const check = state.lastCheck;
    const output = {
      id: state.id,
      status: state.status,
      reasons: state.statusReasons,
      selfReview: state.selfReview,
      retriesUsed: state.retriesUsed,
      changedFiles: check?.files ?? [],
      validations: check?.validations.map(({ command, passed, exitCode, timedOut }) => ({ command, passed, exitCode, timedOut })) ?? [],
      scopeViolations: check?.scopeViolations ?? [],
      agentReport: state.attempts[state.attempts.length - 1]?.report ?? null,
      usage: state.usage,
      reportFile: path.join(dir, 'report.md'),
      diffFile: path.join(dir, 'diff.patch'),
    };
    process.stdout.write(`${JSON.stringify(output, null, 2)}\n`);
  } else if (values.quiet) {
    process.stdout.write(`${state.id}  ${state.status}\n${path.join(dir, 'report.md')}\n`);
  } else {
    const report = path.join(dir, 'report.md');
    process.stdout.write(existsSync(report) ? readFileSync(report, 'utf8') : `Estado: ${state.status}\n`);
  }
  return state.status === 'escalated' ? 2 : 0;
}

/** Crea el manejador onEvent que muestra los eventos formateados por stderr. */
function eventPrinter(values, root) {
  if (values.quiet) return undefined;
  const startedAtMs = Date.now();
  return (event) => {
    const line = formatEvent(event, startedAtMs, { color: useColor(process.stderr), ...(supportsLinks(process.stderr) ? { links: { root } } : {}) });
    if (line) process.stderr.write(`${line}\n`);
  };
}

async function cmdRun(positionals, values) {
  const source = positionals[0];
  if (!source) throw new Error('Indica la tarea: agentrelay run <tarea.json | ->');
  const task = loadTask(source === '-' ? '-' : path.resolve(source));
  if (values['self-review']) {
    if (!SELF_REVIEW_MODES.includes(values['self-review'])) throw new Error(`--self-review debe ser ${SELF_REVIEW_MODES.join(' | ')}`);
    task.selfReview = values['self-review'];
  }
  const root = await resolveRoot(values);
  const { config, warnings = [] } = loadConfig({ cwd: root, configPath: values.config });
  for (const warning of warnings) process.stderr.write(`[aviso] ${warning}\n`);
  let resumen = null;
  try {
    resumen = await resumenCuentas({ config });
  } catch { /* El resumen auxiliar nunca afecta a la ejecución. */ }
  // Con --json la salida estándar debe seguir siendo JSON.
  const mostrarResumen = () => {
    if (resumen) (values.json ? process.stderr : process.stdout).write(`${resumen.join('\n')}\n`);
  };
  mostrarResumen();
  const onEvent = eventPrinter(values, root);
  const quien = detectarOrquestador();
  const turno = comprobarTurno(root, quien);
  if (!turno.ok) throw new Error(turno.mensaje);
  let state;
  try {
    state = await startRun({ root, task, config, allowDirty: values['allow-dirty'], onEvent, orchestrator: quien });
  } finally {
    registrarActividad(root, quien);
  }
  const lastAttempt = state.attempts[state.attempts.length - 1];
  if (!values.json && lastAttempt && !lastAttempt.report) {
    process.stderr.write('[aviso] El ejecutor no devolvió el informe estructurado; revisa el diff y las validaciones.\n');
  }
  if (!values.json && lastAttempt?.undeclaredFiles?.length) {
    const files = lastAttempt.undeclaredFiles;
    const names = files.slice(0, 5).join(', ');
    process.stderr.write(`[aviso] Hay ${files.length} archivo(s) cambiado(s) que el ejecutor no declaró: ${names}${files.length > 5 ? ', …' : ''}; revisa el diff.\n`);
  }
  if (values.verbose) printAttemptDetails(state, root, config);
  if (values.verbose) {
    const { sources } = loadConfig({ cwd: root, configPath: values.config });
    process.stdout.write(`Archivos de configuración leídos: ${sources.length ? sources.join(', ') : 'ninguno'}\n`);
  }
  const result = printResult(state, root, values.json, values);
  // Repetido al final: en una salida larga el primero se pierde.
  mostrarResumen();
  return result;
}

async function cmdHook(values = {}) {
  let escrito = false;
  try {
    if (process.stdin.isTTY) return 0;
    const chunks = [];
    for await (const chunk of process.stdin) chunks.push(chunk);
    const input = Buffer.concat(chunks).toString('utf8');
    if (input.trim()) {
      let event = null;
      try { event = JSON.parse(input); } catch { event = null; }
      // Claude Code envía hook_event_name; Antigravity, hookEventName.
      if ((event?.hook_event_name ?? event?.hookEventName) === 'SessionStart') {
        const formato = values.antigravity ? 'antigravity' : 'claude';
        const output = sessionStartOutput({
          input, formato,
          usesAgentRelay: projectUsesAgentRelay,
          resumen: (dir) => resumenRelevo(dir, formato === 'antigravity' ? 'antigravity' : 'claude-code', {
            ejecucionesPorRevisar: ejecucionesPorRevisar(dir),
          }),
        });
        if (output) {
          process.stdout.write(`${JSON.stringify(output)}\n`);
          escrito = true;
        }
      } else {
        const decision = hookDecision({
          input,
          now: Date.now(),
          usesAgentRelay: projectUsesAgentRelay,
          readMarker: (sessionId) => {
            try { return readFileSync(path.join(os.tmpdir(), `agentrelay-hook-${sessionId}.txt`), 'utf8'); }
            catch { return null; }
          },
          writeMarker: (sessionId, now) => writeFileSync(path.join(os.tmpdir(), `agentrelay-hook-${sessionId}.txt`), String(now)),
        });
        if (decision) {
          process.stdout.write(`${JSON.stringify(decision)}\n`);
          escrito = true;
        }
      }
    }
  } catch {
    // Un hook no debe interrumpir la herramienta que lo invocó.
  }
  if (!escrito && values.antigravity) {
    try { process.stdout.write('{}\n'); } catch { /* sin salida que escribir */ }
  }
  return 0;
}

/** Ejecuciones pendientes de revisión, para el resumen del relevo. */
function ejecucionesPorRevisar(root) {
  const pendientes = [];
  for (const id of listRunIds(root)) {
    try {
      const state = loadState(root, id);
      if (state.status === 'awaiting_review') pendientes.push({ id, title: state.task?.title || '' });
    } catch {
      // Una ejecución sin estado legible no impide mostrar el resto del relevo.
    }
  }
  return pendientes;
}

async function cmdShow(positionals, values) {
  const root = await resolveRoot(values);
  const state = loadState(root, resolveRunId(root, positionals[0]));
  return printResult(state, root, values.json, values);
}

async function cmdReview(positionals, values) {
  const root = await resolveRoot(values);
  if (!positionals[0]) throw new Error('Indica el id de la ejecución: agentrelay review <id> --decision ...');
  if (!values.decision) throw new Error(`Indica --decision ${DECISIONS.join(' | ')}`);
  let feedback = values.feedback || '';
  if (values['feedback-file']) feedback = readFileSync(path.resolve(values['feedback-file']), 'utf8');
  const onEvent = eventPrinter(values, root);
  const quien = detectarOrquestador();
  const turno = comprobarTurno(root, quien);
  if (!turno.ok) throw new Error(turno.mensaje);
  const state = await applyReview({
    root, id: positionals[0], decision: values.decision, feedback, force: values.force, onEvent, by: quien,
  });
  registrarActividad(root, quien);
  if (values.verbose) {
    const { config, sources } = loadConfig({ cwd: root, configPath: values.config });
    printAttemptDetails(state, root, config);
    process.stdout.write(`Archivos de configuración leídos: ${sources.length ? sources.join(', ') : 'ninguno'}\n`);
  }
  return printResult(state, root, values.json, values);
}

async function cmdCheck(positionals, values) {
  const root = await resolveRoot(values);
  const onEvent = eventPrinter(values);
  const { state, check } = await recheck({ root, id: resolveRunId(root, positionals[0]), onEvent });
  if (values.quiet) {
    process.stdout.write(`${state.id}  ${state.status}\n${path.join(runDir(root, state.id), 'report.md')}\n`);
    return check.passed ? 0 : 1;
  }
  if (values.json) {
    process.stdout.write(`${JSON.stringify({ id: state.id, passed: check.passed, files: check.files, validations: check.validations, scopeViolations: check.scopeViolations }, null, 2)}\n`);
  } else {
    process.stdout.write(`Validación ${check.passed ? 'correcta' : 'fallida'} · informe: ${path.join(runDir(root, state.id), 'report.md')}\n`);
  }
  return check.passed ? 0 : 1;
}

async function cmdList(values) {
  const root = await resolveRoot(values);
  const runs = listRunIds(root).map((id) => {
    const s = loadState(root, id);
    const orphaned = isOrphaned(s, { lastEventMs: lastActivityMs(root, id) });
    const orchestrator = s.orchestrator ?? 'terminal';
    return {
      id, status: orphaned ? 'running (¿interrumpida?)' : s.status, orchestrator,
      attempts: s.attempts.length, title: s.task.title,
    };
  });
  if (values.json) process.stdout.write(`${JSON.stringify(runs, null, 2)}\n`);
  else if (!runs.length) process.stdout.write('No hay ejecuciones.\n');
  else for (const r of runs) {
    const nombre = nombreOrquestador(r.orchestrator);
    process.stdout.write(`${r.id}  ${r.status.padEnd(16)} ${nombre.padEnd(12)} intentos ${r.attempts}  ${r.title}\n`);
  }
  return 0;
}

const dosDigitos = (n) => String(n).padStart(2, '0');
const diaMesCorto = (date) => `${dosDigitos(date.getDate())}-${dosDigitos(date.getMonth() + 1)}`;
const horaCorta = (date) => `${dosDigitos(date.getHours())}:${dosDigitos(date.getMinutes())}`;

function lineaTurno(turno) {
  const desde = new Date(turno.desde);
  const actividad = new Date(turno.actividad);
  const minutos = Number.isFinite(actividad.getTime()) ? Math.max(0, Math.floor((Date.now() - actividad.getTime()) / 60000)) : 0;
  return `Turno: ${nombreOrquestador(turno.orquestador)} desde ${diaMesCorto(desde)} ${horaCorta(desde)} · última actividad hace ${minutos} min`;
}

async function cmdNota(positionals, values) {
  const root = await resolveRoot(values);
  const texto = positionals.join(' ').trim();
  if (texto) {
    const quien = detectarOrquestador();
    anadirNota(root, texto, { orquestador: quien });
    registrarActividad(root, quien);
    process.stdout.write(`Nota guardada (${nombreOrquestador(quien)}).\n`);
    return 0;
  }
  const notas = leerNotas(root);
  if (values.json) {
    process.stdout.write(`${JSON.stringify(notas, null, 2)}\n`);
    return 0;
  }
  if (!notas.length) {
    process.stdout.write('No hay notas.\n');
    return 0;
  }
  for (const nota of notas) {
    const fecha = new Date(nota.at);
    process.stdout.write(`${diaMesCorto(fecha)} ${horaCorta(fecha)} · ${nombreOrquestador(nota.orquestador)}: ${nota.texto}\n`);
  }
  return 0;
}

async function cmdTurno(positionals, values) {
  const root = await resolveRoot(values);
  const accion = positionals[0];
  const quien = detectarOrquestador();
  if (accion === 'tomar') {
    if (quien === 'terminal') {
      throw new Error('Solo un orquestador (Claude Code o Antigravity) puede tomar el turno; usa AGENTRELAY_ORQUESTADOR para indicarlo.');
    }
    process.stdout.write(`${lineaTurno(tomarTurno(root, quien))}\n`);
    return 0;
  }
  if (accion === 'soltar') {
    soltarTurno(root);
    process.stdout.write('Turno liberado.\n');
    return 0;
  }
  if (accion) throw new Error('Uso: agentrelay turno [tomar|soltar]');
  const turno = leerTurno(root);
  process.stdout.write(turno ? `${lineaTurno(turno)}\n` : 'Nadie tiene el turno.\n');
  return 0;
}

const USO_CONSULTA = 'Uso: agentrelay consulta <antigravity|claude> [--model <modelo>] <pregunta…>';

async function leerPreguntaStdin() {
  const chunks = [];
  for await (const chunk of process.stdin) chunks.push(chunk);
  return Buffer.concat(chunks).toString('utf8').trim();
}

async function cmdConsulta(positionals, values) {
  const destino = positionals[0];
  const con = ['antigravity', 'agy', 'gemini'].includes(destino) ? 'antigravity'
    : ['claude', 'claude-code'].includes(destino) ? 'claude'
      : null;
  if (!con) throw new Error(USO_CONSULTA);
  let pregunta = positionals.slice(1).join(' ').trim();
  if ((!pregunta || pregunta === '-') && !process.stdin.isTTY) pregunta = await leerPreguntaStdin();
  if (!pregunta) throw new Error(USO_CONSULTA);
  const root = await resolveRoot(values);
  let patch = null;
  let preguntaEnviada = pregunta;
  if (values.diff) {
    patch = await obtenerDiff({ root, que: values.diff });
    const { config } = loadConfig({ cwd: root, configPath: values.config });
    preguntaEnviada = promptRevision({
      task: { objective: pregunta },
      patch,
      maxDiffChars: config.report?.maxDiffChars,
    });
  }
  const nombre = con === 'antigravity' ? 'Antigravity' : 'Claude Code';
  process.stderr.write(`Consultando a ${nombre} en una copia temporal del repositorio (solo lectura)…\n`);
  const res = await consultarSobreCopia({ root, con, modelo: values.model, pregunta: preguntaEnviada });
  const veredicto = patch ? leerVeredicto(res.texto) : null;
  if (values.json) {
    const salida = patch
      ? { ...res, veredicto, diff: { que: values.diff, caracteres: patch.length } }
      : res;
    process.stdout.write(`${JSON.stringify(salida, null, 2)}\n`);
    return res.ok ? 0 : 1;
  }
  if (!res.ok) {
    process.stderr.write(`La consulta ha fallado: ${res.error}\n`);
    return 1;
  }
  process.stdout.write(res.texto.endsWith('\n') ? res.texto : `${res.texto}\n`);
  if (veredicto) {
    const lineas = [`Veredicto: ${veredicto.veredicto}`];
    if (veredicto.problemas.length) lineas.push('Problemas:', ...veredicto.problemas.map((item) => `- ${item}`));
    if (veredicto.riesgos.length) lineas.push('Riesgos:', ...veredicto.riesgos.map((item) => `- ${item}`));
    process.stdout.write(`${lineas.join('\n')}\n`);
  }
  return 0;
}

async function cmdStatus(values) {
  const root = await resolveRoot(values);
  const state = await collectProjectState(root);
  if (values.write) await writeProjectState(root);
  process.stdout.write(values.json ? `${JSON.stringify(state, null, 2)}\n` : renderProjectState(state));
  return 0;
}

async function cmdWatch(positionals, values) {
  const root = await resolveRoot(values);
  const controller = new AbortController();
  const onSigint = () => controller.abort();
  process.once('SIGINT', onSigint);
  try {
    await watchRuns({
      root,
      id: positionals[0],
      write: (line) => process.stdout.write(`${line}\n`),
      color: useColor(process.stdout),
      ...(supportsLinks(process.stdout) ? { links: { root } } : {}),
      signal: controller.signal,
    });
  } finally {
    process.removeListener('SIGINT', onSigint);
  }
  return 0;
}

async function cmdRecover(positionals, values) {
  const root = await resolveRoot(values);
  const isOrphan = (id) => isOrphaned(loadState(root, id), { lastEventMs: lastActivityMs(root, id) });
  if (!positionals[0]) {
    const ids = listRunIds(root).filter(isOrphan);
    if (!ids.length) process.stdout.write('Ninguna ejecución interrumpida.\n');
    else for (const id of ids) { const state = loadState(root, id); process.stdout.write(`${id}  ${state.createdAt || '-'}  ${state.task?.title || '-'}\n`); }
    return 0;
  }
  const id = positionals[0];
  const state = loadState(root, id);
  if (!isOrphan(id)) {
    process.stderr.write(state.status === 'running' ? `La ejecución ${id} sigue en curso (proceso ${state.pid ?? 'desconocido'}).\n` : `La ejecución ${id} no está en curso.\n`);
    return 1;
  }
  state.status = 'interrupted';
  state.statusReasons = ['el proceso que la ejecutaba terminó sin cerrarla'];
  const attempt = state.attempts?.at(-1);
  if (attempt && attempt.startedAt && attempt.durationMs == null) { attempt.ok = false; attempt.error = 'interrumpido'; }
  const dir = runDir(root, id);
  writeFileSync(path.join(dir, 'state.json'), `${JSON.stringify({ ...state, updatedAt: new Date().toISOString() }, null, 2)}\n`);
  appendEvent(root, id, { type: 'status', status: 'interrupted', runId: id, reasons: state.statusReasons });
  let patch = ''; try { patch = readFileSync(path.join(dir, 'diff.patch'), 'utf8'); } catch {}
  writeFileSync(path.join(dir, 'report.md'), renderReport(state, patch, state.config?.report));
  const changes = await pendingChanges(root);
  const paths = changes.slice(0, 10).map((line) => line.slice(3));
  const count = `${changes.length} archivo(s) modificado(s)`;
  process.stdout.write(`El ejecutor dejó en el repositorio: ${count}${paths.length ? `\n${paths.join('\n')}` : ''}\n\nSiguientes pasos:\nagentrelay check ${id}\nagentrelay review ${id} --decision fix --feedback "..."\nagentrelay review ${id} --decision reject\n`);
  return 0;
}

async function cmdDoctor(values, rerun = false) {
  const fixes = [];
  let ok = true;
  const line = (good, text) => {
    if (!good) ok = false;
    if (good && values.quiet) return;
    process.stdout.write(`${good ? '[ok]   ' : '[fallo]'} ${text}\n`);
  };
  const warn = (text) => (values.quiet ? process.stderr : process.stdout).write(`[aviso] ${text}\n`);
  const major = Number(process.versions.node.split('.')[0]);
  line(major >= 20, `Node.js ${process.versions.node} (se necesita >= 20) · ${process.platform}/${process.arch}`);

  const gitVersion = await runProcess('git', ['--version'], { windowsShell: false, timeoutMs: 30_000 });
  line(gitVersion.code === 0, gitVersion.code === 0 ? gitVersion.stdout.trim() : 'git no disponible');

  const cwd = path.resolve(values.cwd || process.cwd());
  const root = gitVersion.code === 0 ? await repoRoot(cwd) : null;
  line(Boolean(root), root ? `Repositorio: ${root}` : `${cwd} no es un repositorio git`);

  let config;
  try {
    const loaded = loadConfig({ cwd: root || cwd, configPath: values.config });
    config = loaded.config;
    line(true, `Configuración: ${loaded.sources.length ? loaded.sources.join(', ') : 'valores por defecto'}`);
    for (const warning of loaded.warnings) warn(warning);
    if (config.executor.sandbox === false) warn('Codex se ejecuta sin aislamiento (executor.sandbox = false): puede leer y modificar todo lo que alcance tu usuario, y executor.network no le corta la red.');
  } catch (error) {
    line(false, error.message);
  }

  if (config) {
    const executor = config.executor;
    const model = [executor.provider, executor.model].filter(Boolean).join('/') || 'modelo por defecto del ejecutor';
    let adapter = null;
    let modelCheckAllowed = false;
    try {
      adapter = getExecutor(executor.type);
      const version = await adapter.version(executor);
      modelCheckAllowed = true;
      line(true, `Ejecutor ${executor.type} ${version} · ${model}`);
      if (values.verbose) process.stdout.write(`        ${adapter.commandParts(executor.command).join(' ')}\n`);
      if (adapter.authStatus) {
        const auth = await adapter.authStatus(executor);
        line(auth.ok, auth.ok ? `Sesión: ${auth.message}` : auth.message);
        modelCheckAllowed = auth.ok;
      }
    } catch (error) {
      const hint = adapter?.installHint || 'Ejecuta "npm install" en la carpeta de AgentRelay.';
      line(false, `Ejecutor ${executor.type} no disponible (${error.message})${error.message.includes(hint) ? '' : `. ${hint}`}`);
    }
    if (executor.type === 'codex') {
      const configured = hasApiProfile();
      const fallbackEnabled = executor.apiFallback !== false;
      line(true, configured
        ? fallbackEnabled
          ? 'Respaldo por API de pago: configurado (solo se usa si se agota la cuota gratuita de ChatGPT)'
          : 'Respaldo por API de pago: desactivado (executor.apiFallback = false)'
        : 'Respaldo por API de pago: no configurado (para tenerlo: agentrelay login --api)');
      const quota = loadQuota(agentrelayHome());
      const quotaId = quotaIdCuenta('luna');
      if (quotaIsExhausted(quota, quotaId)) {
        const until = new Date(quota.exhausted[quotaId].until);
        const hour = `${String(until.getHours()).padStart(2, '0')}:${String(until.getMinutes()).padStart(2, '0')}`;
        const apiUse = configured && fallbackEnabled ? 'la API de pago' : 'nada: no hay respaldo por API';
        line(true, `Cuota gratuita de ChatGPT: agotada hasta las ${hour} (se vuelve a probar sola; mientras tanto se usa ${apiUse})`);
      }
      const lastQuota = lastQuotaEvent(quota, quotaId);
      const recoveredAt = lastQuota?.event === 'restablecida' ? new Date(lastQuota.at) : null;
      const now = new Date();
      if (recoveredAt && Number.isFinite(recoveredAt.getTime())
        && recoveredAt.getFullYear() === now.getFullYear()
        && recoveredAt.getMonth() === now.getMonth()
        && recoveredAt.getDate() === now.getDate()) {
        line(true, `Cuota gratuita de ChatGPT: restablecida (${recoveredAt.toLocaleString()})`);
      }
    }
    if (modelCheckAllowed) {
      const modelCheck = await checkExecutorModel(executor, { adapter });
      if (!modelCheck.unknown) {
        line(modelCheck.ok, modelCheck.ok
          ? `Modelo ${executor.model || 'por defecto'} disponible para ${executor.type}`
          : modelCheck.message);
      }
    }
  }

  if (values.verbose && config) {
    const loaded = loadConfig({ cwd: root || path.resolve(values.cwd || process.cwd()), configPath: values.config });
    process.stdout.write(`Archivos de configuración: ${loaded.sources.length ? loaded.sources.join(', ') : 'ninguno'}\n`);
  }

  // Instrucciones del orquestador: tras actualizar AgentRelay pueden haber cambiado.
  const globalStatus = blockStatus(globalInstructionsPath(values['claude-dir']), GLOBAL_BLOCK);
  if (globalStatus === 'current') line(true, 'Instrucciones globales del orquestador: al día');
  else {
    warn(globalStatus === 'outdated' ? 'Las instrucciones globales del orquestador están desactualizadas. Ejecuta "agentrelay setup".' : 'Las instrucciones globales del orquestador no están instaladas. Ejecuta "agentrelay setup".');
    fixes.push({ text: 'Actualizar las instrucciones globales y los comandos de Claude Code.', apply: () => cmdSetup({ ...values, yes: true }) });
  }
  const commandStatus = commandsStatus(values['claude-dir']);
  const legacyCommands = legacyCommandsStatus(values['claude-dir']);
  if (legacyCommands.length) warn('Quedan comandos antiguos /agentrelay:â€¦ de una versión anterior. Ejecuta "agentrelay setup" para sustituirlos por /ar:â€¦.');
  if (commandStatus.details.every(({ state }) => state === 'foreign')) {
    process.stdout.write('[ok]   Los comandos de Claude Code existentes son tuyos; se conservan.\n');
  } else if (commandStatus.status === 'current') line(true, 'Comandos de Claude Code (/ar:…): al día');
  else if (commandStatus.status === 'outdated') warn('Los comandos de Claude Code (/ar:…) están desactualizados. Ejecuta "agentrelay setup".');
  else warn('Los comandos de Claude Code (/ar:…) no están instalados. Ejecuta "agentrelay setup".');
  if (!fixes.length && (legacyCommands.length || commandStatus.status !== 'current') && globalStatus === 'current') {
    fixes.push({ text: 'Actualizar las instrucciones globales y los comandos de Claude Code.', apply: () => cmdSetup({ ...values, yes: true }) });
  }
  const delegationHookStatus = hookStatus(values['claude-dir'] || path.join(os.homedir(), '.claude'));
  if (delegationHookStatus === 'current') line(true, 'Hook de delegación de Claude Code: al día');
  else {
    warn(`Hook de delegación de Claude Code ${delegationHookStatus === 'outdated' ? 'desactualizado' : delegationHookStatus === 'invalid' ? 'inválido' : 'no instalado'}. Ejecuta "agentrelay setup".`);
    if (delegationHookStatus === 'missing' || delegationHookStatus === 'outdated') {
      fixes.push({ text: 'Instalar o actualizar el hook de delegación de Claude Code.', apply: () => cmdSetup({ ...values, yes: true }) });
    }
  }
  try {
    if (await isInstalled('antigravity')) {
      const status = antigravityStatus(values['antigravity-dir'] || antigravityConfigDir());
      if (status === 'current') line(true, 'Antigravity como orquestador: al día');
      else if (status === 'missing') warn('Antigravity como orquestador: no preparado (opcional: agentrelay setup --antigravity)');
      else warn('Antigravity como orquestador: desactualizado (agentrelay setup --antigravity)');
    }
  } catch {
    // Una comprobación opcional de Antigravity no debe impedir el resto de doctor.
  }
  const oldChecksFile = path.join(agentrelayHome(), 'model-checks.json');
  if (existsSync(oldChecksFile)) {
    warn(`${oldChecksFile} es un archivo del ranquing antiguo y ya no se usa.`);
    fixes.push({ text: `Borrar ${oldChecksFile} (archivo del ranquing antiguo, ya no se usa).`, apply: async () => { rmSync(oldChecksFile, { force: true }); return 0; } });
  }
  if (root) {
    const interrupted = listRunIds(root).filter((id) => { const state = loadState(root, id); return state.status === 'interrupted' || isOrphaned(state, { lastEventMs: lastActivityMs(root, id) }); });
    if (interrupted.length) warn(`Hay ${interrupted.length} ejecución(es) interrumpida(s): ${interrupted.join(', ')}. Ejecuta "agentrelay recover".`);
    for (const id of interrupted) {
      const state = loadState(root, id);
      if (isOrphaned(state, { lastEventMs: lastActivityMs(root, id) })) fixes.push({ text: `Marcar la ejecución ${id} como interrumpida.`, apply: () => cmdRecover([id], values) });
    }
    const projectStatus = projectInstructionStatus(root);
    if (projectStatus === 'current') line(true, 'Instrucciones de AgentRelay en este proyecto: al día');
    else if (projectStatus === 'outdated') {
      warn('Las instrucciones de AgentRelay de este proyecto están desactualizadas. Ejecuta "agentrelay init".');
      if (await isClean(root)) fixes.push({ text: 'Actualizar las instrucciones de AgentRelay de este proyecto.', apply: () => cmdInit({ ...values, cwd: root, yes: true }) });
    }
    else warn('Este proyecto no tiene las instrucciones de AgentRelay. Ejecuta "agentrelay init".');
    const gitignore = path.join(root, '.gitignore');
    const ignoredEntries = existsSync(gitignore) ? readFileSync(gitignore, 'utf8').split(/\r?\n/) : [];
    if (!ignoredEntries.includes('.agentrelay/') || !ignoredEntries.includes(CONFIG_FILE)) {
      warn('Falta .agentrelay/ o agentrelay.config.json en .gitignore. Ejecuta "agentrelay init".');
      fixes.push({ text: 'Añadir las entradas de AgentRelay que faltan a .gitignore.', apply: async () => { ensureProjectConfigIgnored(root); return 0; } });
    }
  }
  if (!rerun && values.fix) {
    for (const fix of fixes) {
      const answer = await confirm(`${fix.text} ¿Arreglarlo?`, { yes: values.yes });
      if (answer === true) await fix.apply();
      else if (answer === null) process.stderr.write('Ejecuta de nuevo con --yes para aplicar el cambio.\n');
    }
    return cmdDoctor({ ...values, fix: false }, true);
  }
  if (!rerun && !values.fix && fixes.length) warn(`Puedes arreglar ${fixes.length} problema(s) con: agentrelay doctor --fix`);
  return ok ? 0 : 1;
}

function configHome() { return agentrelayHome(); }

function configLeaves(value, prefix = '', result = {}) {
  if (value && typeof value === 'object' && !Array.isArray(value) && Object.keys(value).length) {
    for (const [key, child] of Object.entries(value)) configLeaves(child, prefix ? `${prefix}.${key}` : key, result);
  } else result[prefix] = value;
  return result;
}

async function cmdConfig(positionals, values, migrationResult) {
  const action = positionals[0] || 'show';
  const requestedCwd = path.resolve(values.cwd || process.cwd());
  let root;
  try { root = await repoRoot(requestedCwd); } catch {}
  const cwd = root || requestedCwd;
  const userFile = path.join(configHome(), 'config.json');
  const projectFile = path.join(cwd, CONFIG_FILE);
  if (action === 'migrate' && positionals.length === 1) {
    let result = migrationResult;
    if (!result) {
      try {
        result = migrateConfig({ home: agentrelayHome(), cwd, dryRun: values['dry-run'] });
      } catch (error) {
        process.stderr.write(`[aviso] No se pudo migrar la configuración: ${error.message}\n`);
        return 0;
      }
      for (const { from, error } of result.errors) process.stderr.write(`[aviso] No se pudo migrar ${from}: ${error}\n`);
    }
    if (result.failure || (result.errors.length && !result.actions.length)) return 0;
    if (!result.actions.length) {
      process.stdout.write('Nada que migrar\n');
      return 0;
    }
    for (const { from, into, backup } of result.actions) {
      process.stdout.write(`${values['dry-run'] ? 'Se migraría' : 'Migrado'} ${from} → ${into} (copia: ${backup})\n`);
    }
    return 0;
  }
  if (action === 'path' && positionals.length === 1) {
    for (const [label, file] of [['Usuario', userFile], ['Proyecto', projectFile]]) process.stdout.write(`${label}: ${file} (${existsSync(file) ? 'existe' : 'no existe'})\n`);
    return 0;
  }
  if (action === 'init' && positionals.length === 1) {
    const target = values.local || values.project ? projectFile : userFile;
    if (existsSync(target) && !values.force) {
      process.stdout.write(`${target} ya existe\n`);
      return 1;
    }
    mkdirSync(path.dirname(target), { recursive: true });
    writeFileSync(target, configTemplate({ scope: values.project || values.local ? 'project' : 'user' }), 'utf8');
    process.stdout.write(`Creado ${target}\n`);
    if (!values.quiet) process.stdout.write('Descomenta las opciones para cambiar sus valores.\n');
    return 0;
  }
  if ((action !== 'show' || positionals.length > 1) && positionals.length) {
    process.stderr.write('Uso: agentrelay config [show|path|init [--project|--local (obsoleto)] [--force]|migrate [--dry-run]]\n');
    return 1;
  }
  const loaded = loadConfig({ cwd, configPath: values.config });
  const sections = new Map();
  for (const [key, value] of Object.entries(configLeaves(loaded.config))) {
    const section = key.split('.')[0];
    if (!sections.has(section)) sections.set(section, []);
    sections.get(section).push(`${key} = ${JSON.stringify(value)}   (${loaded.origins[key] || 'defecto'})`);
  }
  for (const [section, rows] of sections) process.stdout.write(`${section}\n${rows.join('\n')}\n`);
  process.stdout.write(loaded.sources.length ? `Archivos leídos:\n${loaded.sources.map((file) => `  ${file}`).join('\n')}\n` : 'Archivos leídos: ninguno: se usan los valores por defecto\n');
  for (const warning of loaded.warnings) process.stdout.write(`[aviso] ${warning}\n`);
  return 0;
}

function printAttemptDetails(state, root, config) {
  const adapter = getExecutor(config.executor.type);
  const command = adapter.commandParts(config.executor.command)[0] || String(config.executor.command);
  const dir = runDir(root, state.id);
  process.stdout.write(`Ejecutor: ${command}\n`);
  for (const attempt of state.attempts) {
    const base = `attempt-${attempt.n}-${attempt.kind}`;
    process.stdout.write(`Archivos del intento ${attempt.n}: ${path.join(dir, `${base}.prompt.md`)} · ${path.join(dir, `${base}.ndjson`)} · ${path.join(dir, `${base}.stderr.log`)} · ${path.join(dir, 'report.md')}\n`);
  }
}

const EFFORT_ES = { low: 'bajo', medium: 'medio', high: 'alto', xhigh: 'extremo', max: 'máximo', none: 'ninguno' };

function effectiveDescription(loaded, key) {
  const parts = key.split('.');
  const value = parts.length === 1 ? loaded.config[parts[0]] : loaded.config[parts[0]][parts[1]];
  return `${JSON.stringify(value)} (${loaded.origins[key] || 'defecto'})`;
}

function inlineComment(line) {
  let quoted = false, escaped = false;
  for (let i = 0; i < line.length - 1; i++) {
    const char = line[i];
    if (quoted) {
      if (escaped) escaped = false;
      else if (char === '\\') escaped = true;
      else if (char === '"') quoted = false;
    } else if (char === '"') quoted = true;
    else if (char === '/' && line[i + 1] === '/') return line.slice(i).trimEnd();
  }
  return '';
}

function preserveInlineComment(previousText, nextText, dottedKey) {
  const leaf = dottedKey.split('.').at(-1);
  const property = new RegExp(`^[\\t ]*"${leaf}"\\s*:`);
  const oldLine = previousText.split(/\r?\n/).find(line => property.test(line));
  const comment = oldLine && inlineComment(oldLine);
  if (!comment) return nextText;
  const lines = nextText.split(/\r?\n/);
  const index = lines.findIndex(line => property.test(line));
  if (index !== -1 && !inlineComment(lines[index])) lines[index] = `${lines[index]} ${comment}`;
  return lines.join(nextText.includes('\r\n') ? '\r\n' : '\n');
}

async function applySetting(key, parsed, values) {
  const project = Boolean(values.project || values.local);
  const cwd = project ? await resolveRoot(values) : path.resolve(values.cwd || process.cwd());
  const home = agentrelayHome();
  const file = project ? path.join(cwd, CONFIG_FILE) : path.join(home, 'config.json');
  const hadFile = existsSync(file);
  const previousText = hadFile ? readFileSync(file, 'utf8') : configTemplate({ scope: project ? 'project' : 'user' });
  let priorConfig;
  try { priorConfig = loadConfig({ cwd, configPath: values.config, home }).config; } catch { priorConfig = null; }
  const changedExecutor = key === 'executor.type' && priorConfig && priorConfig.executor.type !== parsed.value;
  let nextText = parsed.unset ? unsetConfigValue(previousText, key) : setConfigValue(previousText, key, parsed.value);
  nextText = preserveInlineComment(previousText, nextText, key);
  if (changedExecutor) for (const extra of ['executor.model', 'executor.provider', 'executor.command']) {
    const changedText = unsetConfigValue(nextText, extra);
    nextText = preserveInlineComment(nextText, changedText, extra);
  }
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, nextText, 'utf8');
  let loaded;
  try { parseJsonc(nextText); loaded = loadConfig({ cwd, configPath: values.config, home }); }
  catch (error) { if (hadFile) writeFileSync(file, previousText, 'utf8'); else rmSync(file, { force: true }); throw error; }
  const shown = parsed.unset ? effectiveDescription(loaded, key) : JSON.stringify(parsed.value);
  const suffix = project ? ` (solo en este proyecto: ${CONFIG_FILE})` : '';
  process.stdout.write(`✔ ${key} = ${shown}${suffix}\n`);
  if (changedExecutor) process.stdout.write('Se eliminaron model, provider y command guardados para el ejecutor anterior.\n');
  if (!parsed.unset && loaded.origins[key] !== file) {
    const origin = loaded.origins[key];
    const label = origin && path.basename(origin) === CONFIG_FILE ? `${CONFIG_FILE} del proyecto` : origin && path.basename(origin) === 'config.json' ? 'config.json del usuario' : null;
    if (label) process.stdout.write(`Ojo: ${label} lo sustituye por ${effectiveDescription(loaded, key)}\n`);
  }
  if (!parsed.unset && key === 'executor.thinking') {
    const adapter = getExecutor(loaded.config.executor.type);
    const models = await adapter.listModels?.(loaded.config.executor) || [];
    const model = models.find((item) => item.id === loaded.config.executor.model);
    if (model?.efforts && !model.efforts.includes(parsed.value)) process.stdout.write(`Aviso: ${model.id} admite: ${model.efforts.map((effort) => EFFORT_ES[effort] || effort).join(', ')}\n`);
  }
  if (!parsed.unset && key === 'executor.model') {
    const adapter = getExecutor(loaded.config.executor.type);
    const models = await adapter.listModels?.(loaded.config.executor) || [];
    if (models.length && !models.some((item) => item.id === parsed.value)) process.stdout.write(`Aviso: ${parsed.value} no está en la lista de modelos de la cuenta (puede ser nuevo o no estar disponible).\n`);
  }
  return 0;
}

async function cmdSet(positionals, values) {
  if (positionals.length !== 2) throw new Error('Uso: agentrelay set <clave> <valor>');
  const [alias, raw] = positionals;
  const key = canonicalSetting(alias);
  if (!key) throw new Error(`Opción no ajustable: ${alias}`);
  return applySetting(key, parseSettingValue(key, raw), values);
}

async function cmdUnset(positionals, values) {
  if (positionals.length !== 1) throw new Error('Uso: agentrelay unset <clave>');
  const key = canonicalSetting(positionals[0]);
  if (!key) throw new Error(`Opción no ajustable: ${positionals[0]}`);
  return applySetting(key, { unset: true }, values);
}

async function cmdExecutors(positionals, values) {
  const action = positionals[0];
  const dir = executorsDir();
  if (!action) {
    process.stdout.write('Para ver y cambiar de ejecutor usa: agentrelay use (o agentrelay use --list). Para instalar uno: agentrelay executors add <nombre>\n');
    return 0;
  }
  if (action !== 'add' || positionals.length !== 2) {
    process.stderr.write('Uso: agentrelay executors [add <nombre>]\n');
    return 1;
  }
  const name = positionals[1];
  const entry = getCatalogEntry(name, dir);
  if (!entry) {
    process.stderr.write(`Ejecutor desconocido: ${name}. Disponibles: ${CATALOG.map((item) => item.name).join(', ')}.${name === 'cline' ? ' Cline se retiró; usa: agentrelay use opencode deepseek/deepseek-flash' : ''}\n`);
    return 1;
  }
  if (entry.bundled) {
    process.stdout.write('Codex ya viene incluido con AgentRelay.\n');
    return 0;
  }
  if (await isInstalled(name, { dir })) {
    process.stdout.write(`${entry.title} ya está instalado en ${dir}.\n`);
    return 0;
  }
  return installOptionalExecutor(name, dir);
}

async function installOptionalExecutor(name, dir = executorsDir()) {
  const entry = getCatalogEntry(name, dir);
  if (entry.npmPackage) process.stdout.write(`Se instalará ${entry.title} en ${dir}.\n`);
  const result = await installExecutor(name, { dir });
  if (!result.ok) {
    process.stderr.write(`No se pudo instalar ${entry.title}: ${result.error}\n`);
    return 1;
  }
  process.stdout.write(`✔ ${entry.title} instalado en ${dir}\n`);
  if (entry.connect) process.stdout.write(`Conéctalo con: ${entry.connect}\n`);
  process.stdout.write(`Para usarlo: agentrelay use ${name}\n`);
  return 0;
}

async function signIn(adapter, executor, { device = false, browser = false, showAccountHint = true } = {}) {
  const browserStatus = canOpenBrowser();
  const useDevice = device || (!browser && !browserStatus.ok);
  if (showAccountHint && adapter.accountHint) process.stdout.write(`${adapter.accountHint}\n`);
  if (!device && !browser && !browserStatus.ok && showAccountHint) {
    process.stdout.write(`No se puede abrir un navegador en este equipo (${browserStatus.reason}): se usará el código de dispositivo.\n`);
  }
  if (showAccountHint) process.stdout.write(useDevice
    ? 'Se mostrará un código para iniciar sesión con tu cuenta de ChatGPT.\n'
    : 'Se abrirá el navegador para iniciar sesión con tu cuenta de ChatGPT…\n');
  await adapter.login(executor, { device: useDevice });
  const result = adapter.authStatus ? await adapter.authStatus(executor) : { ok: true };
  if (result.ok) {
    process.stdout.write('✔ Sesión iniciada\n');
    return 0;
  }
  process.stderr.write(`No se pudo iniciar sesión: ${result.message} Prueba "agentrelay login --device".\n`);
  if (showAccountHint && adapter.accountHint && !result.message?.includes(adapter.accountHint)) process.stderr.write(`${adapter.accountHint}\n`);
  return 1;
}

async function readApiKey() {
  if (!process.stdin.isTTY) {
    const chunks = [];
    for await (const chunk of process.stdin) chunks.push(Buffer.from(chunk));
    return Buffer.concat(chunks).toString('utf8').trim();
  }

  if (typeof process.stdin.setRawMode !== 'function') throw new Error('No se puede leer una clave sin eco en este terminal.');
  process.stderr.write('Pega tu clave de API de OpenAI (no se mostrará): ');
  const wasRaw = process.stdin.isRaw;
  process.stdin.setRawMode(true);
  process.stdin.resume();
  return new Promise((resolve) => {
    let value = '';
    let finished = false;
    const finish = (result) => {
      if (finished) return;
      finished = true;
      process.stdin.removeListener('data', onData);
      process.stdin.setRawMode(Boolean(wasRaw));
      process.stdin.pause();
      process.stderr.write('\n');
      resolve(result);
    };
    const onData = (chunk) => {
      for (const byte of chunk) {
        if (byte === 3) return finish(null);
        if (byte === 10 || byte === 13) return finish(value.trim());
        if (byte === 8 || byte === 127) value = [...value].slice(0, -1).join('');
        else if (byte >= 32) value += Buffer.from([byte]).toString('utf8');
      }
    };
    process.stdin.on('data', onData);
  });
}

function safeProfilePath() {
  const home = path.resolve(agentrelayHome());
  const profile = path.resolve(apiProfileDir());
  if (path.basename(profile) !== 'codex-api' || path.dirname(profile) !== home) {
    throw new Error('La ruta del perfil de API no está dentro de AGENTRELAY_HOME.');
  }
  return profile;
}

function invokeCodex(executor, args, env, input = '') {
  const [command, ...prefix] = codexCommandParts(executor.command);
  return new Promise((resolve) => {
    let stdout = '';
    let stderr = '';
    let error = null;
    let settled = false;
    const finish = (code) => {
      if (settled) return;
      settled = true;
      resolve({ code, stdout, stderr, error });
    };
    let child;
    try {
      child = spawn(command, [...prefix, ...args], {
        env,
        stdio: ['pipe', 'pipe', 'pipe'],
        ...(process.platform === 'win32' && /\.cmd$/i.test(command) ? { shell: true } : {}),
      });
    } catch (spawnError) {
      error = spawnError;
      finish(null);
      return;
    }
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', (chunk) => { stdout += chunk; });
    child.stderr.on('data', (chunk) => { stderr += chunk; });
    child.once('error', (spawnError) => { error = spawnError; finish(null); });
    child.once('close', (code) => finish(code));
    child.stdin.on('error', () => {});
    child.stdin.end(input);
  });
}

function writeMaskedCodexOutput(result, key) {
  const redact = (text) => {
    const masked = maskSecrets(text);
    return key ? masked.split(key).join('clave de API') : masked;
  };
  const stdout = redact(result.stdout);
  const stderr = redact(result.stderr);
  if (stdout) process.stdout.write(stdout + (stdout.endsWith('\n') ? '' : '\n'));
  if (stderr) process.stderr.write(stderr + (stderr.endsWith('\n') ? '' : '\n'));
}

async function configureApiLogin(executor, { remove = false } = {}) {
  const profile = safeProfilePath();
  if (remove) {
    if (existsSync(profile)) {
      rmSync(profile, { recursive: true, force: true });
      process.stdout.write('Respaldo por API eliminado. Tu sesión de ChatGPT no se ha tocado.\n');
    } else process.stdout.write('No había respaldo por API configurado.\n');
    return 0;
  }

  const key = await readApiKey();
  if (key === null) {
    process.stderr.write('Inicio de sesión cancelado.\n');
    return 1;
  }
  if (!key) {
    process.stderr.write('La clave de API está vacía.\n');
    return 1;
  }
  if (!key.startsWith('sk-')) process.stderr.write('Aviso: la clave no empieza por "sk-"; se enviará a Codex igualmente.\n');

  mkdirSync(profile, { recursive: true });
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => name.toLowerCase() !== 'openai_api_key'));
  env.CODEX_HOME = profile;
  let login;
  try {
    login = await invokeCodex(executor, ['login', '--with-api-key'], env, `${key}\n`);
  } catch (error) {
    login = { code: null, stdout: '', stderr: '', error };
  }
  writeMaskedCodexOutput(login, key);
  if (login.code !== 0 || login.error || !hasApiProfile()) {
    try { rmSync(path.join(profile, 'auth.json'), { force: true }); } catch {}
    process.stderr.write(`No se pudo configurar el respaldo por API${login.error ? `: ${maskSecrets(String(login.error.message).split(key).join('clave de API'))}` : '.'}\n`);
    return 1;
  }

  let status;
  try { status = await invokeCodex(executor, ['login', 'status'], env); }
  catch (error) { status = { code: null, stdout: '', stderr: '', error }; }
  writeMaskedCodexOutput(status, key);
  if (status.code !== 0 || status.error) {
    try { rmSync(path.join(profile, 'auth.json'), { force: true }); } catch {}
    process.stderr.write(`No se pudo comprobar el respaldo por API${status.error ? `: ${maskSecrets(String(status.error.message).split(key).join('clave de API'))}` : '.'}\n`);
    return 1;
  }
  const message = (status.stdout || status.stderr).split(/\r?\n/).find((line) => line.trim())?.trim() || 'Logged in using an API key';
  process.stdout.write(`✔ Respaldo por API de pago configurado (${maskSecrets(message).split(key).join('clave de API')}).\n`);
  process.stdout.write('Se usará solo si se agota la cuota gratuita de ChatGPT; tu sesión de ChatGPT no se ha tocado. Para desactivarlo: agentrelay set executor.apiFallback false --local, o quítalo con: agentrelay login --api --remove\n');
  return 0;
}

async function cmdLogin(positionals, values) {
  if (values.api) {
    if (positionals.length || values.device) {
      process.stderr.write('Uso no válido: --api no se puede combinar con un ejecutor ni con --device.\n');
      return 1;
    }
    if (values.remove) return configureApiLogin(null, { remove: true });
    const cwd = path.resolve(values.cwd || process.cwd());
    const { config } = loadConfig({ cwd, configPath: values.config });
    if (config.executor.type !== 'codex') {
      process.stderr.write('login --api solo está disponible con el ejecutor codex.\n');
      return 1;
    }
    return configureApiLogin(config.executor);
  }
  if (values.remove) {
    process.stderr.write('Uso no válido: --remove requiere --api.\n');
    return 1;
  }
  if (positionals.length === 1 && ['antigravity', 'agy'].includes(positionals[0])) return loginAntigravity();
  if (positionals.length) {
    if (positionals.length !== 1 || positionals[0] !== 'opencode') {
      const executorName = positionals[0] === 'opencode' ? positionals.slice(1).join(' ') : positionals[0];
      process.stderr.write(`Ejecutor no admitido para login: ${executorName}. Usa: agentrelay login [antigravity | opencode]\n`);
      return 1;
    }
    const cwd = path.resolve(values.cwd || process.cwd());
    const { config } = loadConfig({ cwd, configPath: values.config });
    const executor = config.executor.type === 'opencode'
      ? config.executor : { ...config.executor, ...EXECUTOR_DEFAULTS.opencode, type: 'opencode' };
    const dir = executorsDir();
    if (!await isInstalled('opencode', { dir })) {
      process.stderr.write('OpenCode no está instalado. Instálalo con: agentrelay executors add opencode\n');
      return 1;
    }
    process.stdout.write('Se abre el asistente de OpenCode. Elige OpenCode Zen (o el proveedor que uses) y pega tu clave de API.\n');
    const [command, ...prefix] = opencodeCommandParts(executor.command, { executorsDir: dir });
    try {
      await new Promise((resolve, reject) => {
        const options = { stdio: 'inherit' };
        // En Windows "opencode" del PATH es un shim de npm (.cmd): sin shell, spawn da ENOENT.
        if (process.platform === 'win32' && !/\.exe$/i.test(command)) options.shell = true;
        const child = spawn(command, [...prefix, 'auth', 'login'], options);
        child.once('error', reject);
        child.once('close', resolve);
      });
    } catch (error) {
      process.stderr.write(`No se pudo iniciar el asistente de OpenCode: ${error.message}\n`);
      return 1;
    }
    const adapter = getExecutor('opencode');
    const auth = adapter.authStatus ? await adapter.authStatus(executor) : { ok: false, message: '' };
    if (auth.ok) {
      process.stdout.write(`✔ Sesión de OpenCode: ${auth.message}\n`);
      return 0;
    }
    process.stderr.write(`No se pudo conectar la sesión de OpenCode: ${auth.message || 'OpenCode no confirmó la cuenta guardada.'}\n`);
    return 1;
  }
  const cwd = path.resolve(values.cwd || process.cwd());
  const { config } = loadConfig({ cwd, configPath: values.config });
  const executor = config.executor;
  const adapter = getExecutor(executor.type);
  if (!adapter.login) {
    process.stdout.write(`El ejecutor ${executor.type} no necesita iniciar sesión con AgentRelay (se gestiona en su propia configuración).\n`);
    return 0;
  }
  const current = adapter.authStatus ? await adapter.authStatus(executor) : { ok: false, message: '' };
  // Con una cuenta de ChatGPT marcada como caducada, una sesión que aún responde no basta: hay que entrar de nuevo.
  const cuenta = executor.type === 'codex' ? cuentaActiva('luna') : null;
  const id = cuenta === null ? null : quotaIdCuenta('luna', cuenta);
  const marcada = id !== null && getQuotaState(id).state === 'credential';
  if (current.ok && !marcada) {
    process.stdout.write(`Sesión activa: ${current.message}. Para cambiar de cuenta ejecuta "codex logout" y vuelve a ejecutar este comando.\n`);
    return 0;
  }
  const code = await signIn(adapter, executor, { device: values.device, browser: values.browser, showAccountHint: !values.quiet });
  if (code === 0 && marcada) clearCredentialInvalid(id);
  return code;
}

/** Abre Antigravity CLI para iniciar sesión con Google y confirma que quedó guardada. */
async function loginAntigravity() {
  const adapter = getExecutor('antigravity');
  const executor = { ...EXECUTOR_DEFAULTS.antigravity, type: 'antigravity' };
  if (!await isInstalled('antigravity')) {
    process.stderr.write(`Antigravity CLI no está instalado. ${adapter.installHint}\nDespués, vuelve a ejecutar: agentrelay login antigravity\n`);
    return 1;
  }
  const current = await adapter.authStatus(executor);
  if (current.ok) {
    process.stdout.write(`✔ ${current.message}. Para ver la cuota: agentrelay cuota\n`);
    return 0;
  }
  process.stdout.write('Se abre Antigravity CLI: elige «1. Google OAuth», entra con tu cuenta en el navegador, responde «Yes» a la carpeta (es una carpeta vacía de AgentRelay) y sal con /quit o Ctrl+C.\n');
  await adapter.login(executor);
  const auth = await adapter.authStatus(executor);
  if (auth.ok) {
    process.stdout.write(`✔ ${auth.message}. Actívalo en el enrutado con: agentrelay set routing auto\n`);
    return 0;
  }
  process.stderr.write(`No se pudo conectar Antigravity: ${auth.message}\n`);
  return 1;
}

const ANTIGRAVITY_ACTIONS = {
  created: 'creado', added: 'añadido', updated: 'actualizado', unchanged: 'sin cambios',
  removed: 'eliminado', absent: 'no estaba', skipped: 'omitido',
};

async function cmdSetupAntigravity(values) {
  const dir = path.resolve(values['antigravity-dir'] || antigravityConfigDir());
  const removing = Boolean(values.uninstall);
  const gemini = path.join(dir, 'GEMINI.md');
  const skill = path.join(dir, 'skills', 'agentrelay', 'SKILL.md');
  const hooks = path.join(dir, 'hooks.json');
  if (!values.quiet) {
    if (removing) {
      process.stdout.write(`Se quitará de Antigravity lo que instaló AgentRelay en ${dir}: el bloque de ${gemini}, la skill agentrelay y su hook en ${hooks}. Solo se elimina lo que lleva la marca de AgentRelay; el resto se conserva.\n`);
    } else {
      process.stdout.write(`Se preparará Antigravity como orquestador en ${dir} con tres archivos: ${gemini} (bloque de instrucciones), ${skill} (skill agentrelay) y ${hooks} (hook de SessionStart).\n`);
    }
  }
  const ok = await confirm(removing ? '¿Quitar la preparación de Antigravity?' : '¿Preparar Antigravity como orquestador?', { yes: values.yes });
  if (ok === null) {
    process.stderr.write('Ejecuta de nuevo con --yes para aplicar el cambio.\n');
    return 1;
  }
  if (ok === false) {
    process.stdout.write('Cancelado.\n');
    return 0;
  }

  const summary = removing ? removeAntigravity(dir) : installAntigravity(dir);
  const describe = (action, omitted) => (action === 'skipped' ? `${ANTIGRAVITY_ACTIONS.skipped} (${omitted})` : ANTIGRAVITY_ACTIONS[action] || action);
  process.stdout.write(`${gemini}: ${describe(summary.gemini, 'no se ha modificado')}\n`);
  process.stdout.write(`${skill}: ${describe(summary.skill, 'ya existe un archivo ajeno y se conserva')}\n`);
  process.stdout.write(`${hooks}: ${describe(summary.hooks, 'hooks.json no es JSON válido y no se ha modificado')}\n`);
  if (!removing && !values.quiet) process.stdout.write('Las instrucciones y la skill se cargan en sesiones nuevas de Antigravity.\n');
  return 0;
}

async function cmdSetup(values) {
  if (values.antigravity) return cmdSetupAntigravity(values);
  const file = globalInstructionsPath(values['claude-dir']);
  const removing = Boolean(values.uninstall);
  if (!values.quiet) for (const line of setupExplanation(file, removing)) process.stdout.write(`${line}\n`);

  const ok = await confirm(removing ? '¿Eliminar el bloque de AgentRelay?' : '¿Añadir el bloque de AgentRelay?', { yes: values.yes });
  if (ok === null) {
    process.stderr.write('Ejecuta de nuevo con --yes para aplicar el cambio.\n');
    return 1;
  }
  if (ok === false) {
    process.stdout.write('Cancelado.\n');
    return 0;
  }

  if (removing) {
    const { action } = removeBlockFromFile(file);
    const commands = removeCommands(values['claude-dir']);
    const legacy = removeLegacyCommands(values['claude-dir']);
    process.stdout.write(`Comandos de Claude Code eliminados: ${commands.removed.length + legacy.removed.length ? [...commands.removed, ...legacy.removed].join(', ') : 'ninguno'}\n`);
    if (commands.kept.length) process.stdout.write(`Conservados (archivo tuyo): ${commands.kept.join(', ')}\n`);
    process.stdout.write(`${action === 'removed' ? 'eliminado' : 'no había bloque'} ${file}\n`);
    const hook = removeHook(values['claude-dir'] || path.join(os.homedir(), '.claude'));
    process.stdout.write(`Hook de Claude Code ${hook.removed ? 'eliminado' : 'no instalado'} (${path.join(values['claude-dir'] || path.join(os.homedir(), '.claude'), 'settings.json')})\n`);
  } else {
    let action;
    try { ({ action } = applyBlockToFile(file, GLOBAL_BLOCK)); }
    catch (error) {
      process.stderr.write(`No se pudo escribir ${file}: ${error.message}\nSin ese archivo Claude Code no recibirá las instrucciones de delegación. Revisa los permisos o indica otra carpeta con --claude-dir.\n`);
      return 1;
    }
    const label = action === 'created' ? 'creado' : action === 'added' ? 'añadido' : action === 'updated' ? 'actualizado' : 'sin cambios';
    process.stdout.write(`${label} ${file}\n`);
    if (!values.quiet) process.stdout.write('Las instrucciones solo se cargan en sesiones nuevas: cierra y abre de nuevo Claude Code para que las use.\n');
  }
  if (!removing) {
    if (!values['no-hook']) {
      const hookFile = path.join(values['claude-dir'] || path.join(os.homedir(), '.claude'), 'settings.json');
      const hook = installHook(values['claude-dir'] || path.join(os.homedir(), '.claude'));
      if (hook.action === 'skipped') process.stderr.write(`Hook de Claude Code omitido: ${hook.reason}\n`);
      else process.stdout.write(`Hook de Claude Code: recordará delegar al editar código (en ${hookFile}).\n`);
    }
    if (!values['no-commands']) {
      if (!values.quiet) process.stdout.write(`Comandos de Claude Code: ${listCommands().map(({ name }) => `/ar:${name.replace(/\.md$/, '')}`).join(', ')}, en ${commandsTargetDir(values['claude-dir'])}\n`);
      const result = installCommands(values['claude-dir']);
      if (result.retired.length && !values.quiet) process.stdout.write(`Comandos retirados (ahora se llaman como en el terminal, p. ej. /ar:use): ${result.retired.join(', ')}\n`);
      const legacy = removeLegacyCommands(values['claude-dir']);
      if (legacy.removed.length && !values.quiet) process.stdout.write(`Comandos antiguos retirados (ahora son /ar:...): ${legacy.removed.join(', ')}\n`);
      const counts = [];
      if (result.created.length) counts.push(`comandos creados: ${result.created.length}`);
      if (result.updated.length) counts.push(`actualizados: ${result.updated.length}`);
      if (result.unchanged.length) counts.push('sin cambios');
      if (!values.quiet) process.stdout.write(`${counts.join(' · ') || 'sin cambios'}\n`);
      if (result.skipped.length && !values.quiet) process.stdout.write(`omitidos (ya existía un archivo tuyo con ese nombre): ${result.skipped.join(', ')}\n`);
    }
    const dir = executorsDir();
    const requested = [...new Set((values.executors || '').split(',').map((item) => item.trim()).filter(Boolean))];
    for (const name of requested) {
      const entry = getCatalogEntry(name, dir);
      if (!entry) {
        process.stderr.write(`Ejecutor desconocido: ${name}. Disponibles: ${CATALOG.map((item) => item.name).join(', ')}.${name === 'cline' ? ' Cline se retiró; usa: agentrelay use opencode deepseek/deepseek-flash' : ''}\n`);
        return 1;
      }
      if (entry.bundled) {
        process.stdout.write('Codex ya viene incluido con AgentRelay.\n');
      } else if (await isInstalled(name, { dir })) {
        process.stdout.write(`${entry.title} ya está instalado en ${dir}.\n`);
      } else if (await installOptionalExecutor(name, dir) !== 0) {
        return 1;
      }
    }
    let noTtyNotice = false;
    for (const entry of CATALOG.filter((item) => !item.bundled && !requested.includes(item.name))) {
      if (await isInstalled(entry.name, { dir })) continue;
      // Los que tienen instalador propio (Antigravity) no se ofrecen: se explica cómo instalarlos y setup sigue.
      if (!entry.npmPackage) {
        const hint = getExecutor(entry.name).installHint;
        if (!values.quiet) process.stdout.write(`${entry.title} no está instalado (opcional). ${hint} Después: ${entry.connect}\n`);
        continue;
      }
      const answer = await confirm(`¿Instalar también ${entry.title}? ${entry.description}`, { yes: false });
      if (answer === null) {
        if (!noTtyNotice) {
          if (!values.quiet) process.stdout.write('Ejecutores opcionales: agentrelay use (o agentrelay executors add <nombre>)\n');
          noTtyNotice = true;
        }
      } else if (answer && await installOptionalExecutor(entry.name, dir) !== 0) {
        return 1;
      }
    }
    let config;
    try {
      config = loadConfig({ cwd: path.resolve(values.cwd || process.cwd()), configPath: values.config }).config;
    } catch {
      // Setup sigue siendo útil aunque no se pueda cargar la configuración.
      return 0;
    }
    const executor = config.executor;
    const adapter = getExecutor(executor.type);
    if (adapter.login && adapter.authStatus) {
      const current = await adapter.authStatus(executor);
      if (current.ok) {
        process.stdout.write(`✔ Sesión activa: ${current.message}\n`);
      } else {
        if (adapter.accountHint && !values.quiet) process.stdout.write(`${adapter.accountHint}\n`);
        let answer;
        if (values.login) answer = true;
        else if (values.yes) answer = null;
        else answer = await confirm('¿Conectar ahora tu cuenta de ChatGPT?', { yes: false });
        if (answer === true) {
          const result = await signIn(adapter, executor, { showAccountHint: !values.quiet });
          if (values.login && result !== 0) return 1;
        } else {
          if (!values.quiet) process.stdout.write('Puedes hacerlo más tarde con: agentrelay login\n');
        }
      }
    }
  }
  return 0;
}

async function cmdUpdate(values) {
  const root = path.resolve(process.env.AGENTRELAY_INSTALL_DIR || path.join(path.dirname(fileURLToPath(import.meta.url)), '..'));
  if (!existsSync(path.join(root, '.git'))) {
    process.stderr.write('Esta instalación no puede actualizarse sola. La instalación global con npm i -g todavía no es compatible.\n');
    return 1;
  }
  const git = async (args) => runProcess('git', args, { cwd: root, windowsShell: false, timeoutMs: 120_000 });
  const dirty = await git(['status', '--porcelain']);
  if (dirty.code !== 0) { process.stderr.write(`No se pudo comprobar el estado de la instalación: ${dirty.stderr.trim()}\n`); return 1; }
  if (dirty.stdout.trim()) {
    process.stderr.write(`La instalación tiene cambios locales; no se modificó nada:\n${dirty.stdout.trim()}\n`);
    return 1;
  }
  const fetched = await git(['fetch']);
  if (fetched.code !== 0) { process.stderr.write(`git fetch falló: ${fetched.stderr.trim()}\n`); return 1; }
  const old = (await git(['rev-parse', 'HEAD'])).stdout.trim();
  let upstreamResult = await git(['rev-parse', '--abbrev-ref', '--symbolic-full-name', '@{u}']);
  const upstream = upstreamResult.code === 0 ? upstreamResult.stdout.trim() : 'origin/main';
  const upstreamHead = await git(['rev-parse', '--verify', upstream]);
  if (upstreamHead.code !== 0) { process.stderr.write(`No se encuentra la rama remota ${upstream}. Comprueba el remoto con: git -C "${root}" remote -v\n`); return 1; }
  const counts = await git(['rev-list', '--left-right', '--count', `HEAD...${upstream}`]);
  const [ahead, behind] = counts.stdout.trim().split(/\s+/).map(Number);
  if (ahead > 0) {
    process.stderr.write(`La rama local tiene ${ahead} commit(s) que no están en ${upstream}; no se modificó nada. Inspecciona con:\ngit -C "${root}" log --oneline ${upstream}..HEAD\ngit -C "${root}" status\n`);
    return 1;
  }
  if (behind === 0) { process.stdout.write(`Ya tienes la última versión (${old.slice(0, 7)})\n`); return 0; }
  const incoming = await git(['log', '--format=%h %s', '--max-count=20', `HEAD..${upstream}`]);
  process.stdout.write(`Cambios disponibles:\n${incoming.stdout.trim()}\n`);
  const total = Number((await git(['rev-list', '--count', `HEAD..${upstream}`])).stdout.trim());
  if (total > 20) process.stdout.write(`… y ${total - 20} más\n`);
  if (values.check) return 0;
  if (!values.yes) {
    if (!process.stdin.isTTY) { process.stdout.write('Para aplicar la actualización, ejecuta: agentrelay update --yes\n'); return 0; }
    const answer = await confirm('¿Actualizar AgentRelay ahora?', { yes: false });
    if (answer !== true) { process.stdout.write(answer === null ? 'Para aplicar la actualización, ejecuta: agentrelay update --yes\n' : 'Cancelado.\n'); return answer === null ? 0 : 1; }
  }
  const pulled = upstreamResult.code === 0
    ? await git(['pull', '--ff-only'])
    : await git(['pull', '--ff-only', 'origin', 'main']);
  if (pulled.code !== 0) { process.stderr.write(`No se pudo avanzar sin conflictos. Inspecciona con:\ngit -C "${root}" status\ngit -C "${root}" log --oneline --graph --decorate -20\n${pulled.stderr.trim()}\n`); return 1; }
  process.stdout.write('Instalando dependencias (npm ci)…\n');
  const npm = await runProcess('npm', ['ci'], { cwd: root, timeoutMs: 10 * 60 * 1000 });
  if (npm.code !== 0 || npm.error || npm.timedOut) {
    const output = [npm.stdout, npm.stderr].filter(Boolean).join('\n').trim();
    process.stderr.write(`npm ci falló${output ? `:\n${output.split(/\r?\n/).slice(-30).join('\n')}` : ''}\n`);
    return 1;
  }
  const setup = await cmdSetup({ yes: true, cwd: root });
  if (setup !== 0) return setup;
  await cmdDoctor({ cwd: root });
  const updated = (await git(['rev-parse', 'HEAD'])).stdout.trim();
  process.stdout.write(`Actualización: ${old.slice(0, 7)} → ${updated.slice(0, 7)}. Reinicia agentrelay watch y el chat del orquestador si estaban abiertos.\n`);
  return 0;
}

/** Crea agentrelay.config.json si se pidió con --with-config y no existe. */
function writeConfigIfRequested(root, values) {
  if (!values['with-config']) return;
  const configFile = path.join(root, CONFIG_FILE);
  if (existsSync(configFile)) {
    process.stdout.write(`${configFile} ya existe; se mantiene.\n`);
  } else {
    writeFileSync(configFile, configTemplate({ scope: 'project' }));
    process.stdout.write(`Creado ${configFile}\n`);
  }
}

/** Tipo del ejecutor configurado, o null si la configuración no se puede leer. */
function configuredExecutorType(dir, values) {
  try {
    return loadConfig({ cwd: dir, configPath: values.config }).config.executor.type;
  } catch {
    return null;
  }
}

function initInstructionFiles(dir, executorType = null) {
  const claudeFile = path.join(dir, 'CLAUDE.md');
  const agentsFile = path.join(dir, 'AGENTS.md');
  // El ejecutor no lee CLAUDE.md: su AGENTS.md remite a él (y se mantiene así en los siguientes init).
  const executorAgents = { file: agentsFile, block: EXECUTOR_BLOCK, executor: true };
  if (!existsSync(agentsFile)) {
    if (existsSync(claudeFile) && executorType && projectRulesForExecutor(dir, executorType)) {
      return [{ file: claudeFile, block: PROJECT_BLOCK }, executorAgents];
    }
    if (!existsSync(claudeFile)) {
      return [
        { file: agentsFile, block: PROJECT_BLOCK },
        { file: claudeFile, content: '@AGENTS.md' },
      ];
    }
    return [{ file: claudeFile, block: PROJECT_BLOCK }];
  }

  if (hasExecutorBlock(readFileSync(agentsFile, 'utf8'))) return [{ file: claudeFile, block: PROJECT_BLOCK }, executorAgents];
  const claude = existsSync(claudeFile) ? readFileSync(claudeFile, 'utf8') : '';
  if (/^[ \t]*@AGENTS\.md[ \t]*\r?$/m.test(claude)) return [{ file: agentsFile, block: PROJECT_BLOCK }];
  return [{ file: claudeFile, block: PROJECT_BLOCK }, { file: agentsFile, block: PROJECT_BLOCK }];
}

/** Avisa si el ejecutor configurado no leerá las normas del proyecto y AgentRelay tiene que inyectarlas. */
function printExecutorInstructionsNotice(root, values) {
  try {
    const { config } = loadConfig({ cwd: root, configPath: values.config });
    const notice = executorInstructionsNotice(root, config.executor.type);
    if (notice) process.stdout.write(`Aviso: ${notice}\n`);
  } catch {
    // Sin configuración legible no se puede saber el ejecutor; el aviso es solo informativo.
  }
}

function ensureProjectConfigIgnored(root) {
  const file = path.join(root, '.gitignore');
  const requiredEntries = [CONFIG_FILE, '.agentrelay/'];
  if (!existsSync(file)) {
    writeFileSync(file, `${requiredEntries.join('\n')}\n`, 'utf8');
    return true;
  }
  const text = readFileSync(file, 'utf8');
  const lines = text.split(/\r?\n/);
  const missingEntries = requiredEntries.filter((entry) => !lines.includes(entry));
  if (!missingEntries.length) return false;
  const newline = text.includes('\r\n') ? '\r\n' : '\n';
  writeFileSync(file, `${text}${text && !text.endsWith('\n') ? newline : ''}${missingEntries.join(newline)}${newline}`, 'utf8');
  return true;
}

function projectInstructionStatus(dir) {
  const claudeFile = path.join(dir, 'CLAUDE.md');
  const agentsFile = path.join(dir, 'AGENTS.md');
  const claude = existsSync(claudeFile) ? readFileSync(claudeFile, 'utf8') : '';
  const files = /^[ \t]*@AGENTS\.md[ \t]*\r?$/m.test(claude)
    ? [agentsFile]
    : [claudeFile, ...(existsSync(agentsFile) ? [agentsFile] : [])];
  const statuses = files.map((file) => projectBlockStatus(file));
  const existingStatuses = statuses.filter((status) => status !== 'nofile');
  if (existingStatuses.length && existingStatuses.every((status) => status === 'current')) return 'current';
  if (statuses.includes('outdated')) return 'outdated';
  return 'missing';
}

function isAgentRelayFolder(root) {
  const resolvedRoot = path.resolve(root);
  const packageRoot = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
  return process.platform === 'win32'
    ? resolvedRoot.toLowerCase() === packageRoot.toLowerCase()
    : resolvedRoot === packageRoot;
}

async function confirmNotAgentRelayFolder(values) {
  const dir = path.resolve(values.cwd || process.cwd());
  if (!isAgentRelayFolder(dir) || values.yes) return true;
  process.stdout.write('Estás en la carpeta de AgentRelay. Si es tu copia instalada, no ejecutes init aquí: impedirá agentrelay update.\n');
  const answer = await confirm('¿Continuar?', { yes: values.yes });
  if (answer === true) return true;
  process.stdout.write('Cancelado.\n');
  return false;
}

async function cmdInit(values) {
  if (!values.folderChecked && !await confirmNotAgentRelayFolder(values)) return 1;
  const dir = path.resolve(values.cwd || process.cwd());
  const root = await repoRoot(dir);

  // Sin repositorio: preparar la carpeta (git init, .gitignore y primer commit).
  if (!root) {
    const result = await prepareRepository(dir, {
      yes: values.yes,
      out: (line) => { if (!values.quiet) process.stdout.write(`${line}\n`); },
      err: (line) => process.stderr.write(`${line}\n`),
    });
    if (result.status === 'needs-confirmation') return 1;
    if (result.status === 'cancelled') {
      process.stdout.write('Cancelado.\n');
      return 0;
    }

    ensureProjectConfigIgnored(dir);

    const instructionFiles = initInstructionFiles(dir, configuredExecutorType(dir, values));
    for (const instruction of instructionFiles) {
      if (!values.quiet) process.stdout.write(`${initExplanation(instruction.file, { importOnly: instruction.content !== undefined, executor: instruction.executor === true })}\n`);
      let action;
      if (instruction.content !== undefined) {
        writeFileSync(instruction.file, `${instruction.content}\n`);
        action = 'created';
      } else {
        ({ action } = applyBlockToFile(instruction.file, instruction.block));
      }
      const label = action === 'created' ? 'creado' : action === 'added' ? 'añadido' : action === 'updated' ? 'actualizado' : 'sin cambios';
      process.stdout.write(`${label} ${instruction.file}\n`);
    }
    printExecutorInstructionsNotice(dir, values);

    const res = await commitAll(dir, 'Estado inicial (AgentRelay)');
    if (res.ok) {
      process.stdout.write('Repositorio preparado con un primer commit.\n');
      writeConfigIfRequested(dir, values);
      return 0;
    }
    process.stderr.write(`El repositorio se ha creado pero no se pudo crear el primer commit: ${res.error}. Configura tu identidad (git config user.name / user.email) y confirma los archivos con git add -A && git commit.\n`);
    return 1;
  }

  const instructionFiles = initInstructionFiles(root, configuredExecutorType(root, values));

  // Estado del repositorio antes de tocar nada.
  const wasClean = await isClean(root);
  const ignoredFiles = new Set(await Promise.all(instructionFiles.map(async ({ file }) => (
    await isIgnored(root, path.relative(root, file)) ? file : null
  ))));

  const changedFiles = [];
  for (const instruction of instructionFiles) {
    if (!values.quiet) process.stdout.write(`${initExplanation(instruction.file, { importOnly: instruction.content !== undefined, executor: instruction.executor === true })}\n`);
    let action;
    if (instruction.content !== undefined) {
      writeFileSync(instruction.file, `${instruction.content}\n`);
      action = 'created';
    } else {
      ({ action } = applyBlockToFile(instruction.file, instruction.block));
    }
    const label = action === 'created' ? 'creado' : action === 'added' ? 'añadido' : action === 'updated' ? 'actualizado' : 'sin cambios';
    process.stdout.write(`${label} ${instruction.file}\n`);
    if (action !== 'unchanged') changedFiles.push(instruction.file);
  }
  printExecutorInstructionsNotice(root, values);
  const gitignoreChanged = ensureProjectConfigIgnored(root);
  if (gitignoreChanged) process.stdout.write(`Añadido ${CONFIG_FILE} a .gitignore\n`);
  const hasImportFile = instructionFiles.some(({ content }) => content !== undefined);
  const commitFiles = hasImportFile && [...ignoredFiles].some((file) => file !== null)
    ? []
    : changedFiles.filter((instructionFile) => !ignoredFiles.has(instructionFile));

  const filesToCommit = [...commitFiles, ...(gitignoreChanged ? [path.join(root, '.gitignore')] : [])];
  if (filesToCommit.length && wasClean) {
    const ok = await confirm(`¿Crear un commit con los archivos de instrucciones${gitignoreChanged ? ' y .gitignore' : ''}?`, { yes: values.yes });
    if (ok === true) {
      const res = await commitPaths(root, filesToCommit.map((file) => path.relative(root, file)), 'Añade las instrucciones de AgentRelay');
      if (!res.ok) {
        process.stderr.write(`No se pudo crear el commit de las instrucciones: ${res.error}\n`);
      } else {
        process.stdout.write('Commit de instrucciones creado.\n');
      }
    } else if (ok === null) {
      process.stderr.write('Los archivos de instrucciones han cambiado: confírmalos con git antes de delegar (AgentRelay necesita el repositorio limpio), o ejecuta de nuevo con --yes.\n');
    }
  } else if (changedFiles.length && !wasClean) {
    process.stderr.write('El repositorio tenía cambios pendientes: confirma los archivos de instrucciones con git antes de delegar (AgentRelay necesita el repositorio limpio).\n');
  }

  writeConfigIfRequested(root, values);

  return 0;
}

async function cmdStart(values) {
  if (!await confirmNotAgentRelayFolder(values)) return 1;
  const dir = path.resolve(values.cwd || process.cwd());
  process.stdout.write('1/4 Preparar el proyecto\n');
  const initStatus = await cmdInit({ ...values, folderChecked: true });
  const root = await repoRoot(dir);
  if (initStatus !== 0 || !root) return 1;

  const gitignorePath = path.join(root, '.gitignore');
  const gitignore = existsSync(gitignorePath) ? readFileSync(gitignorePath, 'utf8') : '';
  if (!gitignore.split(/\r?\n/).includes('.agentrelay/')) {
    const newline = gitignore.includes('\r\n') ? '\r\n' : '\n';
    writeFileSync(gitignorePath, `${gitignore}${gitignore && !gitignore.endsWith('\n') ? newline : ''}.agentrelay/${newline}`, 'utf8');
  }

  process.stdout.write('2/4 Dejar el árbol limpio\n');
  let changes = await pendingChanges(root);
  if (changes.length) {
    process.stdout.write(`Hay ${changes.length} cambio(s) sin confirmar:\n`);
    for (const change of changes) process.stdout.write(`  ${change.slice(3)}\n`);
    const sensitive = scanFolder(root).sensitive;
    const sensitiveChanges = changes.map((change) => change.slice(3).replace(/\\/g, '/'))
      .filter((file) => sensitive.includes(file));
    if (sensitiveChanges.length) {
      if (!values.yes) {
        await confirm('¿Confirmar esos cambios en un commit «Estado inicial»?', { yes: values.yes });
      }
      process.stderr.write(`No se creará el commit inicial porque hay archivos sensibles: ${sensitiveChanges.join(', ')}. Revísalos y retíralos o confírmalos manualmente.\n`);
    } else {
      if (sensitiveChanges.length) process.stdout.write(`Aviso: parecen sensibles: ${sensitiveChanges.join(', ')}\n`);
      const answer = await confirm('¿Confirmar esos cambios en un commit «Estado inicial»?', { yes: values.yes });
      if (answer === true) {
        const committed = await commitAll(root, 'Estado inicial');
        if (!committed.ok) process.stderr.write(`No se pudo crear el commit: ${committed.error}\n`);
      } else {
        process.stderr.write('AgentRelay necesita un árbol limpio para delegar. Confirma los cambios con: git add … && git commit …\n');
      }
    }
    changes = await pendingChanges(root);
    if (changes.length) {
      process.stderr.write('AgentRelay necesita un árbol limpio para delegar. Confirma los cambios manualmente con: git add … && git commit …\n');
    }
  }
  const treeClean = changes.length === 0;

  process.stdout.write('3/4 Comprobar el entorno\n');
  const doctorStatus = await cmdDoctor(values);

  process.stdout.write('4/4 Estado del proyecto\n');
  const state = await collectProjectState(root);
  await writeProjectState(root);
  const rendered = renderProjectState(state);
  const section = rendered.match(/## Qué hacer ahora\n[\s\S]*?(?=\n## |$)/);
  if (section) process.stdout.write(`${section[0]}\n`);
  process.stdout.write('\nMensaje para tu orquestador (pégalo en su chat):\n');
  process.stdout.write('Lee AGENTS.md y .agentrelay/ESTADO.md, ejecuta git status --short y agentrelay list, y continúa con lo pendiente. Eres el orquestador: no escribas código tú, delégalo con agentrelay run (en Windows usa agentrelay.cmd), en tareas pequeñas, y revisa cada resultado. Si tienes dudas, pregúntame antes de empezar.\n');
  process.stdout.write('\nSigue lo que hace el ejecutor con: agentrelay watch (en otra terminal, en esta carpeta).\n');
  return doctorStatus === 0 && treeClean ? 0 : 1;
}

export async function main(argv, runtime = {}) {
  let parsed;
  try {
    parsed = parseArgs({ args: argv, options: OPTIONS, allowPositionals: true });
  } catch (error) {
    process.stderr.write(`${error.message}\n\n${HELP}`);
    return 1;
  }
  const { values, positionals } = parsed;
  const [command, ...rest] = positionals;
  if (command === 'hook') return cmdHook(values);
  try { createOutput({ quiet: values.quiet, verbose: values.verbose }); }
  catch (error) { process.stderr.write(`${error.message}\n`); return 1; }

  if (values.version) {
    process.stdout.write(`${VERSION}\n`);
    return 0;
  }
  if (values.help) {
    if (!command) {
      process.stdout.write(HELP);
      return 0;
    }
    if (command === 'help' && !rest[0]) {
      process.stdout.write(`${HELP}\nAyuda detallada de cada comando: agentrelay help <comando>\n`);
      return 0;
    }
    const helpTarget = command === 'help' ? rest[0] : command;
    const detail = helpTarget ? renderCommandHelp(helpTarget) : null;
    if (detail) {
      process.stdout.write(detail);
      return 0;
    }
    const names = commandNames().join(', ');
    process.stderr.write(`Comando desconocido: ${helpTarget || command}. Comandos: ${names}\n`);
    return 1;
  }
  if (!command) {
    process.stdout.write(HELP);
    return 0;
  }
  if (command === 'help') {
    if (!rest[0]) {
      process.stdout.write(`${HELP}\nAyuda detallada de cada comando: agentrelay help <comando>\n`);
      return 0;
    }
    const detail = renderCommandHelp(rest[0]);
    if (detail) {
      process.stdout.write(detail);
      return 0;
    }
    const names = commandNames().join(', ');
    process.stderr.write(`Comando desconocido: ${rest[0]}. Comandos: ${names}\n`);
    return 1;
  }

  let migrationResult;
  if (runtime.autoMigrate && command !== 'completion' && command !== 'completions'
    && process.env.AGENTRELAY_NO_MIGRATE !== '1') {
    const requestedCwd = path.resolve(values.cwd || process.cwd());
    let root;
    try { root = await repoRoot(requestedCwd); } catch {}
    const cwd = root || requestedCwd;
    try {
      migrationResult = migrateConfig({
        home: agentrelayHome(),
        cwd,
        dryRun: command === 'config' && rest[0] === 'migrate' && values['dry-run'],
      });
      for (const { from, error } of migrationResult.errors) process.stderr.write(`[aviso] No se pudo migrar ${from}: ${error}\n`);
      if (migrationResult.changed) process.stderr.write(`Configuración unificada: ${migrationResult.actions.length} archivo(s) antiguo(s) migrado(s) (copia .bak)\n`);
    } catch (error) {
      process.stderr.write(`[aviso] No se pudo migrar la configuración: ${error.message}\n`);
      if (command === 'config' && rest[0] === 'migrate') migrationResult = { actions: [], changed: false, errors: [], failure: error.message };
    }
  }

  try {
    switch (command) {
      case 'run': return await cmdRun(rest, values);
      case 'show': return await cmdShow(rest, values);
      case 'review': return await cmdReview(rest, values);
      case 'check': return await cmdCheck(rest, values);
      case 'list': return await cmdList(values);
      case 'status': return await cmdStatus(values);
      case 'recover': return await cmdRecover(rest, values);
      case 'watch': return await cmdWatch(rest, values);
      case 'nota': return await cmdNota(rest, values);
      case 'turno': return await cmdTurno(rest, values);
      case 'consulta': return await cmdConsulta(rest, values);
      case 'doctor': return await cmdDoctor(values);
      case 'update': return await cmdUpdate(values);
      case 'config': return await cmdConfig(rest, values, migrationResult);
      case 'orden': return await cmdOrden(rest, values);
      case 'cuota': return await cmdCuota(rest, values);
      case 'cuenta': return await cmdCuenta(rest, values);
      case 'use': return await cmdUse(rest, values, { resolveRoot, install: (name) => installOptionalExecutor(name) }, runtime);
      case 'set': return await cmdSet(rest, values);
      case 'unset': return await cmdUnset(rest, values);
      case 'executors': return await cmdExecutors(rest, values);
      case 'login': return await cmdLogin(rest, values);
      case 'setup': return await cmdSetup(values);
      case 'init': return await cmdInit(values);
      case 'start': return await cmdStart(values);
      default:
        process.stderr.write(`Comando desconocido: ${command}\n\n${HELP}`);
        return 1;
    }
  } catch (error) {
    process.stderr.write(`Error: ${error.message}\n`);
    return 1;
  } finally {
    if (['run', 'review', 'recover', 'init'].includes(command) && process.env.AGENTRELAY_NO_STATE !== '1') {
      try {
        const root = await repoRoot(path.resolve(values.cwd || process.cwd()));
        if (root) await refreshProjectState(root);
      } catch {
        // La actualización automática del estado nunca altera el comando.
      }
    }
  }
}
