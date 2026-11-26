// `agentrelay cuenta`: cuentas gratuitas de ChatGPT (OpenAI 1/2/3), numeradas.
//
//   agentrelay cuenta                  lista numerada con el correo y lo que queda; en un terminal pregunta en cuál iniciar sesión
//   agentrelay cuenta openai [<n>]     igual que sin argumentos o inicia sesión en la cuenta n si hace falta
//   agentrelay cuenta nueva openai     añade otra cuenta de ChatGPT (máximo tres)
//   agentrelay cuenta quitar openai <n> borra esa cuenta y su sesión (la principal no se puede quitar)
//
// Las tareas usan siempre la primera cuenta disponible (1 → 2 → 3). Las sesiones de OpenCode y
// Antigravity no se tocan: viven en su propia configuración.

import readline from 'node:readline/promises';
import { EXECUTOR_DEFAULTS, loadConfig } from './config.js';
import {
  activarCuenta, borrarCuenta, correoLuna, crearCuenta, entornoCuenta, listarCuentas, nombreLibre, PRINCIPAL,
  quotaIdCuenta,
} from './cuentas.js';
import { formatReset } from './cuota.js';
import { clearCredentialInvalid, getQuotaState } from './quota-state.js';
import { readRateLimits } from './executors/codex.js';
import { getExecutor } from './executors/index.js';

function executorDe(config) {
  return config.executor.type === 'codex' ? config.executor : { ...EXECUTOR_DEFAULTS.codex, type: 'codex' };
}

/** Resumen de la ventana con menos cuota: "queda 40 % · se renueva mañana 09:00" o "agotada · …". */
function resumen(windows, now) {
  const peor = windows.filter((w) => w.usedPercent != null).sort((a, b) => b.usedPercent - a.usedPercent)[0];
  if (!peor) return '';
  const pct = Math.max(0, 100 - peor.usedPercent);
  const reset = peor.resetAt ? ` · se renueva ${formatReset(peor.resetAt, now)}` : '';
  return pct === 0 ? `agotada${reset}` : `queda ${pct} %${reset}`;
}

/** Lista numerada de las cuentas: [{ n, cuenta, correo, ok, estado }]. */
export async function listarTodas(config, { now = new Date(), leer = readRateLimits } = {}) {
  const filas = [];
  for (const cuenta of listarCuentas('luna')) {
    const res = await leer(executorDe(config), { env: entornoCuenta('luna', cuenta) });
    filas.push({
      n: filas.length + 1,
      cuenta,
      correo: res.email || correoLuna(cuenta),
      ok: res.ok,
      estado: res.ok ? resumen(res.windows, now) || 'con sesión' : 'sin sesión',
    });
  }
  return filas;
}

function pintar(filas, out) {
  out('Cuentas de ChatGPT (OpenAI)');
  out('');
  for (const fila of filas) {
    const correo = (fila.correo || (fila.cuenta === PRINCIPAL ? 'cuenta principal' : fila.cuenta)).padEnd(30);
    out(`  OpenAI ${fila.n}  ${correo}  ${fila.estado}`);
  }
  out('');
  out('Las tareas usan la primera cuenta disponible (1 → 2 → 3).');
  out('');
  out('Iniciar sesión:  agentrelay cuenta openai <número>');
  out('Añadir otra:     agentrelay cuenta nueva openai');
  out('Quitar:          agentrelay cuenta quitar openai <número>');
}

async function iniciarSesion(cuenta, config, values, out) {
  const executor = executorDe(config);
  out('Se abre el navegador: entra con la cuenta de ChatGPT que quieras usar.');
  await getExecutor('codex').login(executor, { device: Boolean(values.device), env: entornoCuenta('luna', cuenta) });
}

async function usar(fila, config, values, out) {
  const id = quotaIdCuenta('luna', fila.cuenta);
  // Una sesión caducada no aparece como «sin sesión»: hay que iniciar sesión igualmente para borrar la marca.
  const marcada = getQuotaState(id).state === 'credential';
  if (!fila.ok || marcada) {
    await iniciarSesion(fila.cuenta, config, values, out);
    const nueva = (await listarTodas(config)).find((f) => f.cuenta === fila.cuenta);
    if (!nueva?.ok) throw new Error('No se completó el inicio de sesión.');
    clearCredentialInvalid(id);
    fila = nueva;
  }
  activarCuenta('luna', fila.cuenta);
  out(`✔ OpenAI ${fila.n}: ${fila.correo || fila.cuenta} (${fila.estado}). Las tareas usan la primera cuenta disponible (1 → 2 → 3).`);
}

