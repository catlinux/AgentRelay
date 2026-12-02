# Estudio: Google AI Pro + Antigravity junto a Claude Code en AgentRelay

Fecha: 2026-12-02. Datos de la web consultados ese día; Google cambia planes y condiciones a menudo (tres cambios en noviembre), así que revisa las fuentes antes de pagar.

## 1. Veredicto corto

- **Útil:** sí, sobre todo por dos cosas: una **segunda ventana de Claude Opus/Sonnet 5.5** (dentro de Antigravity, con cupo de Google, no de Anthropic) para cuando se agota la de Claude Code, y una **revisión cruzada** con otra familia de modelos (Gemini 3.1 Pro), que se equivoca en cosas distintas.
- **Rentable:** solo si hoy te quedas sin cupo de Claude Code con frecuencia o aceptas pagar ~20 $/mes por la revisión cruzada. Google **no publica cifras** de cupo, así que no se puede calcular el coste por tarea antes de probarlo.
- **Recomendación:** un mes de **Pro de pago mensual** (la prueba gratuita **no incluye Claude**), sin plan anual, con los pasos 0-2 de este estudio hechos, y decidir con los datos del registro de AgentRelay (criterio en el apartado 6).

## 2. Hechos comprobados

| Hecho | Fuente |
|---|---|
| Google AI Pro: 19,99 $/mes en EE. UU. (precio en euros sin verificar); Ultra 5x 99,99 $ y 20x 199,99 $ | quotum.app, sessionwatcher.com |
| Pro: cupo que se renueva **cada 5 h hasta un tope semanal**; el gratuito solo semanal | quotum.app, deepseekartifacts.com |
| Dos cupos separados: **Gemini** y **Claude/GPT**; agotar uno no bloquea el otro. Sin cifras publicadas | quotum.app |
| Claude **Opus 5.5 y Sonnet 5.5** solo en **Pro de pago (no prueba)** y Ultra | foro de Google, enjoy.dev (act. 1-dic) |
| Desde el **30-nov-2026** el plan gratuito **ya no tiene Claude** (Sonnet/Opus 4.6 retirados); el gratuito queda con Gemini | enjoy.dev (act. 1-dic) |
| Condiciones nuevas (30-nov/1-dic): **llamar a `agy -p` sin modificar desde otro harness, como herramienta o subagente, está permitido**. Prohibido usar sus tokens OAuth en software de terceros o usarlo como proxy de modelo | FAQ oficial antigravity.google/docs/faq |
| Antigravity carga `AGENTS.md` o `GEMINI.md` del proyecto, `.agents/rules/*.md` y reglas globales en `~/.gemini` | antigravity.google/docs/rules (orden de prioridad entre `GEMINI.md` y `AGENTS.md`: fuentes contradictorias) |
| Google anunció un «primer paso» el 2-dic para usar el plan en otros harness; sin detalles | enjoy.dev (rumor, no confirmado) |

**Sin verificar** (hay que comprobarlo con la cuenta): cifras de cupo; si Antigravity entrena con los prompts en Pro de pago (AgentRelay hoy marca `trainsOnData: true`); si Antigravity tiene hooks como los de Claude Code; ruta exacta de los workflows globales.

## 3. Qué tiene ya AgentRelay

- `src/executors/antigravity.js`: ejecutor `agy -p … --output-format json`, sin modificar el binario → **cumple las condiciones nuevas**.
- Cupos por grupo (`quotaGroup`: `claude` o `gemini`) y registro de agotamiento en `~/.agentrelay/quota.json`.
- Enrutado: Luna → `routing.freeOrder` (`antigravity:auto`, `antigravity:claude-sonnet-4-6`) → pago.
- El bloque de proyecto va en `AGENTS.md`, que Antigravity **ya lee**. El estado compartido está en archivos (`.agentrelay/ESTADO.md`, `TODO.md`, ejecuciones en `.agentrelay/`), no en la conversación: es lo que permite cambiar de orquestador sin perder el hilo.

**Problema actual, independiente de la compra:** `antigravity:claude-sonnet-4-6` está en el orden por defecto y ese modelo ya no existe (30-nov). Hoy esa entrada falla siempre y gasta los dos intentos antes de saltar.

## 4. Propuesta: tres modos, de menor a mayor esfuerzo

### Modo A — Antigravity Pro como ejecutor fuerte (casi gratis de implementar)

