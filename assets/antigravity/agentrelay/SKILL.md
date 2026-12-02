---
name: agentrelay
description: Usa esta skill cuando el usuario pida delegar trabajo con AgentRelay, ver o revisar ejecuciones delegadas, dejar una nota al otro orquestador, tomar el turno o consultar a Claude Code.
---
<!-- agentrelay:managed -->

# AgentRelay

AgentRelay delega tareas de implementación bien acotadas a un agente ejecutor más económico mientras tú conservas la planificación, las decisiones de diseño y la revisión. En Windows usa siempre `agentrelay.cmd`.

## Flujo de una tarea

1. Comprueba que el repositorio está limpio (`git status --short` vacío).
2. Guarda la tarea en un archivo JSON **fuera del repositorio** (por ejemplo `$env:TEMP\tarea.json` en PowerShell) y ejecuta `agentrelay.cmd run $env:TEMP\tarea.json`.
3. Lee el informe con `agentrelay show <id>` y revisa el diff completo.
4. Ejecuta tú las pruebas del proyecto (`npm test` u otras) y comprueba que solo cambian los archivos esperados.
5. Decide con `agentrelay review <id> --decision accept|fix|escalate|reject` (`fix` necesita `--feedback`).
6. Tras aceptar, haz el commit.

## Formato del JSON de tarea

```json
{
  "objective": "Qué hay que conseguir, en una frase.",
  "context": "Stack, convenciones y decisiones ya tomadas.",
  "files": ["src/ejemplo.js"],
  "constraints": ["No cambiar la versión", "No usar PowerShell para editar"],
  "acceptanceCriteria": ["Tal comportamiento funciona"],
  "validation": ["npm test"],
  "doNotModify": ["package.json"],
  "effort": "low"
}
```

`effort` es opcional (`low`, `medium`, `high`, `xhigh`); usa el más bajo que no ponga en riesgo el resultado. `executor` también es opcional: por defecto se usa el configurado (OpenCode).

## Claude Code como ejecutor o auditor

No pases a Claude por tu cuenta. Solo si el usuario lo pide en lenguaje natural:

- **Que Claude haga un trabajo concreto:** tarea con `"executor": "claude"`; la revisas tú como cualquier otra.
- **Que Claude revise o audite lo hecho:** `agentrelay.cmd consulta claude --diff <pendiente|id-ejecución|commit|A..B> "<petición del usuario con contexto: criterios y archivos a mirar>"`. Sin contexto, el auditor solo ve el diff. Cuéntale el veredicto al usuario.

## Comandos útiles

| Comando | Para qué sirve |
| --- | --- |
| `agentrelay status` | Resume el estado del proyecto y el relevo. |
| `agentrelay list` | Lista las ejecuciones con su estado. |
| `agentrelay watch [id]` | Sigue en directo una ejecución. |
| `agentrelay nota "…"` | Deja una nota para el otro orquestador. |
| `agentrelay turno [tomar\|soltar]` | Muestra, toma o libera el turno. |
| `agentrelay consulta claude [--diff <qué>] "…"` | Pide una segunda opinión o una auditoría del diff, en solo lectura. |
| `agentrelay use` | Cambia de ejecutor, modelo o esfuerzo. |
| `agentrelay orden` | Muestra o cambia el orden del enrutado automático. |
| `agentrelay cuota` | Muestra la cuota disponible de cada IA. |
| `agentrelay doctor` | Comprueba el entorno y propone arreglos seguros. |