async function preguntar(texto) {
  if (!process.stdin.isTTY || !process.stdout.isTTY) return '';
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  try { return (await rl.question(texto)).trim().toLowerCase(); } finally { rl.close(); }
}

const NUMERO = /^\d+$/;
const USO = 'Uso: agentrelay cuenta [openai [<número>] | nueva openai | quitar openai <número>]';

function cambioDeComando(comando) {
  return `El comando ha cambiado. Usa: agentrelay cuenta ${comando}`;
}

function soloOpenai() {
  return 'De momento solo está openai (por ejemplo: agentrelay cuenta nueva openai).';
}

/** Traduce los argumentos al modo de cuenta; los errores se devuelven sin consultar nada. */
function planCuenta(positionals) {
  const [primero, segundo, tercero] = positionals;
  if (!primero) return { modo: 'lista' };
  if (primero === 'openai') {
    if (positionals.length === 1) return { modo: 'lista' };
    if (positionals.length === 2 && NUMERO.test(segundo)) return { modo: 'usar', numero: segundo };
    return { error: USO };
  }
  if (primero === 'nueva') {
    if (positionals.length === 1) return { error: cambioDeComando('nueva openai') };
    if (positionals.length > 2) return { error: USO };
    if (segundo === 'openai') return { modo: 'nueva' };
    if (segundo === 'luna') return { error: cambioDeComando('nueva openai') };
    return { error: soloOpenai() };
  }
  if (primero === 'quitar') {
    if (positionals.length > 3) return { error: USO };
    if (positionals.length === 1) return { error: USO };
    if (segundo === 'openai') {
      return positionals.length === 3 && NUMERO.test(tercero) ? { modo: 'quitar', numero: tercero } : { error: USO };
    }
    if (NUMERO.test(segundo)) {
      return { error: positionals.length === 2 ? cambioDeComando(`quitar openai ${segundo}`) : USO };
    }
    return { error: soloOpenai() };
  }
  if (NUMERO.test(primero)) return { error: cambioDeComando(`openai ${primero}`) };
  return { error: soloOpenai() };
}

export async function cmdCuenta(positionals, values, { out = (line) => process.stdout.write(`${line}\n`), err = (line) => process.stderr.write(`${line}\n`) } = {}) {
  const plan = planCuenta(positionals);
  if (plan.error) {
    err(plan.error);
    return 1;
  }

  const { config } = loadConfig({ cwd: values.cwd || process.cwd(), configPath: values.config });
  try {
    if (plan.modo === 'nueva') {
      const cuenta = nombreLibre('luna');
      crearCuenta('luna', cuenta);
      try {
        await iniciarSesion(cuenta, config, values, out);
      } finally {
        const fila = (await listarTodas(config)).find((f) => f.cuenta === cuenta);
        if (!fila?.ok) {
          borrarCuenta('luna', cuenta);
          err('No se completó el inicio de sesión; no se ha añadido ninguna cuenta.');
        } else {
          // Un nombre borrado puede reutilizarse: la marca de credencial del anterior no debe aplicarse.
          clearCredentialInvalid(quotaIdCuenta('luna', cuenta));
          activarCuenta('luna', cuenta);
          out(`✔ Añadida OpenAI ${fila.n}: ${fila.correo || cuenta} (${fila.estado}). Las tareas usan la primera cuenta disponible (1 → 2 → 3).`);
        }
      }
      return 0;
    }

    const filas = await listarTodas(config);
    const buscar = (texto) => {
      const fila = filas.find((f) => String(f.n) === String(texto));
      if (!fila) throw new Error(`No hay ninguna cuenta con el número ${texto}. Mira la lista con: agentrelay cuenta`);
      return fila;
    };

    if (plan.modo === 'quitar') {
      const fila = buscar(plan.numero);
      if (fila.cuenta === PRINCIPAL) throw new Error('La cuenta principal no se quita desde AgentRelay (es la sesión normal de Codex).');
      borrarCuenta('luna', fila.cuenta);
      clearCredentialInvalid(quotaIdCuenta('luna', fila.cuenta));
      out(`✔ Quitada OpenAI ${fila.n} (${fila.correo || fila.cuenta}) y su sesión guardada.`);
      return 0;
    }
    if (plan.modo === 'usar') {
      await usar(buscar(plan.numero), config, values, out);
      return 0;
    }

    pintar(filas, out);
    const respuesta = await preguntar('\n¿Con qué cuenta quieres iniciar sesión o comprobarla? (número, Enter para salir) ');
    if (respuesta) await usar(buscar(respuesta), config, values, out);
    return 0;
  } catch (error) {
    err(error.message);
    return 1;
  }
}