Con Pro, `agy` da acceso a Gemini 3.1 Pro y Claude Opus/Sonnet 5.5 en cupo de Google. Encaja en lo que ya hay:

- Orden propuesto con Pro: Luna → `antigravity:auto` (Gemini) → `antigravity:claude-sonnet-5-5` → pago.
- Tareas difíciles: `effort: high` + `model: claude-opus-5-5` en la propia tarea (ya se admite `model` por tarea).
- Solo cambia la etiqueta: con Pro no es «gratuito», es «incluido en tu plan». No hace falta un nivel nuevo en el router: basta con la etiqueta.

### Modo B — Revisión cruzada (el que más valor añade)

Tras terminar el ejecutor y antes de que revise el orquestador, otro modelo de **otra familia** revisa el diff **en solo lectura** y deja un dictamen estructurado en el informe. Claude Code (o quien orqueste) sigue decidiendo.

- Configuración: `policy.crossReview: "off" | "selective" | "always"` y `policy.crossReviewer: "antigravity:gemini-3.1-pro"` (o `codex:…`). `selective` = tareas `complex` o diff grande.
- Regla: el revisor nunca es de la misma familia que el ejecutor (Luna → Gemini; Claude vía agy → Gemini; Gemini → Luna).
- **Seguridad:** `agy` trabaja sin sandbox y con `--dangerously-skip-permissions`. Por eso el revisor no se lanza en el repo del usuario sino en un `git worktree add --detach` temporal en `~/.agentrelay/tmp/<id>` con el resultado de la tarea; se descarta al terminar (no crea ramas). Si el revisor cambia archivos, se ignora y se avisa.
- Salida: JSON `{ veredicto: ok|dudas|rechazar, problemas: [...], riesgos: [...] }` en el informe y en `agentrelay show`.
- Coste: una llamada más por tarea revisada, del cupo Gemini (separado del de Claude).
- Al revés también vale: si Antigravity orquesta y el ejecutor es Gemini, Luna hace la revisión cruzada.

### Modo C — Antigravity como orquestador alternativo

Para cuando se agota la ventana de Claude Code (o para tareas de mucho contexto donde Gemini rinde bien): abres Antigravity (IDE o `agy` interactivo) en el mismo repo y continúa donde lo dejó Claude.

Qué hace falta:

1. `agentrelay setup --orquestador antigravity`: instala el bloque global (`GLOBAL_BLOCK`) en `~/.gemini/GEMINI.md` entre las marcas de siempre, y los comandos `/ar:*` como workflows/skills de Antigravity (ruta por verificar). El triaje del bloque global habla de `/model` y Haiku/Sonnet/Opus: hay que hacer una variante neutral (“modelo ligero / normal / potente”).
2. El bloque de proyecto ya está en `AGENTS.md`: **no** crear `GEMINI.md` en los proyectos (podría tapar `AGENTS.md`).
3. Relevo entre orquestadores: `agentrelay status --write` ya genera `ESTADO.md`; añadir una línea «último orquestador» y las ejecuciones en `awaiting_review`. El protocolo para ambos: al empezar, leer `ESTADO.md`; antes de ceder, dejarlo escrito.
4. Reglas globales del usuario: Antigravity no lee `~/.claude/CLAUDE.md`. El repo `dotclaude` tendría que generar también `~/.gemini/GEMINI.md` desde `CLAUDE.base.md` (otro repo: necesita permiso aparte).
5. El hook de Claude Code (`agentrelay hook`, recordatorio de delegar al editar) no tiene equivalente conocido en Antigravity: ahí la disciplina depende solo del texto.

### Coordinación entre los dos orquestadores

El usuario habla con cualquiera de los dos, cada uno en su ventana y sobre la misma carpeta. Ninguno lee la conversación del otro: todo lo que comparten está en archivos. Hoy AgentRelay no registra qué orquestador lanzó cada tarea ni el porqué de sus decisiones (comprobado en `src/`).

