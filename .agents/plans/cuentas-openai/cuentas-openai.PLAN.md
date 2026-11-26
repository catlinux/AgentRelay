# Varias cuentas de OpenAI (ChatGPT en Codex) — PLAN

Hasta tres cuentas personales de ChatGPT, mostradas como «OpenAI 1/2/3», con estado de cuota por cuenta, selección automática y bloque en `agentrelay status`. Sustituye el punto «Rotar entre varias cuentas gratuitas de Luna» de `TODO.md`.

## Decisiones tomadas (usuario, 2026-11-26)

- **Selección:** siempre la primera disponible (1 → 2 → 3). Solo con las tres agotadas se sigue con el resto del orden de enrutado; fuera del enrutado, el respaldo de API de pago solo entra entonces.
- **Alcance:** solo cuentas de ChatGPT (suscripción con ventanas de uso). Un único perfil de API (`~/.agentrelay/codex-api`), sin rotar claves de API (la cláusula 3.3(i) del Services Agreement es la más cercana a prohibirlo).
- **Una cuenta agotada no se vuelve a probar hasta su fecha de renovación.** Ni tareas ni comprobaciones antes de `hasta`. Al llegar `hasta`, se comprueba gratis con `readRateLimits` antes de darle una tarea; si sigue agotada, se guarda la nueva fecha del servidor.
- **`status`** muestra solo el registro guardado (`quota.json`), sin consultas en directo. La consulta en directo queda en `agentrelay cuota`.
- **Versión:** no se publica. Todo va a `## [Sin publicar]` de `CHANGELOG.md` y no se toca `package.json`.
- Las fechas solo salen de datos reales (servidor o texto del error). Sin fecha real se dice «sin fecha de recuperación conocida» y la hora de la próxima comprobación.

## Contexto técnico (leer antes de empezar)

- `src/cuentas.js`: carpetas de cuenta (`principal` = `~/.codex`; extra = `~/.agentrelay/cuentas/luna/cuenta-N`), `CODEX_HOME`, `quotaIdCuenta` (`codex:chatgpt`, `codex:chatgpt@cuenta-N`). Las claves de quota-state se conservan: no hay migración de datos.
- `src/cuentas-opencode.js`: patrón de rotación ya conectado al orquestador (`prepararCuenta`/`rotarCuenta`, evento `account_switch`, `state.accountSwitches`).
- `src/executors/codex.js`: `run` lee la cuenta activa global (línea ~256) y cae a la API al agotarse; `readRateLimits` devuelve `windows[{usedPercent, windowMinutes, resetAt}]` sin gastar cuota.
- `src/quota-state.js`: registro `exhausted[id] = {at, until, reason, resetKnown, fuente, strikes}` (tras el paso 1; los registros antiguos llevan `source`).
- `src/router.js`: una sola entrada de ChatGPT con `quotaIdCuenta('luna')` de la activa.
- Numeración: OpenAI 1 = principal (comparte sesión con la extensión de Codex de VS Code), OpenAI 2 = `cuenta-2`, OpenAI 3 = `cuenta-3`. Máximo 3 (constante del adaptador).
- **Al delegar con `--allow-dirty`:** no pongas en `doNotModify` archivos con cambios sin commit: la comprobación de alcance los cuenta como modificados por el ejecutor y este puede revertirlos (pasó en el paso 1). Mejor, delega con el árbol limpio.

## Pasos

### Paso 0 — Prueba real previa (usuario) · [x] (2026-11-26, ejecución 20261126-212943-c87a)

Probado en Windows con dos cuentas: `cuota` muestra correos y cuotas distintos; con la 1 agotada, los tres intentos usaron OpenAI 2 (su cuota bajó) y la 1 quedó registrada con la fecha del servidor. Una tercera cuenta quedó creada sin sesión (OpenAI limita las activaciones seguidas). Sin probar: agotamiento en plena tarea y sesión caducada.

Con una segunda cuenta de ChatGPT: `agentrelay cuenta nueva openai`, `agentrelay cuota` y una tarea corta con esa cuenta activa. Terminado: `cuota` muestra correos y cuotas distintos y la tarea gasta de la cuenta 2. Si `CODEX_HOME` no aísla la sesión, parar y anotarlo aquí.

