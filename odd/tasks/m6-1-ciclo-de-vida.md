# M6.1 · Ciclo de vida del pedido

Objetivo: crear, modificar, mover y consultar pedidos en Postgres, con una sola función de transición y su historial.
Rama: `claude/m6-1-ciclo-de-vida`. Entrega: `single-pr`. Pruebas: Jest (`pnpm test`, `pnpm test:integration`).

## Specs

Pendiente de completar antes de escribir código.

## Tasks

- [ ] **T1**: por definir.

## Log

- **L1** (2026-12-27). Fila del lote 2 en `docs/plan.md`, literal:

  > | ID | Nombre | Modo | Depende de | Integración |
  > | --- | --- | --- | --- | --- |
  > | M6.1 | `m6-1-ciclo-de-vida` | Paralelo | C2 | Sí |

  Sección, literal:

  > **M6.1 · Ciclo de vida**
  >
  > - [ ] Función única de transición con su tabla e historial
  > - [ ] Crear, consultar, cancelar y modificar, como servicio del módulo `orders`
  > - [ ] Por aprobar cuando supera $300.000
  > - [ ] Al entrar en confirmado, una sola comanda y una sola confirmación
  > - [ ] Registro de quién cerró el pedido
  >
  > **Cubre** F-04 a F-07, F-21, F-23. **Pruebas** T-16, T-18 a T-22, T-25, T-29.

- **L2.** Carril A toma la funcionalidad, 2026-12-27 16:07 UTC.
