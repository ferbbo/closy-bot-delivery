@AGENTS.md

## Solo para Claude Code

- `AGENTS.md`, importado arriba, es la fuente única de reglas. Una regla nueva va allá, no aquí: otros agentes no leen este archivo.
- Los documentos de `docs/` no se importan a propósito, para no gastar contexto en cada sesión. Abre con Read los que indique la tabla «Qué leer según la tarea».
- Usa el modo plan antes de tocar el ciclo de vida del pedido, la reserva de conversaciones, el outbox o una migración.
- `.claude/settings.json` bloquea la lectura de `.env` y pide confirmación para `git push`. Si un permiso estorba, dilo; no lo rodees con otro comando.
- Tus preferencias personales van en `CLAUDE.local.md`, que git ignora.
