// Interfaz común de las cuentas de cada proveedor.
//
// Cada adaptador expone las mismas operaciones para que el orquestador, `status` y `orden` traten igual
// las cuentas de ChatGPT de Codex y las credenciales de una integración de OpenCode. El estado de cuota
// sale solo del registro guardado (quota.json); las consultas en directo quedan en `leerLimites`.
//
// ctx = { home, executor, run, leer }: todos opcionales y sustituibles en los tests.

import { agentrelayHome } from './config.js';
import { cuentaActiva, entornoCuenta, listarCuentas, MAX_CUENTAS, quotaIdCuenta } from './cuentas.js';
import {
  activarCredencial, cuentaGuardada, integracionDe, listarCredenciales, prepararCuenta as prepararOpencode, quotaIdCredencial, rotarCuenta as rotarOpencode,
} from './cuentas-opencode.js';
import { marcarCuentaAgotada, readRateLimits } from './executors/codex.js';
import { fechaDeRenovacion, getQuotaState, lastQuotaEvent, loadQuota, markCredentialInvalid, markQuotaAvailable, markQuotaExhausted } from './quota-state.js';
import { runProcess } from './proc.js';

const openai = {
  proveedor: 'openai',
  max: MAX_CUENTAS.luna,

  async listar({ home = agentrelayHome() } = {}) {
    return listarCuentas('luna', home).map((id, index) => ({ id, n: index + 1, etiqueta: `OpenAI ${index + 1}` }));
  },

  entorno(id, { home = agentrelayHome() } = {}) {
    return entornoCuenta('luna', id, home);
  },

  quotaId(id) {
    return quotaIdCuenta('luna', id);
  },

  async leerLimites(id, { home = agentrelayHome(), executor, leer = readRateLimits } = {}) {
    return leer(executor ?? { command: 'codex' }, { env: entornoCuenta('luna', id, home) });
  },
};

const opencode = {
  proveedor: 'opencode',
  max: null,

  async listar({ executor, run = runProcess } = {}) {
    const integracion = integracionDe(executor?.model);
    if (!integracion) return [];
    const credenciales = await listarCredenciales(executor, integracion, { run });
    return credenciales.map((credencial, index) => ({ id: credencial.id, n: index + 1, etiqueta: credencial.label }));
  },

  entorno() {
    return {};
  },

  quotaId(id, { executor } = {}) {
    return quotaIdCredencial(integracionDe(executor?.model), id);
  },

  async activar(id, { home = agentrelayHome(), executor, run = runProcess } = {}) {
    const integracion = integracionDe(executor?.model);
    if (!integracion) throw new Error('El ejecutor no tiene una integración de OpenCode.');
    return activarCredencial(executor, integracion, id, { home, run });
  },
};

const ADAPTADORES = { openai, opencode };

export function adaptador(proveedor) {
  const encontrado = ADAPTADORES[proveedor];
  if (!encontrado) throw new Error(`Proveedor de cuentas desconocido: ${proveedor} (disponibles: ${Object.keys(ADAPTADORES).join(', ')})`);
  return encontrado;
}

/**
 * Primera cuenta de ChatGPT disponible (1 → 2 → 3). Una cuenta agotada no se toca hasta su fecha de
 * recuperación; vencida esa fecha, se confirma gratis con el servidor de Codex antes de darle una tarea y,
 * si sigue agotada, se guarda la nueva fecha y se pasa a la siguiente. Con una sola cuenta devuelve null:
 * entonces decide Codex como siempre (cuenta activa y, agotada, la API).
 */
async function prepararOpenai(executor, ctx = {}) {
  if (executor?.forceApi) return null;
  const { home = agentrelayHome(), now = new Date() } = ctx;
  const cuentas = await openai.listar({ home });
  if (cuentas.length < 2) return null;
  for (const cuenta of cuentas) {
    const quotaId = openai.quotaId(cuenta.id);
    if (getQuotaState(quotaId, { home, now }).state !== 'available') continue;
    const quota = loadQuota(home);
    const pendiente = Boolean(quota.exhausted[quotaId]) || lastQuotaEvent(quota, quotaId)?.event === 'agotada';
    if (pendiente) {
      let res = null;
      try { res = await openai.leerLimites(cuenta.id, { ...ctx, home, executor }); } catch { /* Sin respuesta: se prueba con la tarea. */ }
      if (res?.ok) {
        const resetAt = fechaDeRenovacion(res.windows, now);
        if (resetAt) {
          markQuotaExhausted(quotaId, { home, now, resetAt, reason: 'cuota gratuita de ChatGPT agotada' });
          continue;
        }
        markQuotaAvailable(quotaId, { home, now });
      }
    }
    return { proveedor: 'openai', id: cuenta.id, label: cuenta.etiqueta, quotaId, total: cuentas.length };
  }
  return null;
}

