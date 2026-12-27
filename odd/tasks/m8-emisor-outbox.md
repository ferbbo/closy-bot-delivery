# M8 · Emisor del outbox

Objetivo: guardar en el outbox lo que se le escribe al cliente y enviarlo por WhatsApp en orden, con reintentos, estados de entrega y alertas.
Rama: `claude/m8-emisor-outbox`. Entrega: `single-pr`. Pruebas: Jest (`pnpm test`, `pnpm test:integration`).

## Log

- **L1** (2026-12-27). Fila del lote 1 en `docs/plan.md`, literal:

  > | ID | Nombre | Modo | Depende de | Integración |
  > | --- | --- | --- | --- | --- |
  > | M8 | `m8-emisor-outbox` | Paralelo | C1 | Sí |

  Sección, literal:

  > ### M8 · Emisor del outbox
  >
  > - [ ] Encolar con clave de idempotencia dentro de la transacción que recibe
  > - [ ] Envío en orden, con reintentos y errores definitivos
  > - [ ] Estados de entrega y alertas de fallo
  >
  > **Cubre** F-19. **Pruebas** T-27, T-28.

- **L2.** Carril A toma la funcionalidad, 2026-12-27 08:07 UTC.
