---
description: Pregunta al otro orquestador en solo lectura
argument-hint: <antigravity|claude> <pregunta…>
allowed-tools: Bash(agentrelay *)
disable-model-invocation: true
model: haiku
---
<!-- agentrelay:managed -->
!`agentrelay consulta $ARGUMENTS 2>&1`
