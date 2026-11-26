import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { agentrelayHome } from './config.js';
import { parseQuotaReset } from './executors/common.js';

const MIN_DELAY_MS = 60 * 1000;
const MAX_DELAY_MS = 35 * 24 * 60 * 60 * 1000;
const BACKOFF_MS = [10 * 60 * 1000, 30 * 60 * 1000, 60 * 60 * 1000];

const QUOTA_LOG_LIMIT = 30;

const emptyQuota = () => ({ exhausted: {}, quotaLog: [] });
const isPlainObject = (value) => Boolean(value) && typeof value === 'object' && !Array.isArray(value);

export const quotaFile = (home = agentrelayHome()) => path.join(home, 'quota.json');

export function loadQuota(home = agentrelayHome()) {
  try {
    const value = JSON.parse(readFileSync(quotaFile(home), 'utf8'));
    if (!isPlainObject(value)) return emptyQuota();
    return {
      exhausted: isPlainObject(value.exhausted) ? value.exhausted : {},
      quotaLog: Array.isArray(value.quotaLog) ? value.quotaLog : [],
    };
  } catch { return emptyQuota(); }
}

function saveQuota(quota, home) {
  mkdirSync(home, { recursive: true });
  const file = quotaFile(home);
  // Escribir aparte y renombrar evita dejar un quota.json a medias si el proceso se corta.
  const temporary = `${file}.${process.pid}.tmp`;
  writeFileSync(temporary, `${JSON.stringify(quota, null, 2)}
`, 'utf8');
  renameSync(temporary, file);
}

export function isExhausted(quota, id, now = new Date()) {
  const record = quota?.exhausted?.[id];
  if (record?.fuente === 'credencial') return true;
  const until = Date.parse(record?.until);
  return Number.isFinite(until) && until > now.getTime();
}

export function lastQuotaEvent(quota, id) {
  return Array.isArray(quota?.quotaLog) ? [...quota.quotaLog].reverse().find((entry) => entry?.id === id) ?? null : null;
}

export function clearExhausted(home = agentrelayHome(), id) {
  const quota = loadQuota(home);
  if (!(id in quota.exhausted)) return false;
  delete quota.exhausted[id];
  saveQuota(quota, home);
  return true;
}

function logQuotaEvent(home, { id, event, until, resetKnown, reason, now }) {
  const quota = loadQuota(home);
  const record = { at: now.toISOString(), id, event };
  if (until instanceof Date) record.until = until.toISOString();
  if (resetKnown !== undefined) record.resetKnown = Boolean(resetKnown);
  if (reason !== undefined) record.reason = reason;
  quota.quotaLog = [...quota.quotaLog, record].slice(-QUOTA_LOG_LIMIT);
  saveQuota(quota, home);
}

export function markQuotaAvailable(id, { home = agentrelayHome(), now = new Date() } = {}) {
  const quota = loadQuota(home);
  if (lastQuotaEvent(quota, id)?.event !== 'agotada' && !quota.exhausted[id]) return false;
  clearExhausted(home, id);
  logQuotaEvent(home, { id, event: 'restablecida', now });
  return true;
}

export function markQuotaExhausted(id, {
  home = agentrelayHome(), now = new Date(), errorText = '', reason = 'cuota agotada', unknownDelayMs, resetAt,
} = {}) {
  const quota = loadQuota(home);
  const previous = quota.exhausted[id];
  const strikes = Number.isInteger(previous?.strikes) && previous.strikes > 0
    ? previous.strikes + 1
    : previous ? 2 : 1;
  const serverReset = resetAt instanceof Date && Number.isFinite(resetAt.getTime())
    && resetAt.getTime() > now.getTime() && resetAt.getTime() - now.getTime() <= MAX_DELAY_MS
    ? resetAt : null;
  const parsedReset = serverReset ? null : parseQuotaReset(errorText, now, { maxDelayMs: MAX_DELAY_MS });
  const fuente = serverReset ? 'servidor' : parsedReset ? 'error' : 'estimacion';
  const resetKnown = fuente !== 'estimacion';
  let until;
  if (serverReset) {
    until = new Date(serverReset.getTime());
  } else if (parsedReset) {
    until = new Date(now.getTime() + Math.min(MAX_DELAY_MS, Math.max(MIN_DELAY_MS, parsedReset.getTime() - now.getTime() + MIN_DELAY_MS)));
  } else {
    const delayMs = Number.isFinite(unknownDelayMs)
      ? Math.min(MAX_DELAY_MS, Math.max(MIN_DELAY_MS, unknownDelayMs))
      : BACKOFF_MS[Math.min(strikes - 1, BACKOFF_MS.length - 1)];
    until = new Date(now.getTime() + delayMs);
  }
  const record = {
    at: now.toISOString(), until: until.toISOString(), reason, resetKnown, fuente, strikes,
  };
  for (const [key, value] of Object.entries(quota.exhausted)) {
    // Una credencial inválida no caduca sola: solo se borra al restablecerla o iniciar sesión de nuevo.
    if (value?.fuente !== 'credencial' && !(Date.parse(value?.until) > now.getTime())) delete quota.exhausted[key];
  }
  quota.exhausted[id] = record;
  saveQuota(quota, home);
  logQuotaEvent(home, { id, event: 'agotada', until, resetKnown, reason, now });
  return record;
}

