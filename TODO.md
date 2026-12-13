# TODO

Solo lo pendiente. Lo hecho está en [CHANGELOG.md](CHANGELOG.md). Versiones: [Semantic Versioning](https://semver.org/lang/es/); una versión nueva se acuerda con el usuario.

## Ahora (lo que toca hacer; `agentrelay status` enseña esta sección)

- [ ] **Incorporar y repartir los dos arreglos de Antigravity hechos el 2026-12-13 desde una sesión de Claude Code de AllLearn** (pedidos por Marc: allí fallaba la delegación del diseño a Gemini): `5b5e637` (la sesión de `agy` guardada en el almacén de credenciales daba «no tiene sesión») y `4a7b8b6` (`--effort` chocaba con los modelos que llevan el esfuerzo en el nombre). Están en `main` sin subir, anotados en CHANGELOG «Sin publicar», con `npm test` en verde. Falta: revisarlos, subirlos (push con el visto bueno de Marc) y ejecutar `agentrelay update` en el PC, el Debian de casa y los VPS. La copia instalada del PC sigue sin ellos.

Necesitan al usuario en casa o una clave:

- [ ] Probar `agentrelay start` en Taller con el orquestador y ajustar lo que falle.
- [ ] Probar con una clave real el respaldo de Luna por API (`agentrelay login --api`) y, cuando se agote la cuota gratuita, el cambio automático y la vuelta a la gratuita; confirmar el texto real del error de Codex para afinar `parseQuotaReset`.
- [ ] Probar los instaladores en equipos reales: compilar el `.exe` de Windows con Inno Setup y probarlo; probar `install-gui.sh` y el `.deb` en Debian/Ubuntu con pantalla. Después, decidir si se publican en una release de GitHub.
- [ ] Probar el flujo de un usuario nuevo (clon limpio, sin configuración previa) y dejarlo documentado. Windows y Linux (Debian) probados en la 0.0.2; falta rehacerlo con la 0.2.
- [ ] Comprobar en Linux (Debian y VPS) que `executor.network` abre la red del sandbox de Codex; en Windows ya está probado.
- [ ] **Antigravity: primera tarea real revisada** con `agentrelay use antigravity` (la del Cofre de Kolkar quedó a medias): comprobar el informe, que `watch` muestra los archivos que cambia y el texto real del error cuando se agota un cupo semanal. Después, probar Claude Sonnet 4.6 (`agentrelay use antigravity claude-sonnet-4-6`).
- [ ] **Antigravity con cuenta Google AI Pro:** comprobar con `agy models` el id real de Claude Sonnet 5.5 (hoy `claude-sonnet-5-5`, sin verificar), `/usage` y el texto del error de cupo; decidir si se contrata Pro para usar Antigravity como ejecutor fuerte, revisor y orquestador (estudio en `.agents/plans/antigravity-orquestador/antigravity-orquestador.ESTUDIO.md`).
- [ ] Comprobar en una sesión nueva de Antigravity que el hook `SessionStart` de `~/.gemini/config/hooks.json` se ejecuta e inyecta el relevo; Antigravity no admite el recordatorio de delegar al editar (su `PreToolUse` exige `decision`).
- [ ] Antigravity: `agy` avisa de que `--mode plan` no hace nada con `--disable-slash-commands` (la consulta y la revisión cruzada dependen de la copia temporal para el solo lectura); decidir si se quita ese indicador.
- [ ] Repo `dotclaude` (permiso aparte): generar `~/.gemini/config/GEMINI.md` con las reglas globales y actualizar la copia del bloque de AgentRelay de su `CLAUDE.base.md`; después, `sincronizar.sh` y `agentrelay update` cuando se suba esta rama.
- [ ] Antigravity en Windows: instalador, ruta de `agy` y `login antigravity`.
- [ ] Antigravity: buscar cómo leer la cuota sin abrir `agy` (hoy solo `/usage` dentro; `-p "/usage"` no sirve). Varias cuentas: `agy` no permite cambiar su carpeta de sesión.
- [ ] Varias cuentas de ChatGPT: comprobar con un caso real el cambio de cuenta al agotarse la cuota en plena tarea.
- [ ] Probar `references` en una tarea real de un proyecto web con una guía de diseño.
- [ ] `agentrelay login` con una sesión ya abierta dice «ejecuta codex logout», pero `codex` no está en el PATH (va dentro de AgentRelay): dar la ruta completa o añadir `agentrelay logout`.
- [ ] Comparar DeepSeek V4 Flash y Pro como ejecutores de pago en tareas reales.
- [ ] **Varias cuentas de OpenCode: completar.** Hecho el núcleo (`src/cuentas-opencode.js` y la rotación en el orquestador). Falta lo de `.agents/plans/cuentas-opencode/cuentas-opencode.PLAN.md`: `agentrelay cuenta opencode`, documentación y corregir docs/DISENO.md. Después, comprobar con un agotamiento real el texto del error de OpenCode Go.
- [x] El test de `alternatives` «sin Antigravity instalado explica cómo instalarlo…» falla en Windows: espera la orden de Linux (`install.sh | bash`).


Mejoras acordadas:

- [ ] Una cuenta de ChatGPT creada sin completar el inicio de sesión (p. ej. al cortar `cuenta nueva openai`) queda en la lista: `orden` y `status` la muestran «Disponible» y `cuota` sugiere `agentrelay login` en lugar de `agentrelay cuenta openai <n>`.
- [ ] **Fallo de AgentRelay: con `--allow-dirty`, la comprobación de alcance cuenta los cambios previos sin commit como modificados por el ejecutor**; si están en `doNotModify`, el ejecutor los «corrige» revirtiéndolos (en la tarea 20261126-190956-f238 ejecutó `git checkout -- TODO.md` y `rm -rf` de un plan sin commit). Falta: comparar con el estado del árbol al empezar (no con HEAD) y prohibir al ejecutor `git checkout`, `git restore`, `git stash` y `rm -rf` de archivos que no ha creado él.
- [ ] **Credencial caducada de OpenCode: mostrarla en `agentrelay orden`.** El reconocimiento, la marca, la rotación y el aviso en `watch` e informe ya están hechos; `orden` solo muestra el estado de la entrada, no el de cada credencial. Falta también comprobarlo con una clave caducada real. Ver el paso 6 de `.agents/plans/cuentas-opencode/cuentas-opencode.PLAN.md`.
- [ ] **Cambiar de cuenta de OpenCode Go con un solo comando** (p. ej. `agentrelay cuenta go [<n>]`, como `cuenta` para Luna): listar las claves guardadas de OpenCode Go con su etiqueta, marcar la activa y cambiarla con `opencode auth switch`; `orden` debe mostrar qué cuenta está activa. Hoy hay que hacer `logout` y `login` a mano. Dos cuentas previstas: marc.catlinux (actual) y msanchogin (la anterior). Falta guardar la segunda clave con otra etiqueta y comprobar que `auth switch` la selecciona.
- [ ] **Cambiar la IA de pago de OpenCode entre DeepSeek V4.1 Flash y GPT-6 Luna** sin editar la configuración: ya existen `agentrelay orden pago deepseek-flash-go` / `luna-go` y el menú de `agentrelay orden`; comprobar que `luna-go` funciona con la cuenta de Go y documentarlo en el manual.
- [ ] Grok Build (xAI) como ejecutor: **en espera, no se integra por ahora**. Técnicamente encaja (`grok -p` y `--output-format streaming-json`), pero la cuota gratuita no está publicada y es dudosa (necesita una suscripción de X), y en julio de 2026 se descubrió que subía repositorios enteros con `.env` a xAI. Reabrir si xAI publica la cuota gratuita y aclara la privacidad.

- [ ] Afinar la detección de cuota agotada con el texto real de cada ejecutor (Antigravity y OpenCode se detectan hoy con patrones genéricos).
- [ ] Prueba intermitente: `codex: registra la hora de reset conocida y cambia a la API` (test/codex-quota-reset.test.js) falla de vez en cuando con la máquina cargada; investigar la causa (probablemente temporización).
- [ ] Normas del proyecto para el ejecutor: `init` crea un AGENTS.md que remite a CLAUDE.md solo si AGENTS.md no existe. Pendiente decidir qué hacer con un CLAUDE.md con reglas propias junto a un AGENTS.md ajeno que no lo importa, y con las importaciones `@archivo` de CLAUDE.md. Verificar con una ejecución real de Codex que obedece la remisión a CLAUDE.md.
- Descartado tras la auditoría (no aporta a un relevo y gasta cuota o abre riesgos): buscador de skills, MCP builder y navegador para el ejecutor, y cargar reglas de diseño en cada tarea (se cubre con `references`).
- [ ] Alternativa con nvm en el instalador de Linux para distribuciones sin `apt` (decidir con el usuario).

Detectado al instalar en Arch con VS Code en Flatpak (2026-11-25), pendiente de decidir:

- [ ] `executors add opencode` instala `opencode-ai@1`, pero las varias cuentas de OpenCode necesitan OpenCode 2.x (`@opencode/cli`): actualizar el catálogo.
- [ ] Probar una tarea real de Codex con `executor.sandbox: false` cuando haya una cuenta conectada.
- [ ] `executor.extraArgs` de Codex (`-c windows.sandbox=unelevated`) se conserva al cambiar `executor.type` a `opencode`, donde `-c` significa `--continue`: descartar los argumentos ajenos al ejecutor o avisar.
- [ ] Codex no puede crear su sandbox dentro de Flatpak (`bwrap: No permissions to create a new namespace`; `features.use_legacy_landlock` tampoco sirve en 0.159.2): que `doctor` lo detecte y sugiera la solución.
- [ ] `agentrelay orden` muestra como `disponible` ejecutores sin instalar o sin cuenta.
- [ ] `installer/debian/install.sh` rechaza un clon cuyo `origin` use un alias SSH.

## Más adelante

- Instalador para macOS (`.pkg`) y probar el flujo completo en macOS.
- Extensión de VS Code: panel de solo lectura (ejecuciones, actividad en directo, informe y diff archivo a archivo), botones de revisión que registren quién decide, barra de estado, empaquetado `.vsix` y clave en el almacén seguro; decidir si vive en este repositorio o en otro.
- Varias tareas en paralelo en worktrees separados.
- Reanudar la sesión del ejecutor en la autorrevisión y en las correcciones.
- Instrucciones de delegación para otros orquestadores (Codex, Cline…), no solo Claude Code.
- Integración para que el orquestador reciba el informe sin pasar por el terminal; usar AgentRelay desde el móvil.
- Registro de saldos de los proveedores cuando lo ofrezcan.
- Revisar las decisiones de autorrevisión según tamaño del diff y tipo de tarea.
- Descartados por ahora (riesgo y complejidad; reabrir si el usuario los pide): subir a un remoto en `init` y plantillas de tareas por tipo.

## 1.0.0 — Versión estable

Revisión integral, documentación completa, ejemplos y revisión de seguridad. Cuándo publicarla lo decide el orquestador cuando se cumpla esta lista.

## Donaciones

Cuando AgentRelay tenga suficiente madurez y utilidad podrán estudiarse donaciones voluntarias. Nunca desbloquearán funcionalidades.
