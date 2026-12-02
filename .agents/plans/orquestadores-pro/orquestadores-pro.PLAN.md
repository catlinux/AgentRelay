# Orquestadores Pro: OpenCode ejecuta, el otro orquestador solo a petición

Decidido por el usuario el 2026-12-02. Sustituye al enrutado automático como modo de trabajo diario.

## Modelo de trabajo

- **Dos orquestadores de pago:** Claude Code (Claude Pro) y Antigravity (Google AI Pro; Claude Sonnet 5.5 verificado con `agy`, id `claude-sonnet-5-5`).
- **Ejecutor por defecto: OpenCode** (DeepSeek Flash). El orquestador con el que habla el usuario orquesta y delega ahí. **Nunca salta solo al otro orquestador.**
- **Delegar puntualmente al otro, si el usuario lo pide en lenguaje natural** («dile a Gemini que haga X», «que Claude haga Y»): el otro actúa como **ejecutor de esa tarea**, con edición, y con el ciclo de siempre (pruebas, informe, revisión del que la pidió).
- **Auditoría del trabajo del otro, también en lenguaje natural** («quiero que Gemini revise que el código esté bien»). **Sin orden `auditar`**: el orquestador sabe qué hacer por sus instrucciones y usa `agentrelay consulta` (solo lectura, copia temporal).
- El enrutado automático (Luna → Gemini → Sonnet 5.5 → pago) queda en el código, apagado (`routing.mode: off`, que ya es el valor por defecto). No se borra.

Todo va a «Sin publicar» del CHANGELOG: no subir la versión sin permiso (AGENTS.md).

## Pasos