- **Autor de cada tarea:** `agentrelay run` guarda `orchestrator` en la ejecución (Claude Code se detecta por su variable de entorno; Antigravity, por la suya si existe, o con `--orquestador gemini`). `list` y `show` lo muestran.
- **Registro de decisiones:** `agentrelay nota "<texto>"` añade una entrada con fecha y autor a `.agentrelay/notas.jsonl`; `status --write` incluye las últimas N en `ESTADO.md` («Registro de orquestadores»).
- **Turno:** `.agentrelay/turno` (quién y desde cuándo). Si otro orquestador lanza `run` con el turno ajeno y reciente, aviso y `agentrelay turno tomar`. Dos orquestadores a la vez en el mismo árbol se pisan; el paralelo real son los worktrees separados de «Más adelante».
- **Consulta al otro:** `agentrelay consulta gemini "<pregunta>"` lanza `agy -p` en solo lectura sobre un worktree temporal y devuelve la respuesta (permitido por las condiciones nuevas de Google). Al revés (`claude -p` desde Antigravity con la suscripción de Anthropic): sin verificar si las condiciones de Anthropic lo admiten; no implementar hasta comprobarlo.
- **Protocolo en el bloque de proyecto:** al empezar, `agentrelay status`; antes de ceder o tras una decisión, `agentrelay nota`.
- **Límites:** nada de esto va en los commits (las reglas globales prohíben atribución a IA); `.agentrelay/` está en `.gitignore`, así que el registro es por equipo y no se comparte entre el PC y Debian.

**No recomendado:** que Antigravity orqueste a Claude Code como ejecutor (`claude -p`) gastando el plan de Anthropic. Mezcla los dos cupos caros y no ahorra nada; para eso ya están Luna y DeepSeek.

## 5. Rentabilidad

| Escenario | ¿Compensa Pro (~20 $/mes)? |
|---|---|
| Rara vez agotas la ventana de Claude Code | **No**: Luna y Antigravity gratuito (Gemini) cubren los ejecutores |
| Agotas la ventana de Claude Code varias veces por semana | **Sí, probablemente**: Opus 5.5 en Antigravity como orquestador o ejecutor fuerte por 20 $, frente a subir de plan en Anthropic (la diferencia entre planes de Claude es bastante mayor; confirma tu plan y precio actuales) |
| Quieres más calidad en tareas críticas | **Sí**, por la revisión cruzada, aunque no agotes cupos |
| Esperas sustituir Claude Code | **No**: cupos sin cifras, condiciones inestables, sin hooks; como complemento sí |

Riesgos: Google puede volver a cambiar cupos o modelos (ya quitó Claude del gratuito con semanas de aviso); el cupo no se puede consultar fuera de `agy` (AgentRelay solo ve el agotamiento por el error); privacidad de los prompts por confirmar; `agy` sin sandbox.

Extra que trae el plan (fuera de AgentRelay): Gemini en las apps de Google y almacenamiento de Google One; valóralo si ya lo pagarías.

## 6. Cómo decidir tras un mes

Con `agentrelay list` y los informes, contar: tareas que acabó Antigravity con Claude 5.5 y con Gemini Pro; veces que se agotó cada cupo (`~/.agentrelay/quota.json`); problemas reales detectados por la revisión cruzada que Claude no vio; horas que pudiste seguir con Antigravity como orquestador sin esperar a la ventana de Claude. Si en 4 semanas la revisión cruzada no detecta ningún problema relevante y no has necesitado el relevo de orquestador más de 2-3 veces, cancela.

## 7. Plan de trabajo

Versión: en este repo no se sube sin permiso; todo va a «Sin publicar» del `CHANGELOG.md` hasta que acuerdes la versión (propuesta: 0.3.0, menor, por funcionalidad nueva compatible).

