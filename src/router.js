// Enrutado de ejecutores (routing.mode = "auto"): lista ordenada de entradas,
// primero las gratuitas y después las de pago, filtrada por el estado de cuota.
//
// Una entrada es { key, type, model, api, paid, quotaId, tier, trainsOnData, label }:
//   - key identifica la entrada en los eventos y el informe ("codex:gpt-6-luna", "codex-api:gpt-6-luna"…).
//   - quotaId es la clave de src/quota-state.js con la que se marca y consulta su cuota.
//   - cuentas y quotaIds (opcionales): con varias cuentas de ChatGPT, sus nombres y sus claves de cuota.

import { EXECUTOR_DEFAULTS, defaultFreeOrder } from './config.js';
import { listarCuentas, quotaIdCuenta } from './cuentas.js';
import { quotaGroup } from './executors/antigravity.js';



/** Convierte "tipo:modelo" de routing.paidOrder en una entrada de pago. */
export function parsePaidEntry(spec) {
  const match = /^(opencode|codex|codex-api):(\S+)$/.exec(String(spec));
  if (!match) return null;
  const [, kind, model] = match;
  const api = kind === 'codex-api';
  const type = api ? 'codex' : kind;
  return {
    key: spec, type, model, api, paid: true, quotaId: `paid:${spec}`, tier: null,
    trainsOnData: null, label: api ? `${model} por API (pago)` : `${model} (pago)`,
  };
}

/**
 * Entradas en orden de preferencia, sin filtrar por cuota:
 * Luna con la cuota gratuita de ChatGPT, los gratuitos de freeOrder y los de pago.
 * El esfuerzo no filtra: el orden de freeOrder lo decide el usuario.
 */
export function routeEntries({ config } = {}) {
  const entries = [];
  const keys = new Set();
  const codexModel = config.executor.type === 'codex' && config.executor.model
    ? config.executor.model : EXECUTOR_DEFAULTS.codex.model;
  const luna = {
    key: `codex:${codexModel}`, type: 'codex', model: codexModel, api: false, paid: false,
    quotaId: quotaIdCuenta('luna'), tier: 'A', trainsOnData: false, label: `${codexModel} (cuota gratuita de ChatGPT)`,
  };
  // Con varias cuentas de ChatGPT la entrada vale mientras alguna tenga cuota; la cuenta la elige el orquestador.
  const cuentas = listarCuentas('luna');
  if (cuentas.length >= 2) {
    luna.cuentas = cuentas;
    luna.quotaIds = cuentas.map((cuenta) => quotaIdCuenta('luna', cuenta));
  }
  entries.push(luna);
  keys.add(luna.key);
  // Con el plan Google AI Pro, el orden por defecto añade Claude Sonnet 5.5; un orden propio se respeta.
  const plan = config.routing?.antigravityPlan === 'pro' ? 'pro' : 'free';
  const antigravityActiva = config.routing?.antigravity === true;
  const configuredOrder = config.routing?.freeOrder ?? defaultFreeOrder('free');
  const defaultOrder = defaultFreeOrder('free');
  const freeOrder = plan === 'pro' && configuredOrder.length === defaultOrder.length
    && configuredOrder.every((spec, index) => spec === defaultOrder[index])
    ? defaultFreeOrder('pro') : configuredOrder;
  for (const spec of freeOrder) {
    const match = /^(opencode|antigravity):(\S+)$/.exec(String(spec));
    if (!match) continue;
    const [, type, model] = match;
    const key = `${type}:${model}`;
    if (keys.has(key)) continue;
    // Antigravity: cuota semanal de la cuenta de Google, con un cupo para Gemini y otro para Claude y GPT.
    // Queda dormido en el enrutado automático salvo que routing.antigravity sea true.
    if (type === 'antigravity') {
      if (!antigravityActiva) continue;
      const group = quotaGroup(model);
      const nombre = `Antigravity ${model === 'auto' ? 'Gemini' : model}`;
      entries.push({
        key, type, model, api: false, paid: false, quotaId: `antigravity:${group}`, tier: 'A', trainsOnData: true,
        label: plan === 'pro' ? `${nombre} (incluida en Google AI Pro)` : `${nombre} (cuota semanal gratuita de Google)`,
      });
      keys.add(key);
      continue;
    }
    entries.push({
      key, type, model, api: false, paid: false,
      quotaId: model, tier: null, trainsOnData: null, label: `${model} (gratis)`,
    });
    keys.add(key);
  }
  for (const spec of config.routing?.paidOrder ?? []) {
    const entry = parsePaidEntry(spec);
    if (entry && !keys.has(entry.key)) {
      entries.push(entry);
      keys.add(entry.key);
    }
  }
  return entries;
}

/**
 * Primera entrada utilizable a partir de la lista. `isAvailable(quotaId)` consulta la cuota
 * y `isUsable(entry)` (opcional, asíncrona) comprueba instalación y sesión. Devuelve también
 * las entradas descartadas con su motivo, para el informe.
 */
export async function pickEntry(entries, { isAvailable, isUsable = async () => ({ ok: true }), exclude = [] } = {}) {
  const skipped = [];
  for (const entry of entries) {
    if (exclude.includes(entry.key)) continue;
    const disponible = entry.quotaIds?.length ? entry.quotaIds.some((id) => isAvailable(id)) : isAvailable(entry.quotaId);
    if (!disponible) { skipped.push({ key: entry.key, reason: 'cuota agotada' }); continue; }
    const usable = await isUsable(entry);
    if (!usable.ok) { skipped.push({ key: entry.key, reason: usable.reason || 'no disponible' }); continue; }
    return { entry, skipped };
  }
  return { entry: null, skipped };
}

/**
 * Configuración de ejecutor para una entrada. Si el tipo coincide con el configurado se
 * conservan sus ajustes (comando, argumentos); si no, se parte de los valores por defecto
 * de ese ejecutor. El respaldo interno de Codex se desactiva: el enrutador decide.
 */
export function executorFor(entry, base) {
  const sameType = base.type === entry.type;
  const executor = {
    ...(sameType ? base : { ...EXECUTOR_DEFAULTS[entry.type], extraArgs: [] }),
    type: entry.type,
    model: entry.model,
    provider: sameType ? base.provider : EXECUTOR_DEFAULTS[entry.type].provider,
    thinking: base.thinking,
    timeoutSeconds: base.timeoutSeconds,
    network: base.network,
    sandbox: base.sandbox,
  };
  if (entry.type === 'codex') {
    executor.apiFallback = false;
    executor.forceApi = entry.api;
  }
  return executor;
}
