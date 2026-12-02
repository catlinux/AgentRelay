# AgentRelay — Diseño

Contexto de fondo del proyecto. Las reglas de actuación del orquestador están en `AGENTS.md`; lo pendiente, en `TODO.md`; lo hecho, en `CHANGELOG.md`. El esquema visual del sistema está en [FUNCIONAMIENTO.md](FUNCIONAMIENTO.md).

## Propósito y objetivo económico

AgentRelay reduce el consumo del modelo premium: un modelo de alta capacidad (el **orquestador**, que es con el que habla el usuario: Claude Code o Antigravity, ambos con plan Pro) planifica, revisa y decide, y un agente más barato (el **ejecutor**) escribe el código. Por defecto el ejecutor es OpenCode (modelos gratuitos y de pago de varios proveedores, DeepSeek incluido); Codex con GPT-6 Luna, Antigravity y Claude Code también pueden serlo. El orquestador interviene donde aporta valor: planificar, decidir, supervisar y resolver bloqueos. Debe ser sencillo de instalar, entender, mantener y ampliar: nada de arquitecturas innecesarias.

## Política de orquestación

Una sola política, ajustable con la sección `policy` de la configuración (código en `src/policy.js`):

- el orquestador revisa siempre (`review: "always"`; también `selective` o `on-failure`);
- hasta 2 correcciones automáticas del ejecutor antes de escalar (`maxRetries`, `autoFix`);
- autorrevisión según la complejidad de la tarea: ninguna (trivial), en el propio prompt (normal) o en una segunda pasada (compleja) (`selfReview`);
- `requireValidation` exige validaciones objetivas.

Más ahorro o más supervisión se consiguen ajustando esos valores. La revisión cruzada, opcional, añade el veredicto de un revisor de otra familia de modelos (`crossReview` y `crossReviewer`; ver «Revisión cruzada»). El ejecutor devuelve un informe estructurado (estado, resumen, archivos, pruebas, problemas, dudas, escalado) en lugar de depender de texto libre; si falta, el informe lo avisa.

## Comandos

Cada comando se llama igual en el terminal (`agentrelay <comando>`) y en el chat de Claude Code (`/ar:<comando>`), con los mismos argumentos. Los archivos de `assets/claude-commands/ar/` se generan a partir de la ayuda (`src/help.js`), una por comando, salvo `watch` (no se puede seguir en directo en el chat) y `hook` (interno).

## IA gratuitas

Las gratuitas son de cuenta, no de proveedor anónimo: Luna (Codex con la cuenta de ChatGPT) y Antigravity (`agy` con la cuenta de Google, cupos semanales para Gemini y, con plan Pro, para Claude Sonnet 5.5). Gemini CLI y los gratuitos de OpenCode Go se retiraron: el primero porque Google lo cerró para cuentas personales, los segundos por su mala calidad (con ellos se fue `agentrelay evaluar`, que los medía). `src/quota-state.js` guarda la cuota agotada en `~/.agentrelay/quota.json`, hasta la hora indicada por el error o con reintento a los 10, 30 y 60 minutos. La cuota de Luna se lee en directo de Codex (`src/cuota.js`); la de Antigravity no se puede consultar desde fuera. El cambio automático de ejecutor solo ocurre si el usuario activa `routing.mode: "auto"`.

## Enrutado

El enrutado automático es opcional y está apagado por defecto (`routing.mode: "off"`). Con `routing.mode: "auto"`, `src/router.js` ordena primero Luna con cuota gratuita, después las gratuitas de `routing.freeOrder` (por defecto solo Antigravity con Gemini; con `routing.antigravityPlan: pro` se añade Claude Sonnet 5.5, `claude-sonnet-5-5`) y por último la de pago de `routing.paidOrder` (por defecto solo DeepSeek V4.1 Flash de OpenCode Go; se cambia con `agentrelay orden pago`). Cada gratuita se prueba dos veces seguidas (con 5 s de pausa) si falla por cuota, saldo, límite de velocidad o un fallo pasajero de conexión, y a la segunda salta a la siguiente; si el error ya dice cuándo se restablece la cuota, salta sin reintentar. La IA de pago se prueba hasta tres veces (pausas de 5 y 15 s) solo ante un fallo pasajero (límite de velocidad, red, 502/503/504, saturación); un error definitivo (saldo insuficiente, credenciales, modelo inexistente) la detiene a la primera. Si la IA de pago sigue fallando, la tarea se detiene y se te pregunta qué IA usar: nunca continúa sola con otra. El mensaje de parada pide al orquestador preguntar al usuario qué IA usar.
`src/orchestrator.js` puede cambiar de entrada a mitad de tarea sin consumir reintentos, hasta `routing.maxSwitches` cambios.
Credenciales o un modelo no disponible también hacen pasar a la siguiente entrada, solo para esa ejecución.
Cada tarea nueva vuelve a probar las entradas gratuitas desde el principio.
El aviso de privacidad solo informa; no altera el orden.
Antes de cambiar de proveedor se agotan sus cuentas (`src/identidades.js`): en ChatGPT, hasta tres, siempre la primera disponible (1 → 2 → 3), sin consultar una agotada hasta su fecha de recuperación y con un único perfil de API, porque rotar claves de API es lo que las condiciones de OpenAI más se acercan a prohibir; en OpenCode, las credenciales de la integración en orden circular. `status` y `orden` leen solo el registro guardado; el resumen de la primera tarea del día (`src/resumen-cuentas.js`) sí consulta las que constan disponibles, porque «sin registro» no significa que les quede; las fechas salen del servidor o del error y, si no las hay, se indica que la espera es estimada.