| Paso | Qué | Archivos | Terminado cuando | Ejecutor | ¿Necesita Pro? |
|---|---|---|---|---|---|
| 0 | Quitar `antigravity:claude-sonnet-4-6` del orden por defecto (queda `["antigravity:auto"]`), de `alternatives.js` y de la documentación; aviso en `doctor` si la configuración del usuario aún la tiene. CHANGELOG: Corregido | `src/config.js` (DEFAULT_CONFIG), `src/alternatives.js`, `src/help.js` (y regenerar `/ar:`), `docs/GUIA.md`, `docs/MANUAL.md` (un archivo por tarea en docs) | `npm test` en verde; `agentrelay orden` no muestra Sonnet 4.6 | AgentRelay, esfuerzo bajo | No (urgente ya) |
| 1 | Comprobar a mano con la cuenta Pro: `agy models` (ids reales de Claude 5.5 y Gemini Pro), `/usage`, texto del error de cupo, ruta de workflows globales, si hay hooks | Anotar en este estudio | Datos apuntados | Tú + sesión | Sí |
| 2 | Etiqueta «incluido en tu plan» para entradas de Antigravity cuando la cuenta es Pro (configuración `executors.antigravity.plan: "free" \| "pro"`) y orden por defecto con `claude-sonnet-5-5` si es Pro | `src/router.js`, `src/config.js`, tests | Tests nuevos del orden según plan | AgentRelay, esfuerzo medio | Sí (paso 1) |
| 3 | Diseño fino de la revisión cruzada (prompt de solo lectura, formato del dictamen, worktree temporal, limpieza ante errores) | Este estudio, apartado nuevo | Diseño cerrado | Sesión Opus, esfuerzo alto | No |
| 4 | Implementar la revisión cruzada en 2-3 tareas (worktree temporal; llamada al revisor y lectura del JSON; mostrarlo en informe y `show`) | `src/orchestrator.js`, `src/policy.js`, `src/report.js`, `src/git.js`, tests | `npm test`; prueba real con una tarea | AgentRelay, esfuerzo alto | No (puede usar Luna o Gemini gratis) |
| 5 | `setup --orquestador antigravity` (bloque en `~/.gemini/GEMINI.md`, workflows) y variante neutral del triaje | `src/instructions.js`, `src/cli.js`, tests | Antigravity abre un proyecto y delega con `agentrelay run` | AgentRelay, esfuerzo medio | Recomendable |
| 6 | `ESTADO.md` con «último orquestador» y protocolo de relevo en el bloque de proyecto | `src/project-state.js`, `src/instructions.js` | Relevo Claude → Antigravity → Claude probado | AgentRelay, esfuerzo medio | Sí |
| 7 | `dotclaude`: generar `~/.gemini/GEMINI.md` desde las reglas globales | Repo `dotclaude` (permiso aparte) | `sincronizar.sh` lo crea en los equipos | Sesión en ese repo | Sí |
| 8 | Registrar el orquestador de cada tarea y `agentrelay nota` con su sección en `ESTADO.md` | `src/cli.js`, `src/store.js`, `src/project-state.js`, tests | `list`/`show` muestran el orquestador; `status --write` incluye las notas | AgentRelay, esfuerzo medio | No |
| 9 | Turno: `.agentrelay/turno`, aviso en `run` y `agentrelay turno [tomar\|soltar]`; protocolo de relevo en `PROJECT_BLOCK` | `src/cli.js`, `src/orchestrator.js`, `src/instructions.js`, tests | Aviso al lanzar `run` con el turno de otro; tests | AgentRelay, esfuerzo medio | No |
| 10 | `agentrelay consulta gemini` (solo lectura, worktree temporal reutilizando el del paso 4) | `src/cli.js`, `src/executors/antigravity.js`, tests | Respuesta devuelta sin cambios en el repo del usuario | AgentRelay, esfuerzo medio, tras el paso 4 | Recomendable |

**Estado (2026-12-02):** hechos los pasos 0, 2, 3, 4, 5, 6, 8, 9 y 10 (tests en verde, probados en real: `setup --antigravity`, `consulta` en ambos sentidos y revisión cruzada con Antigravity como revisor). Pendientes: el paso 1 (comprobar a mano con una cuenta Pro; sin cuenta Pro no se puede) y el paso 7 (repo `dotclaude`, permiso aparte). Detalle en `TODO.md` y `docs/FUNCIONAMIENTO.md`.

El paso 0 conviene hacerlo ya; los pasos 3-4 aportan valor aunque no contrates Pro (revisión cruzada con Luna o Gemini gratuito).

## 8. Diseño definitivo (decidido el 2026-12-02)

Comprobado en este PC: `agy` (cuenta gratuita) solo ofrece `gemini-4-hydrogen-{low,medium,high,xhigh}`; tiene `--mode plan` (solo lectura), `--json-schema` y `--sandbox`. Antigravity define `ANTIGRAVITY_AGENT` en los procesos que lanza; Claude Code, `CLAUDECODE=1`. `claude` no está en el PATH: su binario va en `~/.vscode/extensions/anthropic.claude-code-<versión>-<plataforma>/resources/native-binary/claude(.exe)`. Antigravity carga lo global de `~/.gemini/config/` (reglas `GEMINI.md`, skills `skills/<nombre>/SKILL.md`, hooks `hooks.json`); sus hooks reciben JSON por stdin y `SessionStart` responde `{"injectSteps":[{"systemMessage":{"systemMessage":"…"}}]}`. Su `PreToolUse` exige `decision` (allow/deny/ask): no sirve para un recordatorio neutro, así que en Antigravity no hay recordatorio al editar. La consulta en ambos sentidos la ha aprobado el usuario.

