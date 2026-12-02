# AgentRelay: todos los comandos

Referencia completa de los comandos de `agentrelay`, con ejemplos. Para entender qué es AgentRelay, lee antes la [guía corta](GUIA.md); el esquema general del sistema está en [FUNCIONAMIENTO.md](FUNCIONAMIENTO.md) y el detalle de la configuración, en el [manual](MANUAL.md).

- **En Windows** (PowerShell o cmd) escribe `agentrelay.cmd` en lugar de `agentrelay`.
- **En el chat de Claude Code** cada comando tiene su versión `/ar:<comando>` con los mismos argumentos (salvo `watch`). Los que cambian algo (`setup`, `init`, `start`, `update`) piden `--yes` en el chat.
- **Ayuda en el terminal:** `agentrelay help <comando>` muestra lo mismo que este documento para un comando.

## Lo esencial en una tabla

| Quiero… | Comando |
|---|---|
| Dejar AgentRelay listo en un equipo nuevo | `agentrelay setup` |
| Preparar Antigravity como orquestador | `agentrelay setup --antigravity` |
| Actualizar AgentRelay | `agentrelay update --yes` |
| Conectar la cuenta de ChatGPT (Luna) | `agentrelay login` |
| Conectar la cuenta de Google (Antigravity) | `agentrelay login antigravity` |
| Saber cuánto me queda de cada IA gratuita | `agentrelay cuota` |
| Ver mis cuentas de ChatGPT o volver a iniciar sesión | `agentrelay cuenta` · `agentrelay cuenta openai <número>` |
| Añadir otra cuenta de ChatGPT (máximo tres) | `agentrelay cuenta nueva openai` |
| Que AgentRelay elija solo la IA (gratis primero) | `agentrelay set routing auto` |
| Ver en qué orden se prueban las IA | `agentrelay orden` |
| Usar siempre una IA concreta | `agentrelay use antigravity` · `agentrelay use codex` |
| Comprobar que todo está bien | `agentrelay doctor` |
| Ver lo que hace el ejecutor en directo | `agentrelay watch` (en otra terminal) |
| Dejar una nota al otro orquestador | `agentrelay nota "…"` |
| Ver o tomar el turno | `agentrelay turno` |
| Preguntar al otro orquestador | `agentrelay consulta antigravity "…"` |

## Primeros pasos en un equipo

```sh
agentrelay setup              # instrucciones y comandos /ar: de Claude Code
agentrelay login              # cuenta de ChatGPT para Luna (se abre el navegador)
curl -fsSL https://antigravity.google/cli/install.sh | bash   # instala Antigravity (Linux y macOS)
# en Windows (PowerShell): irm https://antigravity.google/cli/install.ps1 | iex   y abre una terminal nueva
agentrelay login antigravity  # cuenta de Google: elige «Google OAuth» y sal con /quit
agentrelay set routing auto   # Luna; si se agota, Antigravity; si también, la de pago
agentrelay cuota              # comprueba cuánto queda
```

Después, en cada proyecto: `agentrelay start` (o pídeselo a Claude Code). Tras cada `update`, abre una conversación nueva de Claude Code para que cargue las instrucciones.

## Cómo funcionan las IA gratuitas

Con el enrutado activo (`routing auto`) cada tarea empieza por la primera IA disponible:

1. **Luna** con tu cuenta de ChatGPT (gratis, con una cuota que se renueva sola).
2. **Antigravity con Gemini**, con tu cuenta de Google (gratis, con su propio cupo semanal). Con `agentrelay orden plan pro` se añade Claude Sonnet 5.5 con el cupo de la suscripción Google AI Pro.
3. **La IA de pago** (por defecto DeepSeek V4.1 Flash de OpenCode Go). Si también falla, la tarea se detiene y se te pregunta qué hacer.

