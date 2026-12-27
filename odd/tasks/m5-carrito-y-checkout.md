# M5 · Carrito y checkout

Objetivo: guardar en Postgres el pedido que se está armando, resumirlo por código y confirmarlo solo si el cliente leyó ese resumen.
Rama: `claude/m5-carrito-y-checkout`. Entrega: `single-pr`. Pruebas: Jest (`pnpm test`, `pnpm test:integration`).

## Specs

Pendientes de copiar.

## Tasks

Pendientes.

## Log

- **L1** (2026-12-27). Fila del lote 2 en `docs/plan.md`, literal:

  > | ID | Nombre | Modo | Depende de | Integración |
  > | --- | --- | --- | --- | --- |
  > | M5 | `m5-carrito-y-checkout` | Paralelo | C2 | Sí |

  Sección, literal:

  > ### M5 · Carrito y checkout
  >
  > - [ ] Carrito persistente con variantes, adiciones, notas y topes
  > - [ ] Dirección, tarifa y medio de pago
  > - [ ] Resumen armado por código y ligado al carrito
  >
  > **Cubre** F-02, F-03 y el resumen de F-04. **Pruebas** T-13, T-14, T-17.

- **L2.** Carril A toma la funcionalidad, 2026-12-27 14:07 UTC.
