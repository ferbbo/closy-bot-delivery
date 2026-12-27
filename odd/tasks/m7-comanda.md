# M7 · Comanda

Objetivo: publicar y actualizar la comanda del pedido en Postgres, dentro de la transacción de quien cambia el pedido.
Rama: `claude/m7-comanda`. Entrega: `single-pr`. Pruebas: Jest (`pnpm test`, `pnpm test:integration`).

## Log

- **L1** (2026-12-27). Fila del lote 1 en `docs/plan.md`, literal:

  > | ID | Nombre | Modo | Depende de | Integración |
  > | --- | --- | --- | --- | --- |
  > | M7 | `m7-comanda` | Paralelo | C1 | Sí |

  Sección, literal:

  > ### M7 · Comanda
  >
  > - [ ] Destino de comanda intercambiable, con el panel como único destino
  > - [ ] Servicio para publicar y actualizar la comanda dentro de la transacción que recibe
  >
  > **Cubre** F-09 en el servidor. Una segunda publicación del mismo pedido y destino no crea otra comanda. M6.1 la llama y completa T-18 y T-22.

- **L2.** Carril A toma la funcionalidad, 2026-12-27 06:07 UTC.