- [x] **0. Configuración del usuario** (la hace la sesión, 2 órdenes): `agentrelay set routing off` (hoy `routing.mode = "auto"` en `~/.agentrelay/config.json`) y `agentrelay orden plan pro`. El ejecutor del proyecto ya es OpenCode (`agentrelay.config.json`). Comprobar con `agentrelay config`.
- [x] **1. Campo `executor` en la tarea.** Hoy la tarea admite `model` y `effort` pero no el tipo de ejecutor. Añadir `executor` (`opencode` | `antigravity` | `claude` | `codex`, opcional) en `src/task.js` (normalizar y validar; mismo estilo que `model`); en `src/orchestrator.js` (alrededor de las líneas 103 y 674) una tarea con `executor` usa ese tipo con los valores de `EXECUTOR_DEFAULTS` de `src/config.js` (más `model`/`effort` de la tarea) y **no pasa por el enrutado**; informe e `list` muestran el ejecutor usado. Ejecutor: AgentRelay, esfuerzo medio. Tests en `test/task.test.js` y del orquestador. Hecho cuando: una tarea con `"executor": "antigravity"` se ejecuta con `agy` aunque la configuración diga OpenCode.
- [x] **2. Ejecutor `claude` con escritura** (`src/executors/claude.js`, registrado en `src/executors/index.js`, `EXECUTOR_DEFAULTS` y el catálogo si procede). Contrato como los demás (`name`, `run`, `version`, `authStatus`): reutilizar `resolverClaude` de `src/consulta.js` para encontrar el binario y el formato de `claude -p … --output-format json`; modo `--permission-mode acceptEdits` (puede editar, no ejecutar órdenes salvo las permitidas con `--allowedTools`, p. ej. las de validación del proyecto); `AGENTRELAY_EXECUTOR=1` en el entorno para que el hook no responda; prompt por archivo como `consulta.js` (límite de línea de órdenes de Windows); informe estructurado y tokens/coste como el resto. Antigravity NO pide permisos de shell en `agy -p` (se deniegan); tenerlo en cuenta al diseñar el ejecutor Claude: documentar qué puede y no puede ejecutar. Ejecutor: AgentRelay, esfuerzo alto (diseño de permisos: revisarlo yo después). Hecho cuando: una tarea con `"executor": "claude"` edita un archivo en una copia de prueba y el informe sale bien; tests con `run` simulado.
- [x] **3. `consulta --diff <qué>`** (auditoría en solo lectura sin que el consultado ejecute `git`: `agy` en modo sin interfaz deniega las órdenes de terminal y devuelve vacío). `--diff` acepta un commit, un rango `A..B`, `pendiente` (cambios sin commitear) o un id de ejecución; AgentRelay mete ese diff en el prompt (recortado a `report.maxDiffChars`) usando `promptRevision` de `src/revision-cruzada.js`, y muestra el veredicto (`ok`/`dudas`/`rechazar`, problemas, riesgos) además del texto. Archivos: `src/cli.js`, `src/consulta.js`, `src/help.js`, tests. Ejecutor: AgentRelay, esfuerzo medio. Hecho cuando: `agentrelay consulta antigravity --diff HEAD~1..HEAD "audita esto"` devuelve veredicto sin tocar el repo.
- [x] **4. Instrucciones de los orquestadores** (lo hace la sesión; es texto y diseño): en `GLOBAL_BLOCK`, `GLOBAL_BLOCK_ANTIGRAVITY` y `PROJECT_BLOCK` de `src/instructions.js`, y en `assets/antigravity/agentrelay/SKILL.md`: (a) por defecto delega a OpenCode y no pases al otro orquestador por tu cuenta; (b) si el usuario pide que el otro haga un trabajo concreto, lanza una tarea con `executor` = el otro (`claude` desde Antigravity, `antigravity` desde Claude) y revísala tú; (c) si pide que el otro audite o revise algo, usa `agentrelay consulta <otro> --diff <qué> "<petición del usuario>"` y cuéntale el veredicto; (d) el usuario habla en lenguaje natural, no hay órdenes que aprender. Después `node bin/agentrelay.js init --yes` en este repo y `agentrelay setup --antigravity` para refrescar `~/.gemini/config`. Tests de `test/instructions.test.js`.
- [ ] **5. Documentación** (un archivo por encargo): `docs/FUNCIONAMIENTO.md` (esquema nuevo: ejecutor por defecto, delegación puntual, auditoría; el enrutado pasa a «opcional»), `docs/DISENO.md`, `docs/COMANDOS.md` (`consulta --diff`, campo `executor` si hay sección de tareas), `docs/MANUAL.md`, `docs/GUIA.md`, `README.md` y `README.en.md`, `CHANGELOG.md` («Sin publicar»), `TODO.md`.
- [ ] **6. Pruebas reales** (la sesión): (a) con Claude, «dile a Gemini que cambie X» → tarea con `executor: antigravity` revisada por Claude; (b) lo inverso desde Antigravity hacia Claude (necesita una sesión de Antigravity abierta; comprobar de paso que el hook `SessionStart` inyecta el relevo); (c) auditoría en ambos sentidos con `consulta --diff`; (d) `crossReview` queda en `off`.
- [ ] **7. Fuera del repo (permiso aparte):** repo `dotclaude` (`CLAUDE.base.md` con su copia del bloque, generar `~/.gemini/config/GEMINI.md`), `sincronizar.sh`, push y `agentrelay update`.

## Decisiones del paso 2 (hecho el 2026-12-02, probado en real)

- `claude -p … --output-format json --permission-mode acceptEdits --permission-prompts none --no-session-persistence --allowedTools … --append-system-prompt <rol de ejecutor>`. Lo que no está permitido se deniega sin preguntar.
- Permitido: Read, Edit, Write, Glob, Grep, `git status|diff|log|show` y los comandos de validación de la tarea (Bash y PowerShell). Sin red, commits ni `agentrelay`. Las reglas `ask` de `~/.claude/settings.json` (push, reset, clean…) también deniegan.
- Ni `--dangerously-skip-permissions` ni `--bare` (este último solo admite clave de API, no la suscripción).
- Sin coste en el informe (`total_cost_usd` es equivalente de API; se usa la suscripción). Tokens de entrada = `input_tokens` + `cache_creation_input_tokens`.

## Riesgos y decisiones abiertas

- **Seguridad del ejecutor `claude`:** edita el árbol del usuario igual que los demás ejecutores; la protección es la de siempre (repo limpio, `doNotModify`, revisión del orquestador). Si hace falta ejecutar pruebas, `--allowedTools` limitado, nunca `--dangerously-skip-permissions`.
- **Cuota:** delegar al otro gasta su cuota de suscripción, no la de OpenCode; el informe debe mostrar qué ejecutor se usó.
- **Turno:** delegar al otro como ejecutor no cambia el turno de orquestador (el ejecutor no orquesta).
