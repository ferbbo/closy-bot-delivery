# M9.2 · Pedidos y comanda

Objetivo: que el encargado vea los pedidos, los avance, y que la comanda suene al llegar.
Rama: `claude/m9-2-pedidos-y-comanda`. Entrega: `single-pr`. Pruebas: Jest (`pnpm test`, `pnpm test:integration`) y Playwright (`pnpm test:panel`).

## Specs

Copiado literalmente de `docs/plan.md`, `docs/producto.md` y `docs/pruebas.md`:

- **S1.** «Pedidos con acciones de estado, comanda con alerta sonora y comprobante junto al pedido»
- **S2.** F-07: «Cancelar antes de la preparación». Criterio: «El pedido se cancela y el panel alerta al encargado. Si ya estaba pagado, pasa al encargado para resolver la devolución»
- **S3.** F-09: «Recibir la comanda». Criterio: «Aparece en vivo con alerta sonora al confirmarse el pedido, una sola vez, con ítems, notas, dirección, total y medio de pago. Una modificación actualiza esa misma comanda, con alerta»
- **S4.** F-10: «Cambiar el estado: aprobar, en preparación, en camino, entregado, rechazar». Criterio: «Cada acción llama al único ciclo de vida. Aprobar un pedido que está por aprobar lo confirma y muestra la comanda. El pago va aparte (F-28)»
- **S5.** F-13: «Entrar con un acceso por encargado». Criterio: «Varios trabajan a la vez. Cada cambio registra quién lo hizo, y una transición repetida se rechaza»
- **S6.** T-20: «Dos encargados que hacen la misma transición a la vez: una pasa y la otra recibe el estado actual y quién lo marcó»
- **S7.** T-23: «Si el cliente cancela, el panel recibe la alerta; si ya estaba pagado, no se cancela y escala»
- **S8.** «Cada pantalla incluye sus rutas en la API y sus pruebas en navegador.»
- **S9.** De `docs/contratos/lote-4.md`: «Las alertas en vivo», «Las rutas» y, en «Para cada una», M9.2. Se citan por referencia: ese documento es la fuente.

## Tasks

Ruta: todas en línea, sin motivo para delegar.

- [x] **T1** (S1 a S9): rutas de `/api/panel/orders` y sus pruebas de integración. Commit «feat(panel): rutas de los pedidos».
- [ ] **T2** (S1 a S6, S9): tablero, comanda, acciones y detalle con comprobante, en la web.
- [ ] **T3** (S2, S3, S7, S9): sonido y avisos.
- [ ] **T4** (S8): pruebas en navegador.
- [ ] **T5**: documentos y cierre.

## Log

- **L1.** Fila del lote 4 en `docs/plan.md`, literal:

  > | ID | Nombre | Modo | Depende de | Integración |
  > | --- | --- | --- | --- | --- |
  > | M9.2 | `m9-2-pedidos-y-comanda` | Paralelo | M9.1 | Sí |

  Sección, literal:

  > ### M9 · Panel operativo
  >
  > Cada pantalla incluye sus rutas en la API y sus pruebas en navegador.
  >
  > **M9.2 · Pedidos y comanda**
  >
  > - [ ] Pedidos con acciones de estado, comanda con alerta sonora y comprobante junto al pedido
  >
  > **Cubre** F-07, F-09, F-10, F-13. **Pruebas** T-20 en el panel, T-23.

- **L2.** Carril A toma la funcionalidad, 2026-12-28 12:07 UTC.
