# Cómo funciona AgentRelay (esquema)

Resumen visual de todo el sistema. Los detalles de cada orden están en [COMANDOS.md](COMANDOS.md) y el uso diario en [MANUAL.md](MANUAL.md).

## En una frase

Tú hablas con un **orquestador** (Claude Code o Antigravity), que piensa y decide; AgentRelay pasa el trabajo a tu **ejecutor** (OpenCode por defecto), comprueba el resultado y, si quieres, se lo enseña a un **revisor** de otra familia de modelos antes de que el orquestador decida. El otro orquestador solo entra si se lo pides tú.

## Las piezas

| Pieza | Quién | Qué hace |
|---|---|---|
| **Tú** | — | Pides lo que quieres en lenguaje normal y apruebas commits y push |
| **Orquestador** | Claude Code o Antigravity (el que tengas abierto) | Planifica, divide en tareas, delega con `agentrelay run`, revisa y decide |
| **AgentRelay** | Este programa (`agentrelay`) | Entrega la tarea, elige ejecutor, pasa tus pruebas, pide correcciones, guarda el informe |
| **Ejecutor** | OpenCode (por defecto); también Luna (Codex), Antigravity (Gemini o Claude 5.5 con Pro) o Claude Code | Escribe el código de una tarea concreta |
| **El otro orquestador** (opcional) | El que no tengas abierto: Claude Code o Antigravity | Hace una tarea puntual como ejecutor o audita un diff, solo si se lo pides |
| **Revisor cruzado** (opcional) | Antigravity o Claude Code, siempre de otra familia que el ejecutor | Lee el resultado en solo lectura y da un veredicto |
| **Archivos compartidos** | `.agentrelay/` del proyecto | Memoria común: ejecuciones, informes, estado, notas y turno |

## Esquema general

```
                         ┌──────────────── tú ────────────────┐
                         │ pides                     apruebas │
                         ▼                                    │
        ┌──────────────────────────┐   relevo   ┌──────────────────────────┐
        │  Claude Code             │◀──────────▶│  Antigravity             │
        │  (orquestador)           │  notas y   │  (orquestador)           │
        └────────────┬─────────────┘  turno en  └────────────┬─────────────┘
                     │            .agentrelay/               │
                     │   agentrelay run / review / consulta  │
                     └───────────────────┬───────────────────┘
                                         ▼
                              ┌────────────────────┐
                              │     AgentRelay     │
                              └──┬──────────────┬──┘
                    tarea        │              │  diff (solo lectura,
                                 ▼              ▼  copia temporal)
        ┌─────────────────────────────┐   ┌────────────────────────────┐
        │ Ejecutor configurado        │   │ Revisor cruzado (opcional) │
        │ OpenCode; enrutado opcional │   │ otra familia de modelos    │
        └─────────────────────────────┘   └────────────────────────────┘
```

## El ciclo de una tarea

```
orquestador ─ run ─▶ AgentRelay ─▶ ejecutor escribe ─▶ pruebas ─┬─ fallan ─▶ corrige (máx. 2) ─┐
                                                                │                               │
                                                                └─ pasan ◀──────────────────────┘
                                                                     │
                                        revisión cruzada (si está activa) ─▶ veredicto
                                                                     │
orquestador ◀──────────────── informe (diff, pruebas, veredicto) ────┘
     │
     └─ review: aceptar · corregir · asumirla · rechazar ─▶ commit (lo hace el orquestador; push solo si tú lo apruebas)
```

1. **Comprobaciones previas:** repositorio limpio, turno libre o propio, ejecutor con sesión.
2. **Ejecución:** el ejecutor trabaja en tu carpeta y devuelve un informe estructurado.
3. **Validación:** AgentRelay pasa las pruebas y comprueba que no toque archivos prohibidos.
4. **Corrección automática:** si algo falla, el ejecutor lo intenta de nuevo (hasta 2 veces).
5. **Revisión cruzada (opcional):** otro modelo lee el resultado y dice `ok`, `dudas` o `rechazar`.
6. **Decisión:** el orquestador lee el informe y decide. AgentRelay nunca hace commits ni push.

## Quién ejecuta: tu ejecutor y el enrutado opcional

Por defecto cada tarea la hace el ejecutor que tengas configurado con `agentrelay use` (OpenCode en el modelo de trabajo actual). Los orquestadores delegan ahí y no pasan al otro orquestador por su cuenta.

El enrutado automático es una opción y viene **apagado**. Con `agentrelay set routing auto`, cada tarea prueba este orden y salta al siguiente cuando se agota una cuota:

```
Luna (cuentas de ChatGPT 1 → 2 → 3)
  └─▶ IA de pago (DeepSeek de OpenCode Go, cuentas Go → Go 2 → Go 3)
        └─▶ si también falla: se para y te pregunta
```

Antigravity queda **dormido** en el enrutado (`routing.antigravity: false`): solo trabaja cuando lo pides. Para que vuelva a entrar tras Luna: `agentrelay set routing.antigravity true`.

Sin enrutado (lo normal, `agentrelay set routing off`) se usa solo el ejecutor de `agentrelay use`.

## Dos orquestadores: cómo se pasan el trabajo

Claude Code y Antigravity no se leen las conversaciones. Se coordinan con tres cosas en `.agentrelay/`:

| Qué | Archivo | Para qué |
|---|---|---|
| **Turno** | `turno.json` | Quién trabaja ahora. `run` se niega si otro lo tiene con actividad en las últimas 2 h (`agentrelay turno tomar` para quitárselo) |
| **Notas** | `notas.jsonl` | Decisiones y pendientes que deja cada uno (`agentrelay nota "…"`) |
| **Ejecuciones** | `runs/` | Cada tarea con quién la lanzó, su diff, su informe y quién la revisó |