/** Marca una sesión o clave inutilizable: no tiene fecha de recuperación y no caduca sola. */
export function markCredentialInvalid(id, {
  home = agentrelayHome(), now = new Date(), reason = 'credencial no válida',
} = {}) {
  const quota = loadQuota(home);
  const record = { at: now.toISOString(), until: null, reason, fuente: 'credencial' };
  quota.exhausted[id] = record;
  saveQuota(quota, home);
  logQuotaEvent(home, { id, event: 'credencial', reason, now });
  return record;
}

/**
 * Borra la marca de credencial inutilizable de una cuenta, sin tocar un agotamiento de cuota: solo actúa
 * si el registro vigente tiene fuente 'credencial'. Devuelve true si la borró y false si no había nada que borrar.
 */
export function clearCredentialInvalid(id, { home = agentrelayHome(), now = new Date() } = {}) {
  const quota = loadQuota(home);
  if (quota.exhausted[id]?.fuente !== 'credencial') return false;
  delete quota.exhausted[id];
  saveQuota(quota, home);
  logQuotaEvent(home, { id, event: 'restablecida', now });
  return true;
}

function stateFor(quota, id, now) {
  const record = quota.exhausted[id];
  if (!record) return { state: 'available' };
  if (record.fuente === 'credencial') return { state: 'credential', since: new Date(record.at) };
  const time = Date.parse(record.until);
  if (!Number.isFinite(time) || time <= now.getTime()) return { state: 'available' };
  if (record.fuente === 'servidor' || record.fuente === 'error') {
    return { state: 'exhausted', until: new Date(time), source: record.fuente };
  }
  if (record.fuente === 'estimacion' || record.source === 'backoff' || record.resetKnown === false) {
    return { state: 'unknown', nextProbe: new Date(time) };
  }
  return { state: 'exhausted', until: new Date(time), source: 'error' };
}

export function getQuotaState(id, { home = agentrelayHome(), now = new Date() } = {}) {
  const quota = loadQuota(home);
  const provider = typeof id === 'string' ? id.slice(0, id.indexOf('/')) : '';
  const ids = provider ? [id, `provider:${provider}`] : [id];
  const states = ids.map((key) => stateFor(quota, key, now)).filter((entry) => entry.state !== 'available');
  if (states.length === 0) return { state: 'available' };
  // Una credencial inutilizable inutiliza el modelo aunque otra marca diga que hay cuota.
  const credential = states.find((entry) => entry.state === 'credential');
  if (credential) return credential;
  return states.reduce((latest, entry) => {
    const latestTime = Date.parse(latest.state === 'unknown' ? latest.nextProbe : latest.until);
    const entryTime = Date.parse(entry.state === 'unknown' ? entry.nextProbe : entry.until);
    if (entryTime > latestTime || (entryTime === latestTime && entry.state === 'exhausted')) return entry;
    return latest;
  });
}

export function isAvailable(id, now = new Date(), { home = agentrelayHome() } = {}) {
  const state = getQuotaState(id, { home, now });
  if (state.state === 'available') return true;
  if (state.state === 'credential') return false;
  return Date.parse(state.state === 'unknown' ? state.nextProbe : state.until) <= now.getTime();
}

/** Fecha mayor de renovación entre las ventanas agotadas con resetAt futuro, o null si no hay ninguna. */
export function fechaDeRenovacion(windows, now = new Date()) {
  let latest = null;
  for (const window of Array.isArray(windows) ? windows : []) {
    if (!(Number(window?.usedPercent) >= 100)) continue;
    const time = Date.parse(window?.resetAt);
    if (!Number.isFinite(time) || time <= now.getTime()) continue;
    if (!latest || time > latest.getTime()) latest = new Date(time);
  }
  return latest;
}
