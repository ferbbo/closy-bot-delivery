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
- [x] **T2** (S1 a S6, S9): tablero, comanda, acciones y detalle con comprobante, en la web. Commit «feat(panel): pantalla de pedidos y comanda».
- [x] **T3** (S2, S3, S7, S9): sonido y avisos. Mismo commit.
- [x] **T4** (S8): pruebas en navegador. Mismo commit.
- [x] **T5**: documentos y cierre.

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
- **L3.** Las pruebas se escribieron junto con el código, no antes. El RED se observó rompiéndolo a propósito, de a una rotura, y las diez hicieron fallar su prueba. En las rutas: no marcar la comanda al mover, dejar sonando una cancelada, ofrecer el mismo pedido para su comprobante y no quitar los terminados. En la web: no repetir el sonido, no sonar por uno por aprobar, no leer con `resync`, no decir por qué falló, no avisar desde otra pantalla y no decir qué versión se vio.
- **L4.** La pantalla se miró en Chromium a 1280×800, 800×1280 y 390×844. Salieron de ahí tres arreglos: un punto doble tras la hora, el medio de pago que desaparecía al llegar el comprobante (S3 lo pide siempre) y un margen.
- **L5.** `MarkPaid` no muestra nada hasta M9.4, como dice el contrato. La conversación que escala cuando el pedido ya está pagado (S7) la prueba `payments-contract.ts`; aquí se prueba la alerta y lo que ve el encargado.
- **L6.** Lint, tipos y compilación en verde. 1226 pruebas unitarias, 885 de integración y 51 conversaciones. En navegador falló una de 21, la del sonido bloqueado: Playwright lee la página como si alguien la tocara, así que a veces el navegador la dejaba sonar. Ahora la prueba imita la regla del navegador. Las 11 de pedidos pasaron tres veces seguidas con la máquina cargada.
- **L7.** RDD de `main` (`703702c`) a `14af396`, riesgo medio: riesgo, resiliencia y fiabilidad, aprobada y confirmada (`review-0e0d9ca15383c7bf`). Cinco observaciones, ninguna bloquea.
  - Corregida, con su RED en T-23: el aviso de una cancelación ya cerrado volvía a salir al regresar de ver un pedido. También se liberan los botones aunque falle armar el mensaje de error.
  - Se dejan: una lectura que nunca termina no puede ocurrir, porque `callApi` corta a los 15 s; y todo fallo de la red llega como `ApiError`, así que el mensaje de «no respondió» sí sale.
- **L8.** RDD de `14af396` a la corrección, riesgo medio: fiabilidad, aprobada y confirmada (`review-0fe17b7efa246268`). Tres observaciones que no bloquean. Se dejan: releer la lista nunca falla, por contrato de `use-live-read.ts`, y dos toques de una persona no caben en el mismo dibujo de la pantalla. Que los botones se liberen si falla armar el mensaje no tiene prueba propia. Después solo cambian documentos.
- **L9.** Riesgo: ninguno de la lista. Rutas y pantalla nuevas; no cambia ningún contrato, migración ni dependencia. Cierre del carril A, 2026-12-28.
