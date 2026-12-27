# M6.2 · Pagos

Objetivo: comprobante, marca de pagado, «Por cobrar» y pago anticipado en Postgres, sobre el ciclo de vida de M6.1.
Rama: `claude/m6-2-pagos`. Entrega: `single-pr`. Pruebas: Jest (`pnpm test`, `pnpm test:integration`).

## Specs

Se completan antes del primer cambio de código.

## Log

- **L1** (2026-12-27). Fila del lote 2 en `docs/plan.md`, literal:

  > | ID | Nombre | Modo | Depende de | Integración |
  > | --- | --- | --- | --- | --- |
  > | M6.2 | `m6-2-pagos` | Secuencial | M6.1 | Sí |

  Sección, literal:

  > **M6.2 · Pagos**
  >
  > - [ ] Estado del pago, comprobante y marca de pagado
  > - [ ] Pago anticipado, que retiene el pedido y lo aprueba al pagarse (D-22)
  >
  > **Cubre** F-25, y F-28 en el servidor. **Pruebas** T-24, T-36, T-39, T-41.

- **L2.** Carril A toma la funcionalidad, 2026-12-27 17:05 UTC.
