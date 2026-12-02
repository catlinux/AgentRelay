---
description: Muestra, toma o libera el turno entre orquestadores
argument-hint: "[tomar|soltar]"
allowed-tools: Bash(agentrelay *)
disable-model-invocation: true
model: haiku
---
<!-- agentrelay:managed -->
!`agentrelay turno $ARGUMENTS 2>&1`
