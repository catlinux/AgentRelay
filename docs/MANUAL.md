# Manual de uso de AgentRelay

[Volver al README](../README.md) · [Instalación](../INSTALL.md)

**Idea básica:** hablas con tu orquestador (por ejemplo, Claude Code) como siempre. Él piensa y revisa; AgentRelay pasa el trabajo de escribir código a una IA más barata, el **ejecutor**. Casi nunca tendrás que escribir comandos: el orquestador los usa por ti.

> En Windows (PowerShell o cmd) escribe `agentrelay.cmd` en lugar de `agentrelay`.

## 1. Los comandos: iguales en el terminal y en el chat

Cada comando se llama igual en los dos sitios y admite los mismos argumentos. En el chat de Claude Code solo hay que añadir `/ar:` delante: `agentrelay use opencode` ↔ `/ar:use opencode`. Escribe `/ar` y aparecen con autocompletado. `agentrelay help <comando>` (o `/ar:help <comando>`) explica cualquiera con opciones y ejemplos.

| Comando | Qué hace |
|---|---|
| `setup` | Instala las instrucciones globales, los comandos `/ar:` y el hook de Claude Code (una vez por equipo). |
| `start` | Prepara el proyecto y comprueba que todo funciona. |
| `init` | Añade las instrucciones de AgentRelay al proyecto (y el repositorio git si falta). |
| `use` | Cambia de IA (ejecutor, modelo, esfuerzo) o aplica un perfil. `use --list` lista todos los modelos. |
| `orden` | Muestra o cambia el orden del enrutado con nombres claros, con el estado de cada IA y de cada cuenta de ChatGPT: `orden pago deepseek-pro-go`, `orden gratis antigravity antigravity:claude-sonnet-4-6`, `orden reset`. |
| `cuota` | Cuánto queda en cada cuenta de ChatGPT (porcentaje y hora de renovación, consultado en directo) y si Antigravity está agotada. |
| `cuenta` | Cuentas de ChatGPT (OpenAI 1/2/3): `cuenta` las lista e inicia sesión, `cuenta nueva openai` añade otra, `cuenta openai 2` inicia sesión en la 2, `cuenta quitar openai 2` la borra. |
| `status` | En qué punto está el proyecto y qué hacer ahora. |
| `list` · `show [id]` | Tareas delegadas y el informe de una. |
| `review <id> --decision …` | Acepta, corrige, escala o rechaza una tarea. |
| `run <tarea.json>` | Delega una tarea a mano. |
| `check [id]` · `recover [id]` | Repite las validaciones · recupera tareas interrumpidas. |
| `doctor [--fix]` | Diagnostica el entorno y arregla lo seguro. |
| `login` · `login opencode` · `login --api` | Conecta tu cuenta de ChatGPT; `login opencode` conecta OpenCode; `login --api` guarda el respaldo por API de pago de Luna. |
| `config` · `set` · `unset` | Ver o cambiar ajustes sueltos. |
| `executors add` | Instala un ejecutor opcional. |
| `update [--yes]` | Actualiza AgentRelay. |
| `help [comando]` | Ayuda. |

Solo en el terminal: `watch` (sigue en directo lo que hace el ejecutor; en el chat no se puede seguir en directo) y `hook` (uso interno de Claude Code). En el chat, los comandos que cambian algo (`setup`, `init`, `start`, `update`) explican qué harían y se aplican añadiendo `--yes`.

## 2. Empezar

**Una vez, después de instalar** ([INSTALL.md](../INSTALL.md)):

```sh
agentrelay setup
```

**En cada proyecto**, en su carpeta:

```sh
agentrelay start
```

Prepara la carpeta (git y las instrucciones para el orquestador), deja el repositorio limpio con un commit si hace falta, comprueba que todo funciona y te da un mensaje para pegar en el chat del orquestador. Después pídele el trabajo en lenguaje normal: «Añade un formulario de contacto con validación».

