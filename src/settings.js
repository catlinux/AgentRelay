export const SETTING_ALIASES = Object.freeze({
  model: 'executor.model', effort: 'executor.thinking', thinking: 'executor.thinking',
  executor: 'executor.type', provider: 'executor.provider', timeout: 'executor.timeoutSeconds',
  'executor.type': 'executor.type', 'executor.model': 'executor.model', 'executor.provider': 'executor.provider',
  'executor.thinking': 'executor.thinking', 'executor.timeoutSeconds': 'executor.timeoutSeconds',
  'executor.apiFallback': 'executor.apiFallback',
  'validation.timeoutSeconds': 'validation.timeoutSeconds',
  routing: 'routing.mode', 'routing.mode': 'routing.mode',
  'routing.maxSwitches': 'routing.maxSwitches',
  'routing.antigravity': 'routing.antigravity', 'antigravity-en-ruta': 'routing.antigravity',
  'revision-cruzada': 'policy.crossReview', 'policy.crossReview': 'policy.crossReview',
  revisor: 'policy.crossReviewer', 'policy.crossReviewer': 'policy.crossReviewer',
});

export function canonicalSetting(key) { return SETTING_ALIASES[key] || null; }

const effortAliases = new Map([
  ['bajo', 'low'], ['medio', 'medium'], ['alto', 'high'], ['extremo', 'xhigh'],
  ['maximo', 'max'], ['máximo', 'max'], ['ninguno', 'none'], ['none', 'none'],
  ['low', 'low'], ['medium', 'medium'], ['high', 'high'], ['xhigh', 'xhigh'], ['max', 'max'],
]);

export function parseSettingValue(key, value) {
  if (typeof value !== 'string') throw new Error('El valor debe ser texto.');
  if (/^(default|defecto)$/i.test(value.trim())) return { unset: true };
  const canonical = canonicalSetting(key) || key;
  if (canonical === 'executor.timeoutSeconds' || canonical === 'validation.timeoutSeconds') {
    if (!/^\d+(?:\.\d+)?$/.test(value) || !(Number(value) > 0)) throw new Error(`${canonical} debe ser un número positivo.`);
    return { value: Number(value) };
  }
  if (canonical === 'executor.apiFallback') {
    if (!/^(true|false)$/i.test(value.trim())) throw new Error('executor.apiFallback debe ser true o false.');
    return { value: value.trim().toLowerCase() === 'true' };
  }
  if (canonical === 'routing.antigravity') {
    if (!/^(true|false)$/i.test(value.trim())) throw new Error('routing.antigravity debe ser true o false.');
    return { value: value.trim().toLowerCase() === 'true' };
  }
  if (canonical === 'routing.mode') {
    const normalized = value.trim().toLocaleLowerCase('es');
    if (['off', 'no', 'desactivado'].includes(normalized)) return { value: 'off' };
    if (['auto', 'automatico', 'automático'].includes(normalized)) return { value: 'auto' };
    throw new Error('routing.mode debe ser off o auto.');
  }
  if (canonical === 'policy.crossReview') {
    const normalized = value.trim().toLocaleLowerCase('es');
    if (['off', 'no', 'desactivado'].includes(normalized)) return { value: 'off' };
    if (['selective', 'selectiva'].includes(normalized)) return { value: 'selective' };
    if (['always', 'siempre'].includes(normalized)) return { value: 'always' };
    throw new Error('policy.crossReview debe ser off, selective o always.');
  }
  if (canonical === 'policy.crossReviewer') {
    const normalized = value.trim();
    if (!/^(antigravity|claude)(:\S+)?$/.test(normalized)) throw new Error('policy.crossReviewer debe ser antigravity, antigravity:<modelo>, claude o claude:<modelo>.');
    return { value: normalized };
  }
  if (canonical === 'routing.maxSwitches') {
    const normalized = value.trim();
    if (!/^\d+$/.test(normalized) || Number(normalized) > 20) throw new Error('routing.maxSwitches debe ser un entero entre 0 y 20.');
    return { value: Number(normalized) };
  }
  if (canonical === 'executor.thinking') {
    const normalized = value.trim().toLocaleLowerCase('es');
    const result = effortAliases.get(normalized);
    if (!result) throw new Error('El esfuerzo debe ser low, medium, high, xhigh, max o none.');
    return { value: result };
  }
  if (['executor.type', 'executor.model', 'executor.provider'].includes(canonical)) {
    if (!value.trim()) throw new Error(`${canonical} no puede estar vacío.`);
    return { value: value.trim() };
  }
  throw new Error(`Opción no ajustable: ${key}`);
}
