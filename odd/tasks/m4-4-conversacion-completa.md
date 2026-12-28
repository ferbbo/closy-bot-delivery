# M4.4 · Conversación completa

Objetivo: que el agente real atienda el turno, y demostrar el flujo del webhook a la respuesta en el outbox, con pedido y comanda.
Rama `claude/m4-4-conversacion-completa` · Entrega `single-pr` · Pruebas: `pnpm test`, `pnpm test:integration` y `pnpm test:conversations`

## Log

### L1 · La funcionalidad en el plan

| M4.4 | `m4-4-conversacion-completa` | Secuencial | M2.1, M2.2, M4.2, M4.3 | Sí |

**M4.4 · Conversación completa**

- [ ] El agente real dentro del turno, en lugar de la versión falsa
- [ ] Serie de conversaciones con los casos de ataque, los bordes y el escalamiento, incluida la devolución de D-93
- [ ] Recorrido completo: del webhook a la respuesta en el outbox, con pedido y comanda

**Cubre** F-01, F-08, F-18. **Pruebas** T-01 completa, T-26.

### L2 · 2026-12-28T00:07Z

Carril A toma la funcionalidad.