Las instrucciones de `setup` solo se cargan en **sesiones nuevas** de Claude Code: tras instalar, ciérralo y ábrelo de nuevo. En otra terminal, `agentrelay watch` te deja ver trabajar al ejecutor.

## 3. Cambiar de IA

```sh
agentrelay use                       # interactivo: te pregunta con números
agentrelay use opencode              # directo: ejecutor (con su modelo por defecto)
agentrelay use codex gpt-5.5 alto    # ejecutor, modelo y esfuerzo, en cualquier orden
agentrelay use bajo                  # solo el esfuerzo
agentrelay use --list                # todos los modelos, con el esfuerzo que admite cada uno
```

Esfuerzos: `bajo`, `medio`, `alto`, `extremo`, `máximo` (o `low`, `medium`, `high`, `xhigh`, `max`). Usa el más bajo que funcione: gasta menos.

**Perfiles:** `agentrelay use --save gratis` guarda la combinación actual; `agentrelay use gratis` la aplica.

**Solo para este proyecto:** añade `--local` (`agentrelay use --local opencode`). Se guarda en `agentrelay.config.json` del proyecto y tiene prioridad sobre tu ajuste general. Si el proyecto ya fija un ajuste que acabas de cambiar, `use` te avisa de que no tendrá efecto allí.

| Ejecutor | Qué necesita | Cómo se conecta |
|---|---|---|
| `codex` (por defecto) | Cuenta de ChatGPT (vale la gratuita) o clave de API de OpenAI. Viene incluido. | `agentrelay login` |
| `opencode` | Modelos gratuitos y de pago de OpenCode Zen, Mistral, OpenRouter, Z.AI y DeepSeek. Se instala con `agentrelay executors add opencode`. | `agentrelay login opencode` (abre el asistente de OpenCode para elegir proveedor; también puedes conectar con su variable de entorno) |

AgentRelay comprueba antes de cada tarea que el modelo existe para el ejecutor elegido (`agentrelay doctor` también): así un modelo de DeepSeek con Codex falla al instante con un mensaje claro y no gasta intentos.

### Luna: cuota gratuita y respaldo por API de pago

Luna (Codex) gasta la cuota gratuita de tus cuentas de ChatGPT. Para no quedarte parado cuando se agotan, puedes guardar una clave de API de OpenAI como **respaldo**:

```sh
agentrelay login --api          # pega tu clave (no se muestra); o: printenv OPENAI_API_KEY | agentrelay login --api
agentrelay login --api --remove # quita el respaldo
```

La clave se guarda en un perfil propio de AgentRelay (`~/.agentrelay/codex-api/`): **tu sesión de ChatGPT no se toca**. Hay un único perfil de API: no se rotan claves. Después funciona sola:

