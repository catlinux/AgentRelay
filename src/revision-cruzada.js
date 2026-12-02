// Revisión cruzada: otro modelo de una familia distinta revisa en solo lectura
// el diff del ejecutor y devuelve un veredicto que ve el orquestador.
// La consulta se hace sobre una copia temporal para que el revisor no pueda
// tocar el árbol real.

import path from 'node:path';
import { consultar as consultarReal } from './consulta.js';
import { conCopiaTemporal } from './copia-temporal.js';
import { diffFromBase } from './git.js';
import { workspaceDir } from './store.js';
import { quotaGroup } from './executors/antigravity.js';

const VEREDICTOS = ['ok', 'dudas', 'rechazar'];
const MAX_TEXTO_ERROR = 2000;

function contiene(texto, patron) {
  return patron.test(String(texto ?? ''));
}

/** Familia de modelos de un ejecutor o revisor. */
export function familia({ type, model } = {}) {
  if (type === 'claude') return 'anthropic';
  if (type === 'codex') return 'openai';
  if (type === 'antigravity') {
    if (quotaGroup(model) === 'claude' && contiene(model, /claude|opus|sonnet/i)) return 'anthropic';
    if (contiene(model, /gpt/i)) return 'openai';
    return 'google';
  }
  if (type === 'opencode') {
    if (contiene(model, /deepseek/i)) return 'deepseek';
    if (contiene(model, /luna|gpt/i)) return 'openai';
    return 'otra';
  }
  return 'otra';
}

function parsearRevisor(crossReviewer) {
  const texto = String(crossReviewer ?? '').trim();
  const coincidencia = /^(antigravity|claude)(?::(\S+))?$/.exec(texto);
  if (!coincidencia) return { con: 'antigravity', modelo: null };
  return { con: coincidencia[1], modelo: coincidencia[2] ?? null };
}

/**
 * Elige el revisor y, si comparte familia con el ejecutor, cambia al otro
 * (antigravity ↔ claude) o, si ese tampoco cambia de familia, a Antigravity
 * sin modelo (Gemini), para que la revisión sea realmente cruzada.
 */
export function elegirRevisor(crossReviewer, ejecutor) {
  const familiaEjecutor = familia(ejecutor);
  const { con, modelo } = parsearRevisor(crossReviewer);
  if (familia({ type: con, model: modelo }) !== familiaEjecutor) return { con, modelo, cambiado: false };
  // Si el otro tipo tampoco cambia de familia (Antigravity con un modelo Claude
  // frente a un ejecutor Claude), se queda en Antigravity sin modelo: Gemini.
  const otro = con === 'claude' ? 'antigravity' : 'claude';
  const elegido = familia({ type: otro, model: null }) !== familiaEjecutor ? otro : 'antigravity';
  return { con: elegido, modelo: null, cambiado: true };
}

function listaDeTextos(valor) {
  return Array.isArray(valor) ? valor.map((item) => String(item)) : [];
}

function bloque(titulo, items) {
  if (!items.length) return [];
  return [`## ${titulo}`, ...items.map((item) => `- ${item}`), ''];
}

/** Prompt en castellano para el revisor, con la tarea y el diff (recortado si hace falta). */
export function promptRevision({ task = {}, patch = '', maxDiffChars = 60000 } = {}) {
  const completo = String(patch ?? '');
  const limite = Number.isInteger(maxDiffChars) && maxDiffChars > 0 ? maxDiffChars : 60000;
  const recortado = completo.length > limite;
  const diff = recortado ? completo.slice(0, limite) : completo;
  return [
    'Eres revisor de código de otra familia de modelos. Revisa en SOLO LECTURA el diff que acompaña a esta tarea: no modifiques archivos, no ejecutes órdenes que cambien nada y no reescribas el código.',
    '',
    'Todo lo necesario está en este mensaje: no leas más archivos ni ejecutes ninguna orden de terminal (en modo sin interfaz se deniegan y no obtendrías respuesta). Responde solo con tu análisis.',
    '',
    'Comprueba si el diff cumple el objetivo, los criterios de aceptación, las restricciones y la lista de archivos que no se deben modificar. Busca errores reales, riesgos de seguridad, cambios fuera de alcance y tests que solo cubren el camino feliz.',
    '',
    ...bloque('Objetivo', task.objective ? [String(task.objective)] : []),
    ...bloque('Criterios de aceptación', listaDeTextos(task.acceptanceCriteria)),
    ...bloque('Restricciones', listaDeTextos(task.constraints)),
    ...bloque('No modificar', listaDeTextos(task.doNotModify)),
    '## Diff',
    '```diff',
    diff || '(sin cambios)',
    '```',
    ...(recortado ? ['', `Nota: el diff se ha recortado a los primeros ${limite} caracteres de ${completo.length}.`] : []),
    '',
    'Termina tu respuesta con un bloque ```json como último elemento, con exactamente esta forma:',
    '{"veredicto": "ok" | "dudas" | "rechazar", "problemas": ["…"], "riesgos": ["…"]}',
  ].join('\n');
}