### Paso 1 — Interfaz de identidades y estado de cuota · [x] (2026-11-26, ejecuciones 20261126-190956-f238 y 20261126-194356-b8fc)
- Ejecutor: AgentRelay, esfuerzo medio, en dos tareas (1a quota-state, 1b identidades); revisión de la sesión.
- Archivos: `src/identidades.js` (nuevo), `src/cuentas.js`, `src/quota-state.js`, `src/executors/common.js`, tests nuevos en `test/`.
- Contenido:
  - `identidades.js`: adaptadores `openai` (de `cuentas.js`) y `opencode` (de `cuentas-opencode.js`) con `listar() → [{id, n, etiqueta}]`, `entorno(id)`, `quotaId(id)`, `leerLimites(id)` (opcional; `openai` con `readRateLimits`), y `estadoCuentas(proveedor, ctx)` solo con el registro guardado.
  - `quota-state.js`: se conservan `at` (momento del agotamiento) y `until` para no romper a los lectores; nuevo `fuente` ∈ `servidor | error | estimacion | credencial` (opción `resetAt` de `markQuotaExhausted` para `servidor`); los registros antiguos con `source`/`resetKnown` se siguen leyendo; tope de 35 días; escritura atómica; `markCredentialInvalid` (sin `until`, no caduca sola, la borra `markQuotaAvailable`); `fechaDeRenovacion(windows)`.
  - `parseQuotaReset`: opción `maxDelayMs` (por defecto sigue en 14 días para los demás llamadores; quota-state pasa 35).
  - `cuentas.js`: `MAX_CUENTAS = { luna: 3 }`; `crearCuenta` rechaza la cuarta.
- Terminado: `npm test` en verde salvo el fallo conocido de `alternatives` en Windows.
- CHANGELOG (Sin publicar, Cambiado): estado de cuota por cuenta con el origen de la fecha.

### Paso 2 — Selección y rotación en el orquestador · [x] (2026-11-26, sesión; tests en `test/cuentas-openai.test.js`)

Hecho así: `prepararCuenta`/`rotarCuenta` de `src/identidades.js` despachan por tipo de ejecutor (OpenCode sigue con su rueda circular); el orquestador guarda `accountId` en cada intento y lo pasa al rotar; `codex.run` no pasa a la API mientras `hayOtraCuentaConCuota` (`src/cuentas.js`) y marca con `marcarCuentaAgotada` (fecha del servidor). Con una sola cuenta no cambia nada. La entrada del router lleva `cuentas`/`quotaIds` solo con dos o más cuentas; `switchRoute` no la vuelve a marcar. Pendiente para el paso 5: `orden.js` aún muestra el estado de la entrada con el `quotaId` de la cuenta activa.

- Ejecutor: sesión propia, Opus, esfuerzo medio.
- Archivos: `src/orchestrator.js`, `src/executors/codex.js`, `src/router.js`, `src/cuentas-opencode.js`.
- Contenido:
  - `prepararCuenta` genérico vía identidades; para `openai` elige la primera cuenta disponible y la pasa en `executor.account`; `codex.run` usa `executor.account` (si falta, la activa). No escribir la cuenta activa global en cada intento.
  - Disponible = sin registro, o `hasta` vencido y `leerLimites` confirma cuota. Agotada: no se le hace ninguna llamada.
  - Error de cuota: `leerLimites` de esa cuenta → `fechaDeRenovacion` → `markQuotaExhausted({ resetAt })` (`servidor`); si no, texto del error (`error`); si no, `estimacion` (espera 10/30/60 min, con comprobación gratuita al vencer). Marcar y rotar con `account_switch`.
  - Entrada de ChatGPT del router disponible si lo está alguna cuenta (`entry.quotaIds` o equivalente en `pickEntry`).
  - `codex.run` fuera del enrutado: la API de pago solo con todas las cuentas agotadas. Quitar su tope propio de 14 días (línea ~335).
  - 429 pasajero: reintento en la misma cuenta (como ahora, `retryPlan`).
- Terminado: `npm test` en verde; tests de 1→2→3, de no llamar a una agotada antes de `hasta`, de las tres agotadas → siguiente entrada, y de la API solo al final.
- CHANGELOG (Añadido): rotación automática entre hasta tres cuentas de ChatGPT.

### Paso 3 — Credenciales caducadas · [x] (2026-11-26, ejecuciones 20261126-201136-c1d9, 20261126-201525-89a9 y 20261126-202313-1340)

Hecho así: textos reales de Codex (sacados de su binario) e «Invalid credential» en `classifyExecutorError`; `identidades.invalidarCuenta` marca solo con 2+ cuentas; el orquestador exige que el patrón esté en `result.error` y que no sea el respaldo por API; `preflight` y `entryUsable` admiten cualquier cuenta con sesión; `cuenta openai <n>` y `login` borran la marca. Pendiente para el paso 5: `orden` muestra el estado de la entrada, no de cada cuenta (tampoco las credenciales de OpenCode). Sin probar con una caducidad real.
- Ejecutor: AgentRelay, esfuerzo medio.
- Archivos: `src/executors/common.js`, `src/orchestrator.js`, test.
- Contenido: reconocer sesión caducada o revocada de Codex y «Invalid credential» de OpenCode; `markCredentialInvalid`, avisar «OpenAI n: sesión caducada → agentrelay cuenta n» (en `watch` e informe) y rotar. Con una sola cuenta, avisar y dejar actuar al enrutado. Cubre el punto de OpenCode del TODO y el paso 6 de `cuentas-opencode.PLAN.md`. Tras un `login` correcto, `markQuotaAvailable` de esa cuenta.
- Terminado: `npm test` en verde con tests de los dos textos de error.
- CHANGELOG (Corregido): una credencial caducada ya no bloquea la tarea si hay otra cuenta.

