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

- [x] **T1** (S1, S4 a S7): rutas de `/api/panel/payments` y sus pruebas. Commits `9786b6b`, `ac9bb8d` y `a201d73`.
- [x] **T2** (S2, S3, S6, S7): rutas de `/api/panel/menu` y sus pruebas. Commit `9786b6b`.
- [x] **T3** (S1, S4 a S7): `MarkPaid` y «Por cobrar» en la web, con pruebas en navegador. Commits `8399805`, `23201d8` y `6ce2f1e`.
- [x] **T4** (S2, S3, S6, S7): pantalla del menú, con pruebas en navegador. Commits `8399805` y `6ce2f1e`.
- [x] **T5**: documentos y cierre.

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
- **L3.** Rutas: las pruebas se escribieron antes que el código y fallaron porque los controladores no existían. `9786b6b` salió con dos errores de lint y `ac9bb8d` con uno de tipos, los dos en una prueba; `a201d73` los corrige.
- **L4.** Pantallas: las pruebas se escribieron junto con el código. Se comprobó que fallan con cuatro roturas a propósito: no releer el menú, no cerrar el diálogo al cambiar de pantalla, cerrarlo cuando el pedido sale de la lista y no mostrarlo junto al pedido.
- **L5.** Las pantallas se miraron en Chromium a 1280×800 y 390×844. Salieron dos arreglos de texto: el medio anunciado se confundía con la pregunta, y un cliente sin nombre no mostraba su teléfono.
- **L6.** RDD de `main` (`1cddaef`) a `a201d73`, riesgo alto por tocar pagos: riesgo, resiliencia y fiabilidad, aprobada y confirmada (`review-b23b9637a4ff237a`). Dos observaciones que no bloquean, la misma: el registro de un agotado no dice qué plato. Se deja y se explica en D-167.
- **L7.** RDD de `a201d73` a `23201d8`, riesgo alto por tocar pagos: riesgo, resiliencia y fiabilidad, aprobada y confirmada (`review-8aa75ce8e6b5bbfc`). Siete observaciones, ninguna bloquea:
  - Corregida en `6ce2f1e`, primero en rojo: con un 502 el diálogo decía «no quedó pagado», y pudo quedar. El menú tenía el mismo problema.
  - No aplican: `reload` nunca falla y lee de a una vez, y la ruta de pagar solo da un 409, el de ya pagado.
  - Se dejan: los tipos del menú viven en `panel/payments/`, como lo repartió el contrato, y el 404 de un plato no tiene prueba en navegador, sí en la ruta.
- **L8.** RDD de `23201d8` a `6ce2f1e`, riesgo alto por la misma carpeta: resiliencia y fiabilidad, aprobada y confirmada (`review-4fdd6c9a719672ca`). Tres observaciones que se dejan: los dos mensajes de respuesta perdida comparten la frase que mira la prueba, y los 4xx que no se nombran no salen de esta pantalla. Después solo cambia este documento.
- **L9.** Lint, tipos y compilación en verde. 1226 pruebas unitarias, 934 de integración, 51 conversaciones y 48 en navegador. Una corrida de ESLint se cayó por leer `test-results/` mientras Playwright la borraba; sola, pasa.
- **L10.** Riesgo: ninguno de la lista. Rutas y pantallas nuevas sobre servicios que ya existían; sin migraciones, dependencias ni cambios de contrato. Cierre del carril A, 2026-12-28.