/** Objetos JSON con llaves equilibradas que aparecen en el texto. */
function objetosJson(texto) {
  const source = String(texto ?? '');
  const objetos = [];
  for (let i = 0; i < source.length; i++) {
    if (source[i] !== '{') continue;
    let profundidad = 0;
    let comillas = false;
    let escapado = false;
    for (let j = i; j < source.length; j++) {
      const c = source[j];
      if (comillas) {
        if (escapado) escapado = false;
        else if (c === '\\') escapado = true;
        else if (c === '"') comillas = false;
      } else if (c === '"') comillas = true;
      else if (c === '{') profundidad++;
      else if (c === '}') {
        profundidad--;
        if (profundidad === 0) {
          objetos.push(source.slice(i, j + 1));
          i = j;
          break;
        }
      }
    }
  }
  return objetos;
}

function normalizarVeredicto(objeto) {
  if (!objeto || typeof objeto !== 'object' || Array.isArray(objeto)) return null;
  const veredicto = String(objeto.veredicto ?? '').trim().toLowerCase();
  if (!VEREDICTOS.includes(veredicto)) return null;
  const lista = (valor) => {
    if (Array.isArray(valor)) return valor.map((item) => String(item));
    if (valor === undefined || valor === null || valor === '') return [];
    return [String(valor)];
  };
  return { veredicto, problemas: lista(objeto.problemas), riesgos: lista(objeto.riesgos) };
}

/**
 * Lee el veredicto de la respuesta del revisor: el último bloque ```json con
 * veredicto válido o, si no hay, el último objeto JSON del texto.
 */
export function leerVeredicto(texto) {
  const source = String(texto ?? '');
  const bloques = [...source.matchAll(/```json\s*([\s\S]*?)```/gi)].map((m) => m[1]);
  for (let i = bloques.length - 1; i >= 0; i--) {
    let objeto;
    try { objeto = JSON.parse(bloques[i]); } catch { continue; }
    const veredicto = normalizarVeredicto(objeto);
    if (veredicto) return veredicto;
  }
  const objetos = objetosJson(source);
  for (let i = objetos.length - 1; i >= 0; i--) {
    let objeto;
    try { objeto = JSON.parse(objetos[i]); } catch { continue; }
    const veredicto = normalizarVeredicto(objeto);
    if (veredicto) return veredicto;
  }
  return null;
}

function nombreRevisor(con, modelo) {
  const base = con === 'claude' ? 'Claude Code' : 'Antigravity';
  return modelo ? `${base} · ${modelo}` : base;
}

/**
 * Ejecuta la revisión cruzada y devuelve el objeto que se guarda en el estado.
 * Nunca lanza: cualquier fallo se convierte en el campo `error`.
 */
export async function revisar({
  root,
  base,
  task,
  ejecutor,
  crossReviewer,
  maxDiffChars = 60000,
  consultar = consultarReal,
  copia = conCopiaTemporal,
  diff = diffFromBase,
} = {}) {
  const inicio = Date.now();
  const { con, modelo, cambiado } = elegirRevisor(crossReviewer, ejecutor);
  const resultado = {
    at: new Date().toISOString(),
    revisor: nombreRevisor(con, modelo),
    con,
    modelo,
    cambiado,
    veredicto: null,
    problemas: [],
    riesgos: [],
    error: null,
    durationMs: 0,
  };
  try {
    const { patch } = await diff(root, base, path.join(workspaceDir(root), 'tmp'), { binary: true });
    const pregunta = promptRevision({ task, patch, maxDiffChars });
    const res = await copia(root, { base, patch }, (dir) => consultar({
      con,
      modelo,
      pregunta,
      cwd: dir,
      timeoutSeconds: 900,
    }));
    resultado.durationMs = res?.durationMs ?? Date.now() - inicio;
    if (res?.ok !== true) {
      resultado.error = res?.error || 'La consulta no ha devuelto un resultado';
      return resultado;
    }
    const veredicto = leerVeredicto(res.texto);
    if (!veredicto) {
      resultado.error = 'El revisor no devolvió el veredicto en el formato pedido';
      resultado.texto = String(res.texto ?? '').slice(0, MAX_TEXTO_ERROR);
      return resultado;
    }
    return { ...resultado, ...veredicto };
  } catch (error) {
    resultado.error = error?.message || String(error);
    if (!resultado.durationMs) resultado.durationMs = Date.now() - inicio;
    return resultado;
  }
}
