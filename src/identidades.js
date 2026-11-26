// Interfaz común de las cuentas de cada proveedor.
//
// Cada adaptador expone las mismas operaciones para que el orquestador, `status` y `orden` traten igual
// las cuentas de ChatGPT de Codex y las credenciales de una integración de OpenCode. El estado de cuota
// sale solo del registro guardado (quota.json); las consultas en directo quedan en `leerLimites`.
//
// ctx = { home, executor, run, leer }: todos opcionales y sustituibles en los tests.

import { agentrelayHome } from './config.js';
import { entornoCuenta, listarCuentas, MAX_CUENTAS, quotaIdCuenta } from './cuentas.js';
import { activarCredencial, integracionDe, listarCredenciales, quotaIdCredencial } from './cuentas-opencode.js';
import { readRateLimits } from './executors/codex.js';
import { getQuotaState } from './quota-state.js';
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

/** Cuentas de un proveedor con su quotaId y el estado guardado, sin consultar cuotas en directo. */
export async function estadoCuentas(proveedor, ctx = {}) {
  const { home = agentrelayHome(), now = new Date() } = ctx;
  const cuentas = await adaptador(proveedor).listar(ctx);
  return cuentas.map((cuenta) => {
    const quotaId = adaptador(proveedor).quotaId(cuenta.id, ctx);
    return { ...cuenta, quotaId, estado: getQuotaState(quotaId, { home, now }) };
  });
}
