import { DEFAULT_CONFIG } from './config.js';
import { POLICY } from './policy.js';

const value = (item) => JSON.stringify(item);

// Divide un texto en líneas de comentario de como máximo `width` caracteres.
function wrap(text, prefix, width = 92) {
  const lines = [];
  let current = '';
  for (const word of String(text).split(/\s+/).filter(Boolean)) {
    if (current && `${prefix}${current} ${word}`.length > width) {
      lines.push(`${prefix}${current}`);
      current = word;
    } else {
      current = current ? `${current} ${word}` : word;
    }
  }
  if (current) lines.push(`${prefix}${current}`);
  return lines;
}

// Una opción: explicación, valores válidos, valor por defecto y consejo en
// líneas separadas, seguidas de la opción comentada con su valor por defecto.
const option = (key, current, explanation, valid, tip, indent = '') => [
  '',
  ...wrap(explanation, `${indent}// `),
  ...wrap(`Valores válidos: ${valid}.`, `${indent}//   `),
  `${indent}//   Por defecto: ${value(current)}.`,
  ...wrap(`Consejo: ${tip}`, `${indent}//   `),
  `${indent}// "${key}": ${value(current)},`,
];

export function configTemplate({ scope } = {}) {
  const user = scope === 'user';
  const lines = [
    user
      ? '// Configuración personal de AgentRelay. Ubicación global: ~/.agentrelay/config.json (o AGENTRELAY_HOME/config.json).'
      : '// Configuración específica del proyecto. Los valores comentados conservan sus valores predeterminados.',
    ...(user ? ['// Para ajustes del proyecto, usa agentrelay.config.json; contiene preferencias personales y nunca debe confirmarse en git.'] : []),
    '// Todo lo que está comentado (//) conserva su valor por defecto: descomenta solo lo que quieras cambiar.',
    '{',
  ];

  if (user) {
    lines.push('', '  // ── Ejecutor: el agente que hace el trabajo ──');
    lines.push('  // codex (por defecto) usa tu cuenta de ChatGPT: conéctala una vez con "agentrelay login".');
    lines.push('  // "executor": {');
    lines.push(...option('apiFallback', DEFAULT_CONFIG.executor.apiFallback, 'Permite usar el perfil de API de pago si se agota la cuota gratuita de ChatGPT.', 'booleano', 'desactívalo con agentrelay set executor.apiFallback false si no quieres este respaldo.', '    '));
    lines.push(...option('type', DEFAULT_CONFIG.executor.type, 'Tipo de ejecutor: codex usa la cuenta ChatGPT y opencode permite elegir proveedor y modelo.', 'codex u opencode', 'usa codex para iniciar sesión con agentrelay login.', '    '));
    lines.push(...option('command', DEFAULT_CONFIG.executor.command, 'Comando ejecutable del proveedor seleccionado.', 'texto o lista de textos', 'usa una lista cuando el ejecutable requiera argumentos.', '    '));
    lines.push(...option('provider', DEFAULT_CONFIG.executor.provider, 'Proveedor del modelo cuando el ejecutor lo necesita.', 'texto o null', 'elige el proveedor configurado para el modelo.', '    '));
    lines.push(...option('model', DEFAULT_CONFIG.executor.model, 'Identificador del modelo; Codex usa gpt-6-luna por defecto.', 'texto o null', 'ajústalo solo si quieres otro modelo disponible.', '    '));
    lines.push(...option('thinking', DEFAULT_CONFIG.executor.thinking, 'Esfuerzo de razonamiento enviado al ejecutor.', 'null, low, medium, high, xhigh o max', 'bajo = low, medio = medium, alto = high, extremo = xhigh; max es el máximo. null conserva el esfuerzo predeterminado del ejecutor. Usa low en tareas sencillas y high en tareas difíciles.', '    '));
    lines.push(...option('timeoutSeconds', DEFAULT_CONFIG.executor.timeoutSeconds, 'Tiempo máximo de ejecución del agente, en segundos.', 'número positivo', 'auméntalo para tareas largas.', '    '));
    lines.push(...option('network', DEFAULT_CONFIG.executor.network, 'Permite al ejecutor Codex acceder a internet desde su sandbox (consultar páginas y APIs).', 'booleano', 'desactívalo con agentrelay set executor.network false si no quieres que el ejecutor use la red.', '    '));
    lines.push(...option('sandbox', DEFAULT_CONFIG.executor.sandbox, 'Aislamiento de Codex. Con false trabaja sin él y puede leer y modificar todo lo que alcance tu usuario; solo para equipos donde no puede crearlo (p. ej. VS Code en Flatpak). Solo se admite en este archivo personal.', 'booleano', 'déjalo en true salvo que Codex no pueda ejecutar comandos en este equipo.', '    '));
    lines.push(...option('extraArgs', DEFAULT_CONFIG.executor.extraArgs, 'Argumentos adicionales enviados al comando del ejecutor.', 'lista de textos', 'añade solo opciones que admita el ejecutor.', '    '));
    lines.push('  // },');
  }

  lines.push('', '  // ── Enrutado de ejecutores ──');
  lines.push('  // "routing": {');
  lines.push(...option('mode', DEFAULT_CONFIG.routing.mode, 'El modo off conserva el ejecutor configurado. En auto, cada tarea empieza por el primer ejecutor disponible: primero Luna gratis de Codex, después las entradas gratuitas de freeOrder y, por último, las de pago en paidOrder. Cada gratuita se prueba dos veces seguidas antes de saltar a la siguiente; la de pago hasta tres veces ante fallos pasajeros, con pausas, y si sigue fallando la tarea se detiene y se pregunta qué IA usar. El respaldo executor.apiFallback de Codex no se usa en este modo.', 'off o auto', 'usa auto para continuar con otro ejecutor cuando se agote la cuota.', '    '));
  lines.push(...option('freeOrder', DEFAULT_CONFIG.routing.freeOrder, 'Entradas gratuitas: antigravity:modelo (Antigravity CLI con tu cuenta de Google; auto es Gemini) u opencode:proveedor/modelo; se prueban después de Luna gratis de Codex y antes de las entradas de pago en paidOrder.', 'lista de entradas antigravity:modelo u opencode:modelo', 'ordena los ejecutores gratuitos según tu preferencia.', '    '));
  lines.push(...option('paidOrder', DEFAULT_CONFIG.routing.paidOrder, 'Entradas de pago en formato tipo:modelo; los tipos admitidos son opencode, codex y codex-api (Codex con la clave de agentrelay login --api). Por defecto solo DeepSeek Flash de OpenCode Go; cámbiala con "agentrelay orden pago <nombre>". Si falla la última entrada, la tarea se detiene y se pregunta qué IA usar.', 'lista de entradas tipo:modelo', 'ordena los ejecutores de pago según tu preferencia.', '    '));
  lines.push(...option('maxSwitches', DEFAULT_CONFIG.routing.maxSwitches, 'Número máximo de cambios de ejecutor por ejecución.', 'entero entre 0 y 20', 'reduce el valor para limitar los cambios durante una tarea.', '    '));
  lines.push(...option('antigravityPlan', DEFAULT_CONFIG.routing.antigravityPlan, 'Plan de Antigravity: free solo permite Gemini; pro (Google AI Pro) añade Claude Sonnet 5.5 al orden gratuito por defecto con el cupo de tu suscripción.', 'free o pro', 'usa pro si tienes la suscripción Google AI Pro; cámbialo con "agentrelay orden plan pro".', '    '));
  lines.push(...option('antigravity', DEFAULT_CONFIG.routing.antigravity, 'Con false, Antigravity queda dormido en el enrutado automático y no se prueba en freeOrder. Sigue disponible a petición (executor en la tarea, consulta, agentrelay use antigravity).', 'booleano', 'actívalo con agentrelay set routing.antigravity true si quieres que vuelva al enrutado automático.', '    '));
  lines.push('  // },');

  lines.push('', '  // ── Política ──');
  if (!user) {
    const defaults = POLICY;
    lines.push('  // Política específica del proyecto; cada valor sustituye el de la política por defecto.');
    lines.push('  // "policy": {');
    lines.push(...option('review', defaults.review, 'Cuándo debe intervenir el orquestador.', 'on-failure, selective o always', 'usa selective para revisar ante señales de riesgo.', '    '));
    lines.push(...option('maxRetries', defaults.maxRetries, 'Número máximo de reintentos automáticos.', 'entero mayor o igual que 0', 'reduce el valor si quieres limitar ejecuciones.', '    '));
    lines.push(...option('autoFix', defaults.autoFix, 'Indica si AgentRelay corrige automáticamente fallos de validación.', 'booleano', 'desactívalo si prefieres revisar cada fallo manualmente.', '    '));
    lines.push(...option('requireValidation', defaults.requireValidation, 'Indica si se deben exigir validaciones objetivas.', 'booleano', 'actívalo en proyectos con pruebas automatizadas.', '    '));
    lines.push('  // Self-review usa claves trivial, normal y complex, con valores none, inline o pass.');
    lines.push('  // "selfReview": {');
    for (const complexity of ['trivial', 'normal', 'complex']) lines.push(...option(complexity, defaults.selfReview[complexity], `Modo de self-review para tareas ${complexity}.`, 'none, inline o pass', 'usa pass cuando quieras una segunda pasada de revisión.', '      '));
    lines.push('  // },');
    lines.push(...option('skipPassMaxFiles', defaults.skipPassMaxFiles, 'Máximo de archivos para omitir una pasada redundante si las validaciones pasan.', 'entero mayor o igual que 0', 'sube el umbral para evitar pasadas en cambios pequeños.', '    '));
    lines.push(...option('crossReview', defaults.crossReview, 'Otro modelo de otra familia revisa en solo lectura el resultado del ejecutor antes que tú.', 'off, selective o always', 'usa selective para revisar solo tareas complejas o cambios grandes.', '    '));
    lines.push(...option('crossReviewer', defaults.crossReviewer, 'Revisor de la revisión cruzada: Antigravity o Claude Code, con modelo opcional.', 'antigravity, antigravity:<modelo>, claude o claude:<modelo>', 'elige una familia distinta de la del ejecutor.', '    '));
    lines.push('  // },');
  }

  lines.push('', '  // ── Validaciones ──');
  if (user) {
    lines.push('  // "validation": {');
    lines.push(...option('timeoutSeconds', DEFAULT_CONFIG.validation.timeoutSeconds, 'Tiempo máximo de las validaciones, en segundos.', 'número positivo', 'auméntalo si las pruebas suelen tardar.', '    '));
    lines.push('  // },');
  } else {
    lines.push('  // "validation": {');
    lines.push(...option('commands', DEFAULT_CONFIG.validation.commands, 'Comandos ejecutados en todas las tareas del proyecto.', 'lista de textos', 'incluye aquí las pruebas estándar del repositorio.', '    '));
    lines.push(...option('timeoutSeconds', DEFAULT_CONFIG.validation.timeoutSeconds, 'Tiempo máximo de las validaciones, en segundos.', 'número positivo', 'auméntalo si las pruebas suelen tardar.', '    '));
    lines.push('  // },');
    lines.push('', '  // ── Informes ──');
    lines.push('  // "report": {');
    lines.push(...option('maxDiffChars', DEFAULT_CONFIG.report.maxDiffChars, 'Límite de caracteres del diff incluido en el informe.', 'entero positivo', 'auméntalo si los informes omiten cambios grandes.', '    '));
    lines.push(...option('maxOutputChars', DEFAULT_CONFIG.report.maxOutputChars, 'Límite de caracteres de salida incluidos en el informe.', 'entero positivo', 'auméntalo si los logs útiles quedan truncados.', '    '));
    lines.push('  // },');
  }
  lines.push('}', '');
  return lines.join('\n');
}
