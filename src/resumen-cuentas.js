// Estado de las cuentas de ChatGPT que `agentrelay run` enseña en la primera tarea de cada día.

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { agentrelayHome, EXECUTOR_DEFAULTS } from './config.js';
import { formatReset } from './cuota.js';
import { readRateLimits } from './executors/codex.js';
import { adaptador, estadoCuentas } from './identidades.js';
import { textoEstadoCuenta } from './project-state.js';
import { fechaDeRenovacion, getQuotaState, markQuotaExhausted } from './quota-state.js';

const dia = (date) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;

function leerDia(archivo) {
  try { return JSON.parse(readFileSync(archivo, 'utf8')).fecha; } catch { return null; }
}

/**
 * Una cuenta sin cuota o con la sesión caducada no se consulta antes de su fecha. Las demás se preguntan
 * al servidor (no gasta cuota), porque «sin registro» no significa que les quede.
 */
async function linea(cuenta, { executor, home, now, leer }) {
  const nombre = `OpenAI ${cuenta.n}`;
  if (cuenta.estado.state !== 'available') return `${nombre}: ${textoEstadoCuenta(cuenta)}`;
  try {
    const res = await leer(executor, { env: adaptador('openai').entorno(cuenta.id, { home }), timeoutMs: 10_000 });
    if (res?.ok) {
      const resetAt = fechaDeRenovacion(res.windows, now);
      if (resetAt) {
        markQuotaExhausted(cuenta.quotaId, { home, now, resetAt, reason: 'cuota gratuita de ChatGPT agotada' });
        return `${nombre}: ${textoEstadoCuenta({ ...cuenta, estado: getQuotaState(cuenta.quotaId, { home, now }) })}`;
      }
      const peor = (res.windows ?? []).filter((w) => w.usedPercent != null).sort((a, b) => b.usedPercent - a.usedPercent)[0];
      const queda = peor ? ` · queda ${Math.max(0, 100 - peor.usedPercent)} %` : '';
      const renueva = peor?.resetAt ? ` · se renueva ${formatReset(peor.resetAt, now)}` : '';
      return `${nombre}: Disponible${queda}${renueva}`;
    }
  } catch { /* Se informa igual que cuando no responde. */ }
  return `${nombre}: no se ha podido consultar (sin sesión o sin respuesta) → agentrelay cuenta openai ${cuenta.n}`;
}

/** Líneas del resumen, o null si hoy ya se ha mostrado o no se usa Codex. */
export async function resumenCuentas({ config, home = agentrelayHome(), now = new Date(), leer = readRateLimits } = {}) {
  const archivo = path.join(home, 'resumen-cuentas.json');
  if (leerDia(archivo) === dia(now)) return null;
  const cuentas = await estadoCuentas('openai', { home, now });
  if (config.executor.type !== 'codex' && config.routing?.mode !== 'auto' && cuentas.length < 2) return null;
  const executor = config.executor.type === 'codex' ? config.executor : { ...EXECUTOR_DEFAULTS.codex, type: 'codex' };
  const lineas = await Promise.all(cuentas.map((cuenta) => linea(cuenta, { executor, home, now, leer })));
  mkdirSync(home, { recursive: true });
  writeFileSync(archivo, `${JSON.stringify({ fecha: dia(now) })}\n`, 'utf8');
  return ['Cuentas de OpenAI (primera tarea de hoy):', ...lineas, 'Orquestador: muestra este estado al usuario.'];
}
