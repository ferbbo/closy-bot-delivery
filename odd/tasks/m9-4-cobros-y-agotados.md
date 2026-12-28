# M9.4 · Cobros y agotados

Objetivo: que el encargado marque pagado, vea lo que falta por cobrar y marque agotados desde el panel.
Rama: `claude/m9-4-cobros-y-agotados`. Entrega: `single-pr`. Pruebas: Jest (`pnpm test`, `pnpm test:integration`) y Playwright (`pnpm test:panel`).

## Specs

Copiado literalmente de `docs/plan.md`, `docs/producto.md` y `docs/pruebas.md`:

- **S1.** «Marcar pagado y vista «Por cobrar»»
- **S2.** «Marcar agotados»
- **S3.** F-12: «Marcar un producto como agotado y reactivarlo». Criterio: «Se refleja en la siguiente respuesta del bot»
- **S4.** F-28: «Marcar el pedido como pagado y ver lo que falta por cobrar». Criterio: «El pago es un estado aparte (pendiente, comprobante recibido, pagado) y se marca en cualquier momento, también después de entregar. El encargado elige el medio con que se pagó, y queda quién y cuándo. La vista «Por cobrar» lista los entregados sin pagar. Si el restaurante exige pago anticipado (por defecto no), el pedido espera por aprobar hasta el pago»
- **S5.** T-40: «El pago no mueve el pedido; «Por cobrar» muestra los entregados sin pagar y los quita al marcarlos»
- **S6.** «Cada pantalla incluye sus rutas en la API y sus pruebas en navegador.»
- **S7.** De `docs/contratos/lote-4.md`: «Los componentes», «Las rutas», «Las alertas en vivo» y, en «Para cada una», M9.4 y la prueba de `MarkPaid` en M9.2. Se citan por referencia: ese documento es la fuente.

## Tasks

Ruta: todas en línea, sin motivo para delegar.

- [ ] **T1** (S1, S4 a S7): rutas de `/api/panel/payments` y sus pruebas.
- [ ] **T2** (S2, S3, S6, S7): rutas de `/api/panel/menu` y sus pruebas.
- [ ] **T3** (S1, S4 a S7): `MarkPaid` y «Por cobrar» en la web, con pruebas en navegador.
- [ ] **T4** (S2, S3, S6, S7): pantalla del menú, con pruebas en navegador.
- [ ] **T5**: documentos y cierre.

## Log

- **L1.** Fila del lote 4 en `docs/plan.md`, literal:

  > | ID | Nombre | Modo | Depende de | Integración |
  > | --- | --- | --- | --- | --- |
  > | M9.4 | `m9-4-cobros-y-agotados` | Paralelo | M9.1 | Sí |

  Sección, literal:

  > ### M9 · Panel operativo
  >
  > Cada pantalla incluye sus rutas en la API y sus pruebas en navegador.
  >
  > **M9.4 · Cobros y agotados**
  >
  > - [ ] Marcar pagado y vista «Por cobrar»
  > - [ ] Marcar agotados
  >
  > **Cubre** F-12, F-28. **Pruebas** T-40.

- **L2.** Carril A toma la funcionalidad, 2026-12-28 14:08 UTC.