### Paso 4 — Bloque de cuentas en `status` · [x] (2026-11-26, ejecución 20261126-202943-ae4f)

Hecho así: `textoEstadoCuenta(cuenta)` exportada en `src/project-state.js` (el paso 5 la reutiliza) y campo `openaiAccounts` también en `status --json`. «Codex configurado» = ejecutor `codex`, enrutado `auto` o dos o más cuentas de ChatGPT.
- Ejecutor: AgentRelay, esfuerzo bajo.
- Archivos: `src/project-state.js`, test.
- Contenido: solo registro guardado (`estadoCuentas('openai')`), sin consultas en directo. Formato `dd-mm-aaaa hh:mm`, hora local:
  - `OpenAI 1: No disponible hasta 03-12-2026 09:30` (`servidor` o `error`)
  - `OpenAI 2: No disponible; se vuelve a comprobar a las 14:20 (sin fecha de recuperación conocida)` (`estimacion`)
  - `OpenAI 3: Disponible`
  - `OpenAI 2: Sesión caducada → agentrelay cuenta openai 2` (`credencial`)
  - Con una sola cuenta, una línea «OpenAI 1». Sin Codex configurado, sin bloque.
- Terminado: test de las cuatro líneas; `ESTADO.md` (`status --write`) incluye el bloque.

### Paso 5 — `cuenta`, `orden` y `cuota` · [x] (2026-11-26, ejecuciones 20261126-204141-a091 y 20261126-204852-1ac8)

Hecho así: `orden` muestra una línea por cuenta (también con una sola) y, con dos o más, la entrada dice «disponible» si alguna lo está y «sin cuentas disponibles» si ninguna. Como las tareas usan la primera disponible, `cuenta` y `cuota` ya no muestran cuenta «en uso» (`cuenta openai <n>` inicia sesión si hace falta y sigue llamando a `activarCuenta`, que solo afecta a `login` y a las comprobaciones). Las credenciales de OpenCode en `orden` quedan en `TODO.md`. Para el paso 6: `docs/COMANDOS.md` conserva la ayuda antigua.
- Ejecutor: AgentRelay, esfuerzo bajo.
- Archivos: `src/cuenta-cmd.js`, `src/orden.js`, `src/cuota.js`, tests.
- Contenido: etiquetas «OpenAI n»; `cuenta nueva openai` muestra el error de la cuarta cuenta; `orden` muestra una línea por cuenta bajo la entrada de ChatGPT con el mismo texto de estado que `status`; `orden` y `cuota` tratan el estado `credential` (hoy esperan `until` o `nextProbe`).
- Terminado: `npm test` en verde.

### Paso 6 — Documentación · [x] (2026-11-26, ejecución 20261126-205623-8c55 y sesión)

Hecho así: `docs/MANUAL.md` delegado; en `docs/COMANDOS.md` las secciones `orden`, `cuenta` y `cuota` regeneradas desde `src/help.js`; README, GUIA y DISENO con cambios de pocas líneas en la sesión. El punto principal de `TODO.md` queda quitado; sigue allí el paso 0 (prueba con cuentas reales).

- Ejecutor: AgentRelay, esfuerzo bajo, **un archivo por tarea**: `docs/MANUAL.md`, `docs/COMANDOS.md`, `docs/DISENO.md`, `README.md`, `README.en.md`.
- Incluir: cómo añadir cuentas, qué significa cada estado y el resumen de condiciones de OpenAI (sección siguiente) como información, no como consejo legal.
- Al final (sesión): quitar el punto de `TODO.md` y completar `CHANGELOG.md`.

### Paso 7 — Resumen en la primera tarea del día · [x] (2026-11-26, ejecución 20261126-221729-2d3f, terminada por el orquestador)

Pedido por el usuario al cerrar: `src/resumen-cuentas.js` desde `cmdRun`, una vez por día y equipo (`~/.agentrelay/resumen-cuentas.json`). Consulta por terminal: `agentrelay cuenta`. **Plan cerrado**; lo pendiente de probar está en `TODO.md`.

## Condiciones de OpenAI (leídas el 2026-11-26)

- Prohibido: compartir credenciales; «circumventing any rate limits or restrictions» (Terms of Use, EU, 16-01-2026); en la API, «configure the Services to avoid Usage Limits» (Services Agreement 3.3(i)).
- Permitido: Codex CLI con la sesión de ChatGPT; Codex con clave de API propia.
- No regulado: número de cuentas por persona y cambiar entre cuentas propias al agotarse una.
- Riesgo: según cómo interprete OpenAI «restrictions», suspensión de una o de todas las cuentas. La decisión es del usuario.