/** Tras agotarse la cuota de la cuenta en uso: la marca (con la fecha del servidor) y elige la siguiente disponible. */
async function rotarOpenai(executor, errorText, ctx = {}) {
  const actual = executor?.account;
  if (!actual || executor.forceApi) return null;
  const { home = agentrelayHome(), now = new Date() } = ctx;
  const cuentas = await openai.listar({ home });
  const desde = cuentas.find((cuenta) => cuenta.id === actual);
  if (cuentas.length < 2 || !desde) return null;
  try { await marcarCuentaAgotada(executor, actual, errorText, { home, now, leer: ctx.leer }); } catch {}
  const siguiente = await prepararOpenai(executor, ctx);
  if (!siguiente || siguiente.id === actual) return null;
  return { proveedor: 'openai', from: desde.etiqueta, to: siguiente.label, total: cuentas.length };
}

/**
 * Deja lista la cuenta que toca antes de un intento. Devuelve { id, label, total, … } o null si el ejecutor
 * no tiene varias cuentas. Para OpenAI, el llamador pasa el id en executor.account.
 */
export async function prepararCuenta(executor, ctx = {}) {
  if (executor?.type === 'codex') return prepararOpenai(executor, ctx);
  if (executor?.type === 'opencode') return prepararOpencode(executor, ctx);
  return null;
}

/** Tras un error de cuota (no un 429): pasa a otra cuenta del mismo proveedor. { from, to, total, … } o null. */
export async function rotarCuenta(executor, errorText, ctx = {}) {
  if (executor?.type === 'codex') return rotarOpenai(executor, errorText, ctx);
  if (executor?.type === 'opencode') return rotarOpencode(executor, errorText, ctx);
  return null;
}

/** Sesión de ChatGPT caducada: describe la cuenta afectada y, si hay más, la marca y elige otra. */
async function invalidarOpenai(executor, ctx) {
  const { home = agentrelayHome(), now = new Date() } = ctx;
  const cuentas = await openai.listar({ home });
  const actual = cuentas.find((cuenta) => cuenta.id === (executor.account ?? cuentaActiva('luna', home)));
  if (!actual) return null;
  const resultado = {
    proveedor: 'openai',
    label: actual.etiqueta,
    motivo: 'sesión caducada',
    accion: `agentrelay cuenta openai ${actual.n}`,
    cambio: null,
  };
  if (cuentas.length < 2) return resultado;
  try {
    markCredentialInvalid(openai.quotaId(actual.id), { home, now, reason: 'sesión caducada' });
  } catch {
    return resultado;
  }
  const siguiente = await prepararOpenai(executor, ctx);
  if (siguiente && siguiente.id !== actual.id) {
    resultado.cambio = {
      proveedor: 'openai', from: actual.etiqueta, to: siguiente.label, total: cuentas.length, reason: 'credentials',
    };
  }
  return resultado;
}

/** Clave de una integración de OpenCode no válida: describe la credencial y, si hay más, la marca y activa otra. */
async function invalidarOpencode(executor, ctx) {
  const { home = agentrelayHome(), run = runProcess, now = new Date() } = ctx;
  const integracion = integracionDe(executor?.model);
  if (!integracion) return null;
  const credenciales = await listarCredenciales(executor, integracion, { run });
  if (credenciales.length === 0) {
    return {
      proveedor: 'opencode', label: integracion, motivo: 'clave no válida', accion: 'opencode auth logout y opencode auth login', cambio: null,
    };
  }
  const actualId = cuentaGuardada(integracion, home) ?? (credenciales.length === 1 ? credenciales[0].id : null);
  const actual = credenciales.find((credencial) => credencial.id === actualId);
  const resultado = {
    proveedor: 'opencode',
    label: actual?.label ?? integracion,
    motivo: 'clave no válida',
    accion: 'opencode auth logout y opencode auth login',
    cambio: null,
  };
  if (credenciales.length < 2 || !actual) return resultado;
  try {
    markCredentialInvalid(quotaIdCredencial(integracion, actual.id), { home, now });
  } catch {
    return resultado;
  }
  const siguiente = await prepararOpencode(executor, { home, run, now });
  if (siguiente && siguiente.id !== actual.id) {
    resultado.cambio = {
      proveedor: 'opencode', from: actual.label, to: siguiente.label, total: credenciales.length, reason: 'credentials',
    };
  }
  return resultado;
}

/**
 * Marca inutilizable la cuenta que falló por sesión caducada o clave revocada y, si hay otra, la deja lista.
 * Devuelve null (nada que hacer) o { proveedor, label, motivo, accion, cambio }; `cambio` solo describe el
 * paso a otra cuenta y es null cuando no se marca nada, hay una sola cuenta o falla al guardar la marca.
 */
export async function invalidarCuenta(executor, ctx = {}) {
  if (executor?.forceApi) return null;
  if (executor?.type === 'codex') return invalidarOpenai(executor, ctx);
  if (executor?.type === 'opencode') return invalidarOpencode(executor, ctx);
  return null;
}

/** Cuentas de un proveedor con su quotaId y el estado guardado, sin consultar cuotas en directo. */
export async function estadoCuentas(proveedor, ctx = {}) {
  const { home = agentrelayHome(), now = new Date() } = ctx;
  const cuentas = await adaptador(proveedor).listar(ctx);
  return cuentas.map((cuenta) => {
    const quotaId = adaptador(proveedor).quotaId(cuenta.id, ctx);
    return { ...cuenta, quotaId, estado: getQuotaState(quotaId, { home, now }) };
  });
}