Al abrir una sesión nueva, un hook (`SessionStart`) le pasa al orquestador el turno, las últimas notas y lo pendiente de revisar, sin que tengas que explicarle nada.

```
Claude Code trabaja ─▶ se acaba su cupo ─▶ agentrelay nota "hecho X, queda Y"
                                                   │
abres Antigravity ─▶ el hook le enseña la nota ─▶ agentrelay turno tomar ─▶ sigue con Y
                                                   │
vuelves a Claude Code ─▶ el hook le enseña las notas de Antigravity ─▶ sigue
```

## Consultarse entre ellos

`agentrelay consulta antigravity "…"` o `agentrelay consulta claude "…"` pregunta al otro orquestador sin cambiar de ventana. La respuesta llega al que pregunta. El consultado trabaja en una **copia temporal** del repositorio (con tus cambios sin commit) que se borra al terminar: no puede tocar tu carpeta. Gasta la cuota de quien responde.

## Pedirle algo al otro orquestador: delegación puntual y auditoría

Por defecto el orquestador delega en tu ejecutor (OpenCode) y no cambia al otro por su cuenta. El otro solo entra cuando se lo pides tú, hablando normal; no hay órdenes nuevas que aprender.

- **Que haga un trabajo concreto** («dile a Gemini que cambie X»): el orquestador lanza una tarea normal con el campo `"executor"` puesto a `antigravity` o `claude` (el otro, según desde dónde orqueste) y la revisa él como cualquier otra. `executor` elige el ejecutor solo para esa tarea y se salta el enrutado. Claude Code como ejecutor gasta tu suscripción (no la API), edita y lee, y solo puede ejecutar los comandos de validación de la tarea.
- **Que audite lo hecho** («quiero que Gemini revise que el código esté bien»): el orquestador ejecuta `agentrelay consulta antigravity --diff <qué> "<tu petición, con criterios y archivos a mirar>"`. `<qué>` puede ser `pendiente` (cambios sin confirmar), un id de ejecución, un commit o un rango `A..B`: AgentRelay mete ese diff en el prompt (el consultado no ejecuta git) y muestra el veredicto (`ok`, `dudas` o `rechazar`) además de su explicación. Sin contexto, el auditor solo ve el diff.

## Revisión cruzada

Se activa con `agentrelay set revision-cruzada selective` (tareas complejas o de 5 archivos o más) o `always`; `off` la desactiva (es lo que viene por defecto). El revisor es por defecto Antigravity (`agentrelay set revisor claude` para cambiarlo); si el ejecutor es de la misma familia (por ejemplo Gemini), AgentRelay elige el otro, y al revés. Trabaja en una copia temporal, no ejecuta órdenes y su veredicto sale en el informe y en `agentrelay watch`. Un `dudas` o un `rechazar` quedan como motivo de revisión, y un `rechazar` reabre una tarea que estuviera aceptada. Si el revisor falla, se anota en el informe y la tarea sigue igual.

El revisor ve el diff completo del árbol contra la base, así que conviene tener commiteado lo que no sea de la tarea.

## Dónde vive cada cosa

| Dónde | Qué hay |
|---|---|
| `<proyecto>/AGENTS.md` | Instrucciones del proyecto; las leen los dos orquestadores |
| `<proyecto>/.agentrelay/` | Ejecuciones (`runs/`), `ESTADO.md`, `notas.jsonl`, `turno.json` (ignorado por git, propio de cada equipo) |
| `~/.agentrelay/` | Configuración personal, cuotas agotadas y cuentas de ChatGPT |
| `~/.claude/` | Instrucciones globales, comandos `/ar:` y hooks de Claude Code (`agentrelay setup`) |
| `~/.gemini/config/` | Instrucciones globales (`GEMINI.md`), skill `agentrelay` y hooks de Antigravity (`agentrelay setup --antigravity`) |

## Seguridad

- AgentRelay **nunca** hace commits ni push, ni borra trabajo tuyo.
- Revisores y consultas trabajan en una copia temporal fuera de tu carpeta.
- Antigravity y OpenCode trabajan sin sandbox: delega con ellos solo en repositorios donde eso sea aceptable.
- Claude Code como ejecutor solo lee y edita archivos y ejecuta los comandos de validación de la tarea.

## Chuleta

| Quiero… | Orden |
|---|---|
| Preparar un proyecto | `agentrelay start` |
| Ver dónde estamos | `agentrelay status` |
| Mirar al ejecutor en directo | `agentrelay watch` |
| Cambiar de ejecutor | `agentrelay use` |
| Ver o cambiar el orden de IA | `agentrelay orden` · `agentrelay orden plan pro` |
| Activar el enrutado automático (opcional) | `agentrelay set routing auto` |
| Delegar una tarea puntual al otro orquestador | tarea con `"executor": "claude"` o `"executor": "antigravity"` |
| Que el otro audite un diff | `agentrelay consulta antigravity --diff pendiente "…"` |
| Dejar una nota al otro orquestador | `agentrelay nota "…"` |
| Ver o tomar el turno | `agentrelay turno` · `agentrelay turno tomar` |
| Preguntar al otro orquestador | `agentrelay consulta antigravity "…"` · `agentrelay consulta claude "…"` |
| Activar la revisión cruzada | `agentrelay set revision-cruzada selective` |
| Elegir el revisor | `agentrelay set revisor claude` |
| Preparar Antigravity como orquestador | `agentrelay setup --antigravity` |
| Diagnosticar | `agentrelay doctor` |