## Varios orquestadores

Claude Code y Antigravity pueden ser orquestadores y cada uno orquesta en su propia sesión; delega por defecto en el ejecutor configurado (OpenCode) y no pasa al otro por su cuenta. `src/orquestador.js` los detecta (`ANTIGRAVITY_AGENT` → antigravity, `CLAUDECODE=1` → claude-code, si no terminal, y `AGENTRELAY_ORQUESTADOR` manda sobre ambas). Se coordinan con archivos en `.agentrelay/`: `turno.json` (quién trabaja; `run` y `review` se niegan si el otro tiene el turno con actividad en las últimas 2 h, y `agentrelay turno tomar` lo quita), `notas.jsonl` (`agentrelay nota`) y `runs/` (cada ejecución guarda qué orquestador la lanzó y quién la revisó).
Un hook `SessionStart` (Claude Code y Antigravity, `agentrelay hook --antigravity`) inyecta al abrir sesión el turno, las notas y lo pendiente; no responde con `AGENTRELAY_EXECUTOR=1`. `agentrelay setup --antigravity` prepara `~/.gemini/config` (GEMINI.md, skill agentrelay y hooks; código en `src/antigravity-setup.js`).
Si el usuario pide en lenguaje natural que el otro haga un trabajo concreto («dile a Gemini que haga X»), el orquestador lanza una tarea con el campo `executor` (`antigravity` o `claude`) y la revisa él; ese ejecutor solo se usa en esa tarea y sin enrutado. Claude Code como ejecutor usa la suscripción (sin coste de API) y solo edita y lee, consulta git y ejecuta las validaciones permitidas.
`agentrelay consulta <antigravity|claude>` (`src/consulta.js`) pregunta al otro orquestador en solo lectura sobre una copia temporal del repositorio (`src/copia-temporal.js`, worktree desacoplado en el directorio temporal del sistema que se borra siempre); con `--diff <pendiente|id-ejecución|commit|A..B>` audita un diff que recibe en el prompt, sin tocar el árbol real, y muestra su veredicto además del texto.

## Revisión cruzada

Opcional (`src/revision-cruzada.js`): `policy.crossReview` vale off (por defecto), selective (tarea compleja o de 5 archivos o más) o always, y `policy.crossReviewer` elige antigravity o claude, con modelo opcional y antigravity por defecto; se cambian con `agentrelay set revision-cruzada <off|selective|always>` y `agentrelay set revisor`.
El revisor es de otra familia de modelos que el ejecutor (si coinciden, cambia al otro), trabaja en la copia temporal con el diff y devuelve un veredicto JSON ok|dudas|rechazar con problemas y riesgos que sale en el informe y en watch; `rechazar` reabre una tarea aceptada y, si el revisor falla, se anota y la tarea sigue.

## Configuración, plataformas y versiones

- **Configuración:** se cambia sin tocar el motor (ejecutor, modelo, esfuerzo, política, reintentos, tiempos, validaciones). Dos archivos con comentarios: `~/.agentrelay/config.json` (personal y perfiles) y `agentrelay.config.json` (proyecto, tiene prioridad).
- **Plataformas:** Windows, Linux y macOS; las diferencias se aíslan en una capa pequeña (`src/platform.js`, `src/proc.js`). macOS sin probar.
- **Compatibilidad futura:** las interfaces permiten adaptadores para otros agentes y proveedores; no se implementan hasta que hagan falta.
- **Versionado:** Semantic Versioning. Una versión nueva se acuerda con el usuario. Repositorio: `catlinux/AgentRelay`.
- **Costes:** se registran agente, modelo, intentos, duración y coste solo cuando el proveedor los informa; nunca se inventan.

## Regla de oro

El usuario dice qué quiere hacer y AgentRelay determina de forma eficiente quién debe hacerlo. El usuario no debería decidir a mano, tarea a tarea, qué modelo usar.