- **Identidad** (`src/orquestador.js`): `AGENTRELAY_ORQUESTADOR` si existe; si no, `ANTIGRAVITY_AGENT` → `antigravity`; `CLAUDECODE=1` → `claude-code`; si no, `terminal`. Cada ejecución guarda `orchestrator` y cada revisión `by`; `list` y `show` lo muestran.
- **Notas:** `agentrelay nota "<texto>"` añade `{at, orquestador, texto}` a `.agentrelay/notas.jsonl`; sin texto, lista las 10 últimas.
- **Turno:** `.agentrelay/turno.json` `{orquestador, desde, actividad}`. `run`, `review` y `nota` lo actualizan. `run` se niega si el turno es de otro orquestador con actividad hace menos de 2 h (salvo `terminal`, que no comprueba ni toma turno): «el turno es de X; `agentrelay turno tomar`». `agentrelay turno [tomar|soltar]`.
- **Relevo automático:** `agentrelay hook` atiende también `SessionStart`: si el proyecto usa AgentRelay, inyecta un resumen (turno, últimas 5 notas, ejecuciones por revisar). Claude Code: `hookSpecificOutput.additionalContext`; Antigravity (`agentrelay hook --antigravity`): `injectSteps`. Con `AGENTRELAY_EXECUTOR=1` (lo ponen AgentRelay a sus ejecutores, revisores y consultas) responde vacío.
- **ESTADO.md:** secciones «Turno» y «Registro de orquestadores» (últimas 10 notas).
- **Copia temporal** (`src/copia-temporal.js`): `git worktree add --detach` en `.agentrelay/tmp/copia-<id>` desde HEAD, `git apply` del diff de la tarea, y `git worktree remove --force` + `prune` al acabar (también si falla). No crea ramas.
- **Consulta** (`src/consulta.js`): `consultar({ con: 'antigravity'|'claude', modelo, pregunta, cwd })` en solo lectura: `agy -p … --mode plan --output-format json` o `claude -p … --permission-mode plan --output-format json`, ambos con `AGENTRELAY_EXECUTOR=1`. `agentrelay consulta <antigravity|claude> [--model M] "<pregunta>"` la lanza sobre una copia temporal del estado actual (incluidos los cambios sin commit) e imprime la respuesta.
- **Revisión cruzada:** `policy.crossReview: off|selective|always` (por defecto `off`; `selective` = tarea `complex` o 5+ archivos) y `policy.crossReviewer` (`antigravity`, `antigravity:<modelo>` o `claude`; por defecto `antigravity`). Tras el ciclo del ejecutor, si el resultado está bien, el revisor lee la tarea y el diff en una copia temporal y responde JSON `{veredicto: ok|dudas|rechazar, problemas[], riesgos[]}`. Se guarda en `state.crossReview`, sale en el informe y en `watch`. `rechazar` convierte un `accepted` por política en `awaiting_review`. Cualquier fallo del revisor se anota y no altera la ejecución.
- **Plan de Antigravity:** `routing.antigravityPlan: free|pro` (`agentrelay orden plan pro`). Orden gratuito por defecto: `free` → `["antigravity:auto"]`; `pro` → `["antigravity:auto", "antigravity:claude-sonnet-5-5"]` (id por confirmar con `agy models` en Pro) con la etiqueta «incluido en Google AI Pro».
- **Setup de Antigravity:** `agentrelay setup --antigravity` escribe, con marcas, el bloque global (variante con triaje neutro) en `~/.gemini/config/GEMINI.md`, la skill `~/.gemini/config/skills/agentrelay/SKILL.md` (marca `agentrelay:managed`) y la entrada `agentrelay` de `~/.gemini/config/hooks.json` (`SessionStart`); `--uninstall --antigravity` lo quita. `setup` normal instala además el `SessionStart` en Claude Code.

## Fuentes

- https://antigravity.google/docs/faq/
- https://antigravity.google/docs/rules/
- https://quotum.app/guides/antigravity-usage-limits
- https://enjoy.dev/blog/antigravity-claude-november-2/
- https://enjoy.dev/blog/gemini-plan-other-apps-december-2/
- https://deepseekartifacts.com/blog/antigravity-models
- https://discuss.ai.google.dev/t/claude-models-not-included-in-plan/186990
- https://sessionwatcher.com/guides/antigravity-pricing
- https://flaviocopes.com/antigravity-subagent/
