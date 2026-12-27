# M2.1 · Turnos

Objetivo: que cada conversación reciba un turno a la vez, con su reserva, sus guardas de entrada y un cierre transaccional.
Rama `claude/m2-1-turnos` · Entrega `single-pr` · Pruebas: `pnpm test` y `pnpm test:integration`

## Specs

## Tasks

## Log

### L1 · La funcionalidad en el plan

| M2.1 | `m2-1-turnos` | Paralelo | C3 | Sí |

**M2.1 · Turnos**

- [ ] Reserva con vencimiento e identificador, topes de paralelismo (total y por restaurante) y vigilante
- [ ] Agrupación de mensajes seguidos
- [ ] Guardas de entrada y aviso de datos
- [ ] Cierre transaccional; la respuesta queda en `outbox_messages`

El agente es la versión falsa del contrato, con respuesta fija.

**Cubre** F-18, F-20, F-26, F-27. **Pruebas** T-03 a T-08, T-10, T-42.

### L2 · 2026-12-27T20:07Z

Carril A toma la funcionalidad.
