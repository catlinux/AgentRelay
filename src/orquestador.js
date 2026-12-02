// Relevo entre orquestadores: quién trabaja (turno) y notas compartidas.
//
// Claude Code y Antigravity no comparten conversación, así que se coordinan con archivos en .agentrelay/.
// Todo se guarda como texto (JSON y JSONL) para que se pueda leer y editar a mano.

import { existsSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { ensureWorkspace, workspaceDir } from './store.js';

export const ORQUESTADORES = {
  'claude-code': 'Claude Code',
  antigravity: 'Antigravity',
  terminal: 'terminal',
};

export function detectarOrquestador(env = process.env) {
  const propio = String(env.AGENTRELAY_ORQUESTADOR ?? '').trim().toLowerCase();
  if (propio) return propio;
  if (env.ANTIGRAVITY_AGENT) return 'antigravity';
  if (env.CLAUDECODE === '1') return 'claude-code';
  return 'terminal';
}

export function nombreOrquestador(id) {
  return ORQUESTADORES[id] ?? id;
}

const MINUTO = 60 * 1000;
const dosDigitos = (n) => String(n).padStart(2, '0');
const horaLocal = (date) => `${dosDigitos(date.getHours())}:${dosDigitos(date.getMinutes())}`;
const diaMesLocal = (date) => `${dosDigitos(date.getDate())}-${dosDigitos(date.getMonth() + 1)}`;

function ruta(root, nombre) {
  return path.join(workspaceDir(root), nombre);
}

function escribirJson(file, valor) {
  writeFileSync(file, `${JSON.stringify(valor, null, 2)}\n`, 'utf8');
}

export function anadirNota(root, texto, { orquestador = detectarOrquestador(), now = new Date() } = {}) {
  const limpio = String(texto ?? '').trim();
  if (!limpio) throw new Error('La nota está vacía');
  ensureWorkspace(root);
  const nota = { at: now.toISOString(), orquestador, texto: limpio };
  writeFileSync(ruta(root, 'notas.jsonl'), `${JSON.stringify(nota)}\n`, { encoding: 'utf8', flag: 'a' });
  return nota;
}

export function leerNotas(root, { limite = 10 } = {}) {
  const file = ruta(root, 'notas.jsonl');
  if (!existsSync(file)) return [];
  const notas = [];
  for (const linea of readFileSync(file, 'utf8').split('\n')) {
    const limpia = linea.trim();
    if (!limpia) continue;
    try {
      const nota = JSON.parse(limpia);
      if (nota && typeof nota === 'object') notas.push(nota);
    } catch {
      // Una línea corrupta no invalida el resto del archivo.
    }
  }
  return limite > 0 ? notas.slice(-limite) : [];
}

export function leerTurno(root) {
  const file = ruta(root, 'turno.json');
  if (!existsSync(file)) return null;
  try {
    const turno = JSON.parse(readFileSync(file, 'utf8'));
    return turno && typeof turno === 'object' ? turno : null;
  } catch {
    return null;
  }
}

export function tomarTurno(root, orquestador, { now = new Date() } = {}) {
  ensureWorkspace(root);
  const iso = now.toISOString();
  const turno = { orquestador, desde: iso, actividad: iso };
  escribirJson(ruta(root, 'turno.json'), turno);
  return turno;
}

export function soltarTurno(root) {
  const file = ruta(root, 'turno.json');
  if (existsSync(file)) unlinkSync(file);
}

export function registrarActividad(root, orquestador, { now = new Date() } = {}) {
  if (orquestador === 'terminal') return null;
  const turno = leerTurno(root);
  if (!turno) return tomarTurno(root, orquestador, { now });
  if (turno.orquestador !== orquestador) return turno;
  const actualizado = { ...turno, actividad: now.toISOString() };
  escribirJson(ruta(root, 'turno.json'), actualizado);
  return actualizado;
}

export function comprobarTurno(root, orquestador, { now = new Date(), ventanaMs = 2 * 60 * 60 * 1000 } = {}) {
  if (orquestador === 'terminal') return { ok: true };
  const turno = leerTurno(root);
  if (!turno || turno.orquestador === orquestador) return { ok: true };

  const actividad = new Date(turno.actividad).getTime();
  if (!Number.isFinite(actividad)) return { ok: true };
  const minutos = Math.max(0, Math.floor((now.getTime() - actividad) / MINUTO));
  if (now.getTime() - actividad > ventanaMs) return { ok: true };

  return {
    ok: false,
    turno,
    mensaje: `El turno es de ${nombreOrquestador(turno.orquestador)} (última actividad hace ${minutos} min). Si ya no trabaja, ejecuta: agentrelay turno tomar`,
  };
}

export function resumenRelevo(root, orquestador, { ejecucionesPorRevisar = [] } = {}) {
  const turno = leerTurno(root);
  const notas = leerNotas(root, { limite: 5 });
  if (!turno && notas.length === 0 && ejecucionesPorRevisar.length === 0) return '';

  const lineas = ['AgentRelay · relevo entre orquestadores', ''];
  if (turno) {
    const desde = new Date(turno.desde);
    lineas.push(`Turno: ${nombreOrquestador(turno.orquestador)} desde ${horaLocal(desde)} del ${diaMesLocal(desde)}`);
    lineas.push('');
  }
  if (notas.length) {
    lineas.push('Últimas notas:');
    for (const nota of notas) {
      const fecha = new Date(nota.at);
      lineas.push(`- ${diaMesLocal(fecha)} ${horaLocal(fecha)} · ${nombreOrquestador(nota.orquestador)}: ${nota.texto}`);
    }
    lineas.push('');
  }
  if (ejecucionesPorRevisar.length) {
    lineas.push('Pendiente de revisión:');
    for (const ejecucion of ejecucionesPorRevisar) lineas.push(`- ${ejecucion.id} · ${ejecucion.title}`);
    lineas.push('');
  }
  if (notas.some((nota) => nota.orquestador !== orquestador)) {
    lineas.push('Lee las notas del otro orquestador antes de seguir y deja las tuyas con agentrelay nota.');
  }
  return lineas.join('\n').trimEnd();
}