- Cada tarea prueba **primero las cuentas gratuitas** de ChatGPT (ver [Varias cuentas de ChatGPT](#varias-cuentas-de-chatgpt-openai-123)). Solo si todas están agotadas repite ese intento con la API de pago y lo avisa en el informe.
- Toma la hora de restablecimiento del servidor de Codex; si no responde, del texto del error; y si no hay ninguna, vuelve a probar las gratuitas a los 10 minutos. Guarda en `quota.json` cuándo se agotó y cuándo se restableció. Mientras no llegue esa hora usa la API; al llegar, **vuelve a la gratuita** sin que hagas nada.
- `agentrelay doctor` muestra si el respaldo está configurado y, si la cuota está agotada, hasta cuándo. Sin respaldo no cambia nada: el aviso de cuota te propone alternativas.
- Se desactiva con `agentrelay set executor.apiFallback false --local`. Con el enrutado automático no se usa este respaldo: Luna por API ya está en la lista. Sin enrutado, solo actúa cuando todas las cuentas están agotadas. Solo se gasta dinero si tú has guardado la clave.

### Varias cuentas de ChatGPT (OpenAI 1/2/3)

Puedes tener hasta tres cuentas personales de ChatGPT, mostradas como OpenAI 1, OpenAI 2 y OpenAI 3 según su posición en la lista. **OpenAI 1 es la principal**: usa la sesión normal de Codex (`~/.codex`), compartida con la extensión de Codex de VS Code. Las otras guardan su sesión en carpetas propias (`~/.agentrelay/cuentas/luna/…`, vía `CODEX_HOME`), cada una con su registro de cuota.

```sh
agentrelay cuenta                    # lista las cuentas con correo y cuota restante; en un terminal, pregunta en cuál iniciar sesión
agentrelay cuenta nueva openai       # añade otra: abre el navegador; con --device, usa un código de dispositivo
agentrelay cuenta openai 2           # inicia sesión en la 2 si le hace falta
agentrelay cuenta quitar openai 2    # la borra con su sesión; la principal no se puede quitar
```

La cuarta se rechaza. En el chat es `/ar:cuenta`.

**Selección:** ya no hay una cuenta «en uso» que elijas para las tareas. Antes de cada intento se usa siempre la primera disponible (1 → 2 → 3). Si la cuota se agota en plena tarea, la cuenta se marca y el intento se repite con la siguiente, sin gastar reintentos; el cambio se ve en `watch` y en el informe.

Una cuenta agotada no recibe tareas ni consultas del orquestador hasta su fecha de recuperación. Al llegar, se confirma gratis con el servidor de Codex antes de darle una tarea y, si sigue agotada, se guarda la nueva fecha. El comando manual `agentrelay cuota` sí consulta en directo todas las cuentas. La fecha de recuperación sale del servidor de Codex; si no responde, del texto del error; y si no hay ninguna, es una espera estimada (10, 30 y 60 minutos) que se muestra como sin fecha conocida. Se admiten renovaciones de hasta 35 días.

Solo con todas las cuentas agotadas se sigue con el resto del enrutado (Antigravity, pago) si `routing.mode` es `auto`; sin enrutado, actúa entonces el respaldo por API de pago (`agentrelay login --api`).

**Estados:** `agentrelay status` (también en `ESTADO.md`; solo el registro guardado, sin consultas en directo) y `agentrelay orden` (una línea por cuenta bajo la entrada de ChatGPT) los muestran así, con fecha `dd-mm-aaaa hh:mm` en hora local:

```
OpenAI 1: Disponible
OpenAI 1: No disponible hasta 03-12-2026 09:30
OpenAI 2: No disponible; se vuelve a comprobar a las 14:20 (sin fecha de recuperación conocida)
OpenAI 2: Sesión caducada → agentrelay cuenta openai 2
```

`status` solo muestra el bloque si Codex está configurado (ejecutor `codex`, enrutado `auto` o dos o más cuentas).

**Resumen diario:** la primera tarea que se delega cada día en un equipo (`agentrelay run`) muestra el estado de todas las cuentas al empezar y al terminar, y pide al orquestador que te lo enseñe. Consulta en directo (sin gastar cuota) las que no constan como agotadas o caducadas, y guarda la fecha de las que el servidor dé por agotadas.

**Consultarlo cuando quieras:** `agentrelay cuenta` (en Windows, `agentrelay.cmd cuenta`) pregunta en directo por todas y muestra correo, cuota y renovación. Si pregunta en cuál iniciar sesión, pulsa Enter para salir.

**Sesión caducada o revocada:** con dos o más cuentas se marca (no caduca sola), se avisa en `watch` y en el informe y se pasa a otra. Con una sola cuenta se avisa y todo sigue como antes. Volver a iniciar sesión (`agentrelay cuenta openai <n>` o `agentrelay login`) borra la marca.

Con una sola cuenta todo funciona como antes. Con cuentas reales se ha comprobado que una cuenta agotada se salta y la tarea gasta de la siguiente; el cambio en plena tarea todavía no.

**Condiciones de OpenAI** (leídas el 2026-11-26; es información, no consejo legal): prohíben compartir credenciales y «circumventing any rate limits or restrictions» (Terms of Use de la UE, 16-01-2026); en la API, «configure the Services to avoid Usage Limits» (Services Agreement 3.3(i)). Permiten usar Codex CLI con la sesión de ChatGPT y Codex con clave de API propia. No regulan cuántas cuentas puede tener una persona ni cambiar entre cuentas propias al agotarse una. El riesgo: según cómo interprete OpenAI «restrictions», la suspensión de una o de todas las cuentas. La decisión es tuya.

### Acceso a internet del ejecutor
Los ejecutores pueden consultar páginas y APIs (por ejemplo, extraer datos de Wowhead). Codex corre en un sandbox que por defecto tiene la red cerrada: AgentRelay la abre con `sandbox_workspace_write.network_access=true`. OpenCode no tiene sandbox y no necesita nada. Se desactiva con `agentrelay set executor.network false`.

- En Windows, dentro del sandbox de Codex fallan `curl`, `curl.exe` e `Invoke-WebRequest` (error TLS de schannel): el ejecutor recibe la regla de usar Node (`fetch`). Si escribes la tarea a mano, indícale el script en Node y los campos que quieres.
- Wowhead: `https://nether.wowhead.com/tooltip/item/<id>` devuelve JSON (también `spell`, `npc`, `quest`…). Las páginas normales responden a peticiones simples, pero un navegador automatizado (Playwright) recibe un 403: no hace falta navegador.
- Comprobado con Luna y con OpenCode/DeepSeek en Windows. En Linux no está comprobado todavía.

### Codex sin aislamiento (VS Code en Flatpak)
Dentro del Flatpak de VS Code, Codex no puede crear su sandbox y falla con `bwrap: No permissions to create a new namespace`. Si necesitas Codex en ese equipo, añade en `~/.agentrelay/config.json`:

```json
"executor": { "sandbox": false }
```

Si el archivo ya tiene el bloque `executor`, pon la clave dentro. Con `false`, Codex puede leer y modificar todo lo que alcance tu usuario (no solo el repositorio) y `executor.network` no le corta la red. Solo se admite en el archivo personal: en `agentrelay.config.json` se ignora con un aviso, para que un repositorio no pueda quitar el aislamiento. `agentrelay doctor` avisa mientras esté desactivado. Para recuperarlo, quita la línea. La alternativa que lo conserva es instalar VS Code sin Flatpak.

### IA gratuitas y su cuota
- **Luna** (Codex con tu cuenta de ChatGPT). `agentrelay cuota` pregunta al servidor local de Codex (`account/rateLimits/read`), sin gastar peticiones, y muestra el porcentaje que queda de cada ventana y cuándo se renueva. En el plan gratuito es una ventana de 30 días. Puedes tener hasta tres cuentas de ChatGPT (OpenAI 1/2/3), cada una con su carpeta y su propio registro de cuota; el enrutado las recorre en orden. Ver [Varias cuentas de ChatGPT](#varias-cuentas-de-chatgpt-openai-123).
- **Antigravity** (`agy`, con tu cuenta de Google). Tiene un cupo semanal para Gemini y, con la suscripción Google AI Pro (`agentrelay orden plan pro`), otro para Claude Sonnet 5.5. `agy` no permite consultar la cuota fuera de su ventana, así que `agentrelay cuota` muestra lo que dejó registrado el último error; el porcentaje exacto se ve con `/usage` dentro de `agy`. Se instala con `curl -fsSL https://antigravity.google/cli/install.sh | bash` y se conecta con `agentrelay login antigravity`. Trabaja sin pedir permisos (`--dangerously-skip-permissions`) y sin sandbox, como OpenCode con `--auto`: delega solo en repositorios donde eso sea aceptable.
- **OpenCode** queda para DeepSeek de pago. Puedes añadir modelos `-free` de OpenCode Go a `routing.freeOrder` (`agentrelay orden gratis antigravity cat-jam`), pero no publican su cuota.

Cuando una IA indica que se agotó, queda marcada hasta la hora de recuperación; si no la da, se reintenta a los 10, 30 y 60 minutos (en las cuentas de ChatGPT se muestra como sin fecha conocida). Un éxito restablece la marca. El registro es de cada equipo (`~/.agentrelay/quota.json`), y cada cuenta de ChatGPT tiene el suyo.

### Enrutado automático
Está desactivado por defecto (`routing.mode: "off"`): se usa siempre el ejecutor configurado. Actívalo con `agentrelay set routing auto` (o `--local` para un proyecto). Cada tarea empieza por el primer candidato disponible, en este orden:

1. Luna con la cuota gratuita de ChatGPT: recorre las cuentas OpenAI 1 → 2 → 3 antes de pasar a la siguiente IA. Si Codex usa una clave de API en vez de la cuenta de ChatGPT, se omite porque es de pago.
2. Las gratuitas de `routing.freeOrder`, en el orden indicado; por defecto solo Antigravity con Gemini (`antigravity:auto`); con `agentrelay orden plan pro` se añade Claude Sonnet 5.5 (`antigravity:claude-sonnet-5-5`), cada una con su cupo semanal.
3. La IA de pago de `routing.paidOrder`, por defecto solo DeepSeek V4.1 Flash de OpenCode Go (cupo de tu suscripción). Se cambia con `agentrelay orden pago <nombre>`; Luna por API (`luna-api`, con la clave de `agentrelay login --api`) no tiene tope de gasto.

**Cómo cambiarlo, fácil:** `agentrelay orden` muestra el orden actual con el estado de cada IA (agotada hasta cuándo, sin configurar) y una línea por cada cuenta de ChatGPT. `agentrelay orden pago <nombre>` cambia la IA de pago (con varios nombres, la lista exacta en ese orden); `agentrelay orden gratis <nombres>` fija las gratuitas (`antigravity`, `antigravity:<modelo>` o modelos `-free` de OpenCode Go); `agentrelay orden reset` vuelve al orden por defecto. Los nombres de pago son: `deepseek-flash-go` y `deepseek-pro-go` (tu suscripción de OpenCode Go), `deepseek-flash-api` y `deepseek-pro-api` (API directa de DeepSeek, con su propio saldo), `luna-go` (Luna por OpenCode Go) y `luna-api` (Luna por la API de OpenAI, con la clave de `agentrelay login --api`). Luna con la cuenta de ChatGPT (`luna-chatgpt`) va siempre la primera mientras haya cuota. Los mismos nombres sirven como atajos de `agentrelay use` (`use deepseek-flash-go`) para fijar el ejecutor cuando el enrutado está apagado.

Si durante una tarea se agota la cuota, el proveedor devuelve un límite de velocidad («Rate limit exceeded»), faltan credenciales o el modelo ya no existe, Cada **gratuita** se prueba dos veces seguidas (con 5 s de pausa) si falla por cuota, saldo, límite de velocidad o un fallo pasajero de conexión, y a la segunda salta a la siguiente; si el error ya dice cuándo se restablece la cuota, salta sin reintentar. La **IA de pago** se prueba hasta tres veces (pausas de 5 y 15 s) solo ante un fallo pasajero (límite de velocidad, red, 502/503/504, saturación); un error definitivo (saldo insuficiente, credenciales, modelo inexistente) la detiene a la primera. Si la IA de pago sigue fallando, la tarea **se detiene y se te pregunta qué IA usar**: nunca continúa sola con otra. Si falta la sesión o el modelo ya no existe, salta sin reintentar. El informe de una tarea detenida pide preguntar al usuario (nunca se continúa con otra IA sin su decisión). Cada tarea nueva empieza de nuevo por arriba y vuelve a los gratuitos cuando estén disponibles. `agentrelay watch` muestra los cambios (⇄); el informe incluye la sección «Enrutado» con los cambios, si hubo gasto y el aviso de privacidad. Una tarea que fija `model` no se enruta.

### Conectar OpenCode Go y cambiar de cuenta

OpenCode Go se conecta con una **clave de API**, no con un login por código de dispositivo. Copia la clave en la consola de OpenCode (https://opencode.ai/console) con la cuenta que tenga la suscripción Go; si esa dirección no abre, prueba https://opencode.ai/zen. Hace falta OpenCode 2.x (`opencode --version`).

```sh
opencode auth login     # elige «OpenCode Go» en la lista y pega la clave
```

En Windows/PowerShell el comando es `opencode.cmd`.

**Cambiar de cuenta o de clave:** `opencode auth list` muestra lo guardado; `opencode auth logout` abre un selector donde eliges el proveedor o la cuenta que sobra; después `opencode auth login` otra vez con la clave de la cuenta nueva. La documentación de OpenCode no describe cómo reemplazar una clave guardada: esta secuencia es la que se ha comprobado que funciona. Con varias cuentas del mismo proveedor, `opencode auth switch` cambia la activa.

**Comprobar:** `agentrelay orden` (en Windows, `agentrelay.cmd orden`) debe mostrar la línea «DeepSeek Flash · suscripción de OpenCode Go» como `disponible`, no `sin configurar`.

`agentrelay login opencode` no acepta `--device`: solo abre el asistente `opencode auth login`.

## 4. Revisar y decidir

Normalmente lo hace el orquestador, pero puedes hacerlo tú:

```sh
agentrelay list                     # tareas y su estado
agentrelay show                     # informe de la última (diff, pruebas, informe del ejecutor)
agentrelay review <id> --decision accept                           # vale (repite las pruebas antes)
agentrelay review <id> --decision fix --feedback "falta el caso vacío"
agentrelay review <id> --decision escalate                         # lo hará el orquestador
agentrelay review <id> --decision reject                           # descartar
```

AgentRelay **nunca** hace commits ni push: los cambios quedan en tu carpeta. Si el ejecutor no devuelve su informe estructurado, o cambia archivos que no declaró, el informe lo avisa arriba.

`agentrelay status` resume rama, IA en uso, tareas por revisar y **qué hacer ahora**; se guarda también en `.agentrelay/ESTADO.md`, que el orquestador lee al empezar.

### Dos orquestadores y revisión cruzada

Puedes trabajar con Claude Code y con Antigravity en el mismo proyecto. Para que uno retome lo del otro sin que le expliques nada:

```
agentrelay setup --antigravity          # una vez: prepara ~/.gemini/config (instrucciones, skill y hook)
agentrelay nota "hecho X, queda Y"      # deja una nota para el otro orquestador
agentrelay turno [tomar|soltar]         # quién trabaja ahora; run y review respetan el turno de las últimas 2 h
agentrelay consulta claude "…"          # pregunta al otro en solo lectura, sobre una copia temporal
```

Al abrir una sesión nueva, un hook le enseña al orquestador el turno, las últimas notas y lo pendiente de revisar. Con `agentrelay doctor` compruebas que Antigravity está preparado.

La **revisión cruzada** hace que, antes de decidir, otro modelo de una familia distinta a la del ejecutor lea el diff en solo lectura y dé un veredicto (`ok`, `dudas` o `rechazar`) que sale en el informe:

```
agentrelay set revision-cruzada selective   # off (por defecto) | selective (tareas complejas o 5 archivos o más) | always
agentrelay set revisor claude               # antigravity (por defecto) o claude, con modelo opcional (claude:opus)
```

El revisor ve el diff completo del árbol, así que conviene tener commiteado lo que no sea de la tarea. Esquema completo en [FUNCIONAMIENTO.md](FUNCIONAMIENTO.md).

## 5. Cuando algo falla

**Primer paso siempre:** `agentrelay doctor` (`--fix` aplica los arreglos seguros, preguntando antes de cada uno).

| Problema | Solución |
|---|---|
| «no es un repositorio git» | `agentrelay start` (o `init`) |
| «No hay sesión» de Codex | `agentrelay login` (sin navegador: `login --device`) |
| El repositorio tiene cambios sin confirmar | Haz commit antes de delegar |
| El modelo «X» no está disponible para el ejecutor Y | Mira de dónde sale con `agentrelay config` y cámbialo con `agentrelay use` |
| Tarea colgada (`running (¿interrumpida?)`) | `agentrelay recover` y `recover <id>` |
| Instrucciones desactualizadas tras actualizar | `agentrelay setup` y, en el proyecto, `agentrelay init` |
| En Windows, errores de `sed`, `dirname` o `uname` | Usa `agentrelay.cmd` |
| Ejecutor no instalado | `agentrelay executors add <nombre>` |
| El ejecutor no puede acceder a internet | Comprueba `executor.network` (debe ser `true`); en Windows pídele Node `fetch`, no `curl` |
| Codex falla en Windows con «apply deny-read ACLs» | Ya no debería ocurrir: AgentRelay lanza Codex con `windows.sandbox=unelevated`. Si aparece, `agentrelay update` |

Con una clave de API en Codex se **sustituye la sesión de ChatGPT**: para volver a la cuenta, `agentrelay login`.

## 6. Delegar a mano (sin orquestador)

Útil para probar. Escribe la tarea en un JSON y lánzala con `agentrelay run tarea.json`:

```json
{
  "objective": "Añade y exporta slugify(text) en src/text.js.",
  "files": ["src/text.js", "test/text.test.js"],
  "acceptanceCriteria": ["slugify('Hola Mundo') devuelve 'hola-mundo'"],
  "validation": ["npm test"],
  "doNotModify": ["package.json"]
}
```

| Campo | Para qué |
|---|---|
| `objective` | **Obligatorio.** Qué hay que conseguir. |
| `context` | Lo que el ejecutor debe saber: tecnología, convenciones, decisiones tomadas. |
| `files` · `doNotModify` | Archivos que puede tocar · prohibidos (si acaba en `/`, una carpeta). |
| `constraints` · `acceptanceCriteria` | Restricciones · cómo saber que está bien. |
| `validation` | Comandos que comprueban el resultado (`npm test`…). |
| `complexity` | `trivial`, `normal` (por defecto) o `complex`. |
| `effort` · `model` | Opcionales: esfuerzo y modelo solo para esta tarea. |
| `executor` | Opcional: `opencode`, `antigravity`, `codex` o `claude`. Ejecuta esta tarea con ese ejecutor aunque la configuración diga otro y sin enrutado automático (por ejemplo, para encargar un trabajo puntual al otro orquestador). |

Prueba completa con el proyecto de ejemplo: [examples/demo](../examples/demo) y [examples/demo-task.json](../examples/demo-task.json). Si algo falla, el ejecutor recibe los errores y lo corrige solo, hasta 2 veces; después la tarea pasa al orquestador.

## 7. Configuración

`agentrelay use` cubre lo habitual. Para el resto: `agentrelay config` (valores en uso y de qué archivo sale cada uno), `config path`, `config init`.

| Archivo | Para qué |
|---|---|
| `~/.agentrelay/config.json` | Tus ajustes generales y tus perfiles. |
| `agentrelay.config.json` (en el proyecto) | Lo que cambia solo en ese proyecto. Se añade a `.gitignore`. |

Admiten comentarios `//`. Los más útiles: `executor.timeoutSeconds` (por defecto 1200 s) y `validation.commands` (comandos que se ejecutan en todas las tareas, por ejemplo `["npm test"]`). Opciones comunes de casi todos los comandos: `-q`, `-v`, `--json`.