`agentrelay cuota` dice cuánto queda de Luna (porcentaje y hora de renovación, sin gastar peticiones) y si Antigravity está agotada; el porcentaje exacto de Antigravity solo se ve con `/usage` dentro de `agy`. Puedes añadir hasta tres cuentas de ChatGPT (OpenAI 1/2/3): se usa siempre la primera con cuota y solo con todas agotadas se pasa a la siguiente IA. Las sesiones de OpenCode y Antigravity nunca se tocan. Estados y condiciones de OpenAI (léelas antes): [manual](MANUAL.md#varias-cuentas-de-chatgpt-openai-123).

## Guías del proyecto en las tareas

Si un proyecto tiene reglas de diseño, estilo o convenciones, guárdalas en un archivo y el orquestador las pasará en el campo `references` de la tarea solo cuando hagan falta:

```json
{ "objective": "Añade la pantalla de login", "references": ["docs/reglas-diseno.md"], "files": ["src/Login.jsx"] }
```

El ejecutor las lee y las sigue sin que el orquestador copie su contenido; no puede modificarlas, y una ruta que no existe se rechaza antes de gastar nada.

## Problemas habituales

| Mensaje | Qué hacer |
|---|---|
| «Antigravity CLI no está instalado» | Linux y macOS: `curl -fsSL https://antigravity.google/cli/install.sh \| bash`; Windows (PowerShell): `irm https://antigravity.google/cli/install.ps1 \| iex`. Después abre una terminal nueva |
| Antigravity pregunta si confías en una carpeta | `agentrelay login antigravity` lo abre en una carpeta vacía de AgentRelay: responde «Yes» ahí, nunca en tu carpeta personal |
| Luna: «agotada · se renueva …» | Espera a esa hora, añade otra cuenta (`agentrelay cuenta nueva openai`) o deja que el enrutado pase a Antigravity |
| «sin sesión de ChatGPT» | `agentrelay login` |
| «OpenAI n: Sesión caducada» | `agentrelay cuenta openai <n>` |
| «No existen estos archivos de "references"» | La ruta de una guía está mal escrita en la tarea |
| Gemini CLI: «This client is no longer supported…» | Google cerró Gemini CLI para cuentas personales (junio de 2026); AgentRelay ya no lo usa |

---

## Empezar y mantener

### `agentrelay setup`

Instala las instrucciones globales y los comandos de Claude Code. En el chat de Claude Code: `/ar:setup`.

```
agentrelay setup [opciones]
```

Añade las instrucciones globales de AgentRelay a Claude Code y, por defecto, instala comandos y el hook de delegación. Ofrece conectar la cuenta de ChatGPT. También puede retirar la instalación o instalar ejecutores opcionales. Con `--antigravity-dir <dir>` puedes indicar otra carpeta de configuración de Antigravity (por defecto, ~/.gemini/config).

| Opción | Qué hace |
|---|---|
| `--uninstall` | Retira las instrucciones, comandos y hook de Claude Code. |
| `--no-commands` | No instala los comandos de Claude Code. |
| `--no-hook` | No instala el hook de delegación de Claude Code. |
| `--yes` | Aplica sin pedir confirmación. |
| `--login` | Conecta la cuenta de ChatGPT sin preguntar. |
| `--executors <lista>` | Instala ejecutores opcionales separados por comas. |
| `--antigravity` | Prepara solo Antigravity como orquestador en ~/.gemini/config. |
| `--claude-dir <dir>` | Indica el directorio .claude; por defecto, ~/.claude. |
| `--cwd <dir>` | Indica el directorio del proyecto al cargar la configuración. |
| `--config <archivo>` | Usa un archivo de configuración alternativo. |

Ejemplos:

- `agentrelay setup`: Instala las instrucciones y la integración predeterminada de Claude Code.
- `agentrelay setup --no-hook`: Instala sin añadir el hook de delegación.
- `agentrelay setup --antigravity`: Prepara Antigravity como orquestador (instrucciones, skill y hook).
- `agentrelay setup --uninstall --yes`: Retira la integración sin pedir confirmación.

### `agentrelay start`

Prepara el proyecto para trabajar con AgentRelay. En el chat de Claude Code: `/ar:start`.

```
agentrelay start [--yes] [--with-config] [--fix]
```

Prepara el repositorio, comprueba el entorno y muestra el estado y los siguientes pasos. Si hay cambios pendientes, puede pedir confirmación para crear un commit inicial.

| Opción | Qué hace |
|---|---|
| `--yes` | Aplica las acciones que normalmente requieren confirmación. |
| `--with-config` | Crea además agentrelay.config.json. |
| `--fix` | Pide aplicar los arreglos seguros que encuentre doctor. |
| `--cwd <dir>` | Indica el directorio del proyecto. |
| `--config <archivo>` | Usa un archivo de configuración alternativo. |

Ejemplos:

- `agentrelay start`: Prepara el proyecto y muestra los siguientes pasos.
- `agentrelay start --yes`: Prepara el proyecto aceptando las confirmaciones necesarias.

### `agentrelay init`

Prepara las instrucciones del proyecto y el repositorio git. En el chat de Claude Code: `/ar:init`.

```
agentrelay init [--yes] [--with-config]
```

Prepara el directorio actual o el repositorio existente con las instrucciones de AgentRelay. Si no hay repositorio, inicializa Git y crea un commit inicial; con with-config también crea la configuración del proyecto.

| Opción | Qué hace |
|---|---|
| `--yes` | Aplica sin pedir confirmación. |
| `--with-config` | Crea además agentrelay.config.json. |
| `--cwd <dir>` | Indica el directorio que se preparará. |

Ejemplos:

- `agentrelay init`: Prepara el directorio actual.
- `agentrelay init --yes --with-config`: Prepara el directorio y crea también la configuración.

### `agentrelay doctor`

Comprueba el entorno y puede aplicar arreglos seguros. En el chat de Claude Code: `/ar:doctor`.

```
agentrelay doctor [--fix]
```

Comprueba Node.js, Git, el repositorio, la configuración y el ejecutor. Con fix, pregunta antes de aplicar los arreglos seguros disponibles; yes evita la pregunta.

| Opción | Qué hace |
|---|---|
| `--fix` | Pregunta antes de aplicar arreglos seguros. |
| `--yes` | Con --fix, aplica los arreglos sin preguntar. |
| `--cwd <dir>` | Indica el directorio que se comprobará. |
| `--config <archivo>` | Usa un archivo de configuración alternativo. |
| `-q, --quiet` | Reduce la salida a errores y avisos. |
| `-v, --verbose` | Añade detalles para diagnosticar problemas. |

Ejemplos:

- `agentrelay doctor`: Comprueba el entorno.
- `agentrelay doctor --fix`: Comprueba el entorno y pregunta antes de arreglar problemas seguros.

### `agentrelay update`

Actualiza AgentRelay desde su repositorio de instalación. En el chat de Claude Code: `/ar:update`.

```
agentrelay update [--check] [--yes]
```

Comprueba si hay cambios disponibles y, si se confirma, actualiza el repositorio de instalación, instala dependencias y ejecuta setup y doctor. check solo muestra los cambios disponibles; yes aplica la actualización sin preguntar.

| Opción | Qué hace |
|---|---|
| `--check` | Muestra los cambios disponibles sin instalarlos. |
| `--yes` | Aplica la actualización sin pedir confirmación. |

Ejemplos:

- `agentrelay update --check`: Comprueba si hay una actualización disponible.
- `agentrelay update --yes`: Aplica la actualización sin pedir confirmación.

### `agentrelay config`

Muestra, localiza, crea o migra la configuración. En el chat de Claude Code: `/ar:config`.

```
agentrelay config [show|path|init|migrate [--dry-run]]
```

Muestra la configuración efectiva por defecto, enseña las rutas de configuración, crea un archivo inicial o migra archivos de configuración antiguos. init escribe la configuración de usuario salvo que indiques project o local.

| Opción | Qué hace |
|---|---|
| `--project` | Con init, crea la configuración en el proyecto. |
| `--local` | Alias obsoleto de project. |
| `--force` | Con init, sobrescribe el archivo de configuración existente. |
| `--dry-run` | Con migrate, informa de la migración sin aplicarla. |
| `--cwd <dir>` | Indica el directorio del proyecto. |
| `--config <archivo>` | Usa un archivo de configuración alternativo al mostrarla. |

Ejemplos:

- `agentrelay config`: Muestra la configuración efectiva.
- `agentrelay config path`: Muestra las rutas de configuración de usuario y proyecto.
- `agentrelay config init --project`: Crea un archivo de configuración en el proyecto.
- `agentrelay config migrate --dry-run`: Muestra qué migraría sin cambiar archivos.

### `agentrelay set`

Cambia un ajuste de configuración. En el chat de Claude Code: `/ar:set`.

```
agentrelay set <clave> <valor> [--local|--project]
```

Cambia un ajuste conocido de AgentRelay en la configuración de usuario. Con local o project, guarda el ajuste en la configuración del proyecto.

| Opción | Qué hace |
|---|---|
| `--local, --project` | Guarda el ajuste en la configuración del proyecto. |
| `--cwd <dir>` | Indica el directorio del proyecto. |
| `--config <archivo>` | Usa un archivo de configuración alternativo al calcular el valor efectivo. |

Ejemplos:

- `agentrelay set timeout 1800`: Cambia el ajuste timeout a 1800.
- `agentrelay set executor.type codex --local`: Cambia el ejecutor solo para este proyecto.
- `agentrelay set revision-cruzada selective`: Activa la revisión cruzada solo en tareas complejas o cambios grandes.
- `agentrelay set revisor claude`: Hace que Claude Code revise las tareas lanzadas desde Antigravity.

### `agentrelay unset`

Restablece un ajuste de configuración. En el chat de Claude Code: `/ar:unset`.

```
agentrelay unset <clave> [--local|--project]
```

Elimina el valor guardado para un ajuste conocido para que vuelva a aplicarse el valor efectivo de las demás fuentes de configuración. Con local o project, modifica la configuración del proyecto.

| Opción | Qué hace |
|---|---|
| `--local, --project` | Restablece el ajuste en la configuración del proyecto. |
| `--cwd <dir>` | Indica el directorio del proyecto. |
| `--config <archivo>` | Usa un archivo de configuración alternativo al calcular el valor efectivo. |

Ejemplos:

- `agentrelay unset executor.model`: Restablece el modelo guardado en la configuración de usuario.
- `agentrelay unset executor.model --local`: Restablece el modelo guardado en la configuración del proyecto.

### `agentrelay help`

Muestra la ayuda general o la ayuda detallada de un comando. En el chat de Claude Code: `/ar:help`.

```
agentrelay help [comando]
agentrelay <comando> --help
```

Muestra la lista de comandos disponibles o, si indicas uno, su descripción, uso, opciones y ejemplos. La ayuda funciona desde cualquier directorio.

Ejemplos:

- `agentrelay help`: Muestra la ayuda general y cómo consultar la ayuda detallada.
- `agentrelay help use`: Muestra la ayuda detallada de use.
- `agentrelay run --help`: Muestra la ayuda detallada de run.

## IA gratuitas: cuentas, cuota y orden

### `agentrelay login`

Conecta una cuenta del ejecutor o configura el respaldo por API de pago. En el chat de Claude Code: `/ar:login`.

```
agentrelay login [antigravity | opencode | --api [--remove]] [--device]
```

Sin argumento, inicia sesión con Codex usando el navegador o el código de dispositivo. Con antigravity, abre Antigravity CLI (agy) para iniciar sesión con tu cuenta de Google: es la segunda IA gratuita del enrutado. Con opencode, abre el asistente de autenticación de OpenCode. Con --api, guarda una clave de OpenAI en un perfil separado que solo se usa si se agota la cuota gratuita de ChatGPT.

| Opción | Qué hace |
|---|---|
| `--device` | Usa el código de dispositivo. |
| `--browser` | Fuerza el inicio de sesión con navegador. |
| `--api` | Configura el respaldo por API leyendo la clave desde stdin o el terminal. |
| `--remove` | Con --api, elimina el perfil de respaldo sin tocar la sesión de ChatGPT. |
| `--cwd <dir>` | Indica el directorio desde el que se carga la configuración. |
| `--config <archivo>` | Usa un archivo de configuración alternativo. |

Ejemplos:

- `agentrelay login`: Inicia sesión con el método disponible.
- `agentrelay login antigravity`: Conecta tu cuenta de Google en Antigravity (Gemini y Claude con cuota semanal gratuita).
- `agentrelay login opencode`: Abre el asistente para conectar una cuenta de OpenCode.
- `agentrelay login --device`: Inicia sesión usando el código de dispositivo.
- `agentrelay login --api`: Guarda una clave para usarla solo si se agota la cuota gratuita de ChatGPT.
- `printenv OPENAI_API_KEY | agentrelay login --api`: Lee la clave de API desde la entrada estándar sin mostrarla.

### `agentrelay cuenta`

Muestra, añade y quita las cuentas de ChatGPT (OpenAI 1/2/3) que usa Luna. En el chat de Claude Code: `/ar:cuenta`.

```
agentrelay cuenta
agentrelay cuenta openai
agentrelay cuenta openai <número>
agentrelay cuenta nueva openai
agentrelay cuenta quitar openai <número>
```

Lista numerada de tus cuentas de ChatGPT para Luna (máximo tres: OpenAI 1/2/3), con su correo y lo que queda de cuota; en un terminal pregunta en qué número iniciar sesión. Las tareas usan siempre la primera cuenta disponible (1 → 2 → 3). cuenta openai <número> inicia sesión en esa cuenta si hace falta y cuenta nueva openai añade otra. Cada cuenta extra guarda su sesión en una carpeta propia de AgentRelay y tiene su propio registro de cuota. Las sesiones de OpenCode y Antigravity no se tocan. Revisa las condiciones de cada servicio antes de usar varias cuentas.

| Opción | Qué hace |
|---|---|
| `--device` | Con una cuenta de Luna, inicia sesión con el código de dispositivo. |
| `--cwd <dir>` | Indica el directorio desde el que se carga la configuración. |
| `--config <archivo>` | Usa un archivo de configuración alternativo. |

Ejemplos:

- `agentrelay cuenta`: Muestra las cuentas numeradas y pregunta en cuál iniciar sesión.
- `agentrelay cuenta openai 2`: Inicia sesión en la cuenta número 2 si hace falta.
- `agentrelay cuenta nueva openai`: Añade otra cuenta de ChatGPT (máximo tres).
- `agentrelay cuenta quitar openai 2`: Quita la cuenta número 2 y su sesión guardada.

### `agentrelay cuota`

Muestra cuánto queda de cada IA gratuita y cuándo se renueva. En el chat de Claude Code: `/ar:cuota`.

```
agentrelay cuota [--json]
```

Consulta en directo, sin gastar peticiones, la cuota de Luna (cada cuenta de ChatGPT como OpenAI 1/2/3: sus ventanas de uso, por ejemplo 30 días en el plan gratuito) con el porcentaje que queda y la hora de renovación, y señala las sesiones caducadas. De Antigravity muestra si está agotada según el último error (el porcentaje exacto solo se ve con /usage dentro de agy).

| Opción | Qué hace |
|---|---|
| `--json` | Imprime el estado en JSON. |
| `--cwd <dir>` | Indica el directorio desde el que se carga la configuración. |
| `--config <archivo>` | Usa un archivo de configuración alternativo. |

Ejemplos:

- `agentrelay cuota`: Muestra lo que queda de OpenAI 1/2/3 y el estado de Antigravity.

### `agentrelay orden`

Muestra o cambia el orden en que el enrutado automático prueba las IA. En el chat de Claude Code: `/ar:orden`.

```
agentrelay orden
agentrelay orden gratis <modelo> [<modelo> …]
agentrelay orden pago <nombre> [<nombre> …]
agentrelay orden plan <free|pro>
agentrelay orden reset
```

Sin argumentos muestra cada IA con su estado y gasto registrado, con el estado guardado de cada cuenta de ChatGPT (OpenAI 1/2/3) bajo la entrada de ChatGPT; en un terminal interactivo permite elegir la IA de pago con un menú numerado. gratis fija los gratuitos de Antigravity (antigravity o antigravity:<modelo>) y los modelos -free de OpenCode Go; por defecto solo se prueba Gemini en Antigravity y con plan pro se añade Claude Sonnet 5.5 con el cupo de la suscripción Google AI Pro. plan indica tu suscripción de Antigravity: free (por defecto, solo Gemini) o pro (Google AI Pro). pago acepta nombres del catálogo; todos los cambios solo afectan a tu configuración de usuario. Las tareas usan siempre la primera cuenta de ChatGPT disponible (1 → 2 → 3).

| Opción | Qué hace |
|---|---|
| `gratis <modelo> …` | Gratuitos en ese orden: antigravity, antigravity:<modelo> o modelos de OpenCode Go terminados en -free. |
| `pago <nombre> …` | IA de pago (por defecto DeepSeek Flash de Go). Varios nombres = lista exacta; si falla la última, se detiene y se pregunta. |
| `plan <free\|pro>` | free: solo Gemini en Antigravity; pro: añade Claude Sonnet 5.5 con el cupo de tu suscripción Google AI Pro. |
| `reset` | Vuelve al orden por defecto (gratuitos y pago). |
| `--cwd <dir>` | Indica el directorio desde el que se carga la configuración. |
| `--config <archivo>` | Usa un archivo de configuración alternativo. |

Ejemplos:

- `agentrelay orden`: Muestra el orden actual y el estado de cada IA.
- `agentrelay orden pago deepseek-pro-go`: La IA de pago pasa a ser DeepSeek Pro por tu suscripción de Go.
- `agentrelay orden pago deepseek-flash-go luna-go`: DeepSeek Flash y, solo si falla, Luna, ambas por OpenCode Go.
- `agentrelay orden gratis cat-jam longcat-2.5-preview`: Solo esos dos gratuitos de Go, en ese orden.
- `agentrelay orden gratis antigravity`: Prueba solo Gemini en Antigravity.
- `agentrelay orden plan pro`: Añade Claude Sonnet 5.5 al orden por defecto con el cupo de tu suscripción Google AI Pro.
- `agentrelay orden plan free`: Vuelve a probar solo Gemini en Antigravity.

### `agentrelay use`

Cambia el ejecutor, el modelo y el esfuerzo de razonamiento. En el chat de Claude Code: `/ar:use`.

```
agentrelay use [ejecutor] [modelo] [esfuerzo]
agentrelay use <perfil>
agentrelay use --save <nombre>
agentrelay use --list
```

Configura qué ejecutor usará AgentRelay y con qué modelo y esfuerzo. Puedes hacer el cambio de forma interactiva, indicar los valores en la línea de comandos o aplicar y guardar perfiles.

| Opción | Qué hace |
|---|---|
| `--save <nombre>` | Guarda la configuración actual como perfil. |
| `--list` | Lista los ejecutores instalados y sus modelos disponibles. |
| `--all` | Con --list, muestra todos los modelos de OpenCode, no solo los de freeOrder y paidOrder. |
| `--local, --project` | Guarda el cambio en la configuración de este proyecto. |
| `--config <archivo>` | Usa un archivo de configuración alternativo. |

Ejemplos:

- `agentrelay use`: Muestra el estado actual o inicia el selector interactivo.
- `agentrelay use codex gpt-5.5 alto`: Selecciona Codex, el modelo indicado y esfuerzo alto.
- `agentrelay use barato`: Aplica el perfil guardado llamado barato.
- `agentrelay use --save barato`: Guarda la selección actual como perfil barato.
- `agentrelay use deepseek-flash-go`: Atajo con nombre claro: luna-chatgpt, luna-go, deepseek-flash-go, deepseek-pro-go, deepseek-flash-api, deepseek-pro-api.
- `agentrelay use --list`: Lista ejecutores y modelos.
- `agentrelay use --list --all`: Muestra todos los modelos de OpenCode.

### `agentrelay executors`

Instala ejecutores opcionales. En el chat de Claude Code: `/ar:executors`.

```
agentrelay executors
agentrelay executors add <nombre>
```

Instala un ejecutor opcional como OpenCode. Para ver o cambiar de ejecutor usa "agentrelay use".

| Opción | Qué hace |
|---|---|
| `add <nombre>` | Instala el ejecutor opcional indicado. |
| `--cwd <dir>` | Indica el directorio desde el que se carga la configuración. |
| `--config <archivo>` | Usa un archivo de configuración alternativo. |

Ejemplos:

- `agentrelay executors`: Muestra cómo ver o cambiar el ejecutor.
- `agentrelay executors add opencode`: Instala OpenCode como ejecutor opcional.

## Delegar y revisar tareas

### `agentrelay run`

Delega una tarea a un agente ejecutor. En el chat de Claude Code: `/ar:run`.

```
agentrelay run <tarea.json | ->
```

Lee una tarea JSON de un archivo o de la entrada estándar si indicas -. La tarea puede incluir los campos opcionales effort y model para fijar el esfuerzo y el modelo de esa ejecución, y executor para lanzarla con otro ejecutor (claude, antigravity, opencode o codex) sin pasar por el enrutado. En Windows, guarda el JSON en un archivo temporal fuera del repositorio y pasa su ruta. La primera ejecución de cada día muestra además, al empezar y al terminar, el estado de las cuentas de ChatGPT (con --json, por la salida de errores).

| Opción | Qué hace |
|---|---|
| `--self-review <modo>` | Fuerza el modo de revisión propia de la tarea. |
| `--allow-dirty` | Permite delegar aunque haya cambios sin confirmar. |
| `--cwd <dir>` | Indica el repositorio de trabajo. |
| `--config <archivo>` | Usa un archivo de configuración alternativo. |
| `--json` | Imprime el resultado en JSON. |
| `-q, --quiet` | Muestra solo errores, avisos y resultados esenciales. |
| `-v, --verbose` | Añade detalles para diagnosticar problemas. |

Ejemplos:

- `agentrelay run tarea.json`: Delega la tarea descrita en tarea.json.
- `agentrelay run -`: Lee el JSON de la tarea desde la entrada estándar.
- `agentrelay run tarea.json --allow-dirty`: Delega aunque el repositorio tenga cambios sin confirmar.

### `agentrelay watch`

Sigue en directo los eventos de las ejecuciones. Solo en el terminal.

```
agentrelay watch [id]
```

Muestra los eventos nuevos de la ejecución indicada. Sin id, sigue las ejecuciones nuevas.

| Opción | Qué hace |
|---|---|
| `--cwd <dir>` | Indica el repositorio de trabajo. |

Ejemplos:

- `agentrelay watch`: Sigue en directo las ejecuciones nuevas.
- `agentrelay watch <id>`: Sigue en directo una ejecución concreta.

### `agentrelay show`

Muestra el informe de una ejecución. En el chat de Claude Code: `/ar:show`.

```
agentrelay show [id]
```

Muestra el informe de la ejecución indicada. Si omites el id, muestra la ejecución más reciente del repositorio.

| Opción | Qué hace |
|---|---|
| `--json` | Imprime el resultado en JSON. |
| `-q, --quiet` | Muestra solo el id, el estado y la ruta del informe. |
| `-v, --verbose` | Añade detalles para diagnosticar problemas. |
| `--cwd <dir>` | Indica el repositorio de trabajo. |

Ejemplos:

- `agentrelay show`: Muestra el informe de la última ejecución.
- `agentrelay show 20261004-132748-bb5a`: Muestra el informe de esa ejecución.

### `agentrelay review`

Registra la decisión del orquestador sobre una ejecución. En el chat de Claude Code: `/ar:review`.

```
agentrelay review <id> --decision <accept|fix|escalate|reject> [--feedback <texto>]
```

Registra si aceptas el resultado, pides una corrección, escalas la tarea o la rechazas. Para pedir una corrección, incluye feedback con los problemas concretos.

| Opción | Qué hace |
|---|---|
| `--decision <decisión>` | Decisión requerida: accept, fix, escalate o reject. |
| `--feedback <texto>` | Describe los problemas; es obligatorio con fix. |
| `--feedback-file <ruta>` | Lee el feedback desde un archivo. |
| `--force` | Acepta sin superar la validación final o corrige por encima del límite. |
| `--json` | Imprime el resultado en JSON. |
| `-q, --quiet` | Muestra solo errores, avisos y resultados esenciales. |
| `-v, --verbose` | Añade detalles para diagnosticar problemas. |
| `--cwd <dir>` | Indica el repositorio de trabajo. |

Ejemplos:

- `agentrelay review <id> --decision accept`: Acepta el resultado de la ejecución.
- `agentrelay review <id> --decision fix --feedback "Falta cubrir el caso vacío"`: Solicita una corrección con feedback.

### `agentrelay check`

Repite las validaciones de una ejecución. En el chat de Claude Code: `/ar:check`.

```
agentrelay check [id]
```

Vuelve a ejecutar las validaciones configuradas para la ejecución indicada. Si omites el id, usa la ejecución más reciente.

| Opción | Qué hace |
|---|---|
| `--json` | Imprime el resultado en JSON. |
| `-q, --quiet` | Muestra solo el id, el estado y la ruta del informe. |
| `-v, --verbose` | Añade detalles para diagnosticar problemas. |
| `--cwd <dir>` | Indica el repositorio de trabajo. |

Ejemplos:

- `agentrelay check`: Repite las validaciones de la última ejecución.

### `agentrelay list`

Lista las ejecuciones del repositorio. En el chat de Claude Code: `/ar:list`.

```
agentrelay list
```

Muestra el id, el estado, el número de intentos y el título de cada ejecución del repositorio actual.

| Opción | Qué hace |
|---|---|
| `--json` | Imprime la lista en JSON. |
| `--cwd <dir>` | Indica el repositorio de trabajo. |

Ejemplos:

- `agentrelay list`: Lista las ejecuciones del repositorio actual.

### `agentrelay status`

Resume el estado del proyecto. En el chat de Claude Code: `/ar:status`.

```
agentrelay status [--write] [--json]
```

Resume la configuración y el estado de AgentRelay en el proyecto. La opción write guarda o actualiza el resumen de estado del proyecto.

| Opción | Qué hace |
|---|---|
| `--write` | Escribe o actualiza el resumen de estado del proyecto. |
| `--json` | Imprime el estado en JSON. |
| `--cwd <dir>` | Indica el directorio del proyecto. |

Ejemplos:

- `agentrelay status`: Muestra el estado del proyecto.
- `agentrelay status --write`: Actualiza el archivo de estado y muestra el resumen.

### `agentrelay nota`

Guarda una nota para el otro orquestador. En el chat de Claude Code: `/ar:nota`.

```
agentrelay nota <texto…>
agentrelay nota [--json]
```

Guarda una nota compartida entre orquestadores (Claude Code y Antigravity) en el proyecto. Sin texto, muestra las diez últimas notas del relevo.

| Opción | Qué hace |
|---|---|
| `--json` | Imprime las últimas notas en JSON. |
| `--cwd <dir>` | Indica el repositorio de trabajo. |

Ejemplos:

- `agentrelay nota "La segunda parte queda pendiente de revisión"`: Guarda una nota para el otro orquestador.
- `agentrelay nota`: Muestra las diez últimas notas.

### `agentrelay turno`

Muestra, toma o libera el turno entre orquestadores. En el chat de Claude Code: `/ar:turno`.

```
agentrelay turno
agentrelay turno tomar
agentrelay turno soltar
```

El turno indica qué orquestador está trabajando. Al delegar una tarea o registrar una revisión, run y review respetan el turno reciente del otro orquestador. tomar solo funciona desde Claude Code o Antigravity (o con AGENTRELAY_ORQUESTADOR); soltar lo deja libre.

| Opción | Qué hace |
|---|---|
| `tomar` | Toma el turno para el orquestador actual. |
| `soltar` | Deja el turno libre. |
| `--cwd <dir>` | Indica el repositorio de trabajo. |

Ejemplos:

- `agentrelay turno`: Muestra quién tiene el turno y la última actividad.
- `agentrelay turno tomar`: Toma el turno para este orquestador.
- `agentrelay turno soltar`: Libera el turno.

### `agentrelay consulta`

Pregunta al otro orquestador en solo lectura.

```
agentrelay consulta <antigravity|claude> [--model <modelo>] [--diff <qué>] <pregunta…>
```

Pregunta a Antigravity o a Claude Code sobre una copia temporal del repositorio, fuera de tu carpeta: incluye los cambios sin confirmar y se borra al terminar. El consultado trabaja en solo lectura y no puede cambiar nada, pero la consulta gasta la cuota de quien responde. Con --diff, el diff elegido va dentro del prompt (el consultado no puede ejecutar git) y se muestra el veredicto que devuelva. Sin contexto, el auditor solo ve el diff, así que dale en la pregunta los criterios y los archivos que debe mirar.

| Opción | Qué hace |
|---|---|
| `--model <modelo>` | Modelo del consultado (por ejemplo, opus o claude-sonnet). |
| `--diff <qué>` | Incluye en el prompt el diff de pendiente, de un id de ejecución, de un commit o de un rango A..B. |
| `--json` | Imprime la respuesta y sus datos en JSON. |
| `--cwd <dir>` | Indica el repositorio de trabajo. |

Ejemplos:

- `agentrelay consulta antigravity "¿Ves algún riesgo en el diseño de src/router.js?"`: Pregunta a Antigravity sobre el estado actual del repositorio.
- `agentrelay consulta claude --model opus "Revisa el plan de .agents/plans/x.PLAN.md"`: Pregunta a Claude Code con un modelo concreto.
- `agentrelay consulta claude --diff pendiente "Audita los cambios pendientes de src/router.js: busca regresiones y casos sin cubrir"`: Pide a Claude Code que audite los cambios sin confirmar, con los criterios y el archivo a mirar.
- `agentrelay consulta antigravity --diff HEAD~1..HEAD "Revisa el último commit"`: Audita el diff del último commit con Antigravity.

### `agentrelay recover`

Recupera ejecuciones interrumpidas. En el chat de Claude Code: `/ar:recover`.

```
agentrelay recover [id]
```

Sin id, lista las ejecuciones que parecen interrumpidas. Con un id, marca como interrumpida una ejecución cuyo proceso ya no está activo y reconstruye su informe.

| Opción | Qué hace |
|---|---|
| `--cwd <dir>` | Indica el repositorio de trabajo. |

Ejemplos:

- `agentrelay recover`: Lista las ejecuciones interrumpidas.
- `agentrelay recover <id>`: Recupera la ejecución indicada si su proceso terminó.
