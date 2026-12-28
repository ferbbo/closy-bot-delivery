# M9.3 · Conversaciones

Objetivo: que el encargado vea las conversaciones, las tome, escriba al cliente y las devuelva al bot.
Rama: `claude/m9-3-conversaciones`. Entrega: `single-pr`. Pruebas: Jest (`pnpm test`, `pnpm test:integration`) y Playwright (`pnpm test:panel`).

## Specs

Copiado literalmente de `docs/plan.md`, `docs/producto.md` y `docs/pruebas.md`:

- **S1.** «Conversaciones escaladas y chat: tomar, escribir y devolver»
- **S2.** F-11: «Atender una conversación escalada». Criterio: «La alerta trae el motivo. El encargado lee el hilo, responde desde el panel y devuelve la conversación al bot»
- **S3.** F-24: «Conversar con el cliente desde el panel». Criterio: «Abre el chat de una conversación escalada o de un pedido en curso y lee el hilo completo. Al tomarlo, el bot se pausa. Cada mensaje sale por el outbox y registra quién lo escribió. Al terminar, la devuelve al bot, que retoma con el hilo y el carrito como quedaron»
- **S4.** T-31: «Los campos libres con HTML se muestran como texto en el panel»
- **S5.** T-38: «El mismo clic de envío del encargado, repetido, produce un solo mensaje»
- **S6.** «Cada pantalla incluye sus rutas en la API y sus pruebas en navegador.»
- **S7.** De `docs/contratos/lote-4.md`: `Conversations` real, que pasa `describeConversationsContract`; «Las rutas», «Las alertas en vivo» y, en «Para cada una», M9.3. Se citan por referencia: ese documento es la fuente.

## Tasks

Ruta: todas en línea, sin motivo para delegar.

- [x] **T1** (S7): `PostgresConversations` y la alerta `customer_message_received`. Commits `c9e991f`, `9a4c379` y `d53512d`.
- [x] **T2** (S1 a S3, S5 a S7): rutas de `/api/panel/conversations` y sus pruebas. Commits `ff83d81`, `e7aabbd` y `89f7349`.
- [x] **T3** (S1 a S5, S7): lista, chat, sonido y avisos en la web, con pruebas en navegador. Commits `ce38c23` y `928618f`.
- [x] **T4**: documentos y cierre.

## Log

- **L1.** Fila del lote 4 en `docs/plan.md`, literal:

  > | ID | Nombre | Modo | Depende de | Integración |
  > | --- | --- | --- | --- | --- |
  > | M9.3 | `m9-3-conversaciones` | Paralelo | M9.1 | Sí |

  Sección, literal:

  > ### M9 · Panel operativo
  >
  > Cada pantalla incluye sus rutas en la API y sus pruebas en navegador.
  >
  > **M9.3 · Conversaciones**
  >
  > - [ ] Conversaciones escaladas y chat: tomar, escribir y devolver
  >
  > **Cubre** F-11, F-24. **Pruebas** T-31, T-38.

- **L2.** Carril A toma la funcionalidad, 2026-12-28 12:33 UTC.
- **L3.** Las series de `Conversations` y de las rutas se escribieron junto con el código. El RED se observó en la lista con un motivo desconocido, y rompiendo el código a propósito, de a una rotura. En las rutas: escribir sin tomarla, contar mal las 24 h y aceptar un texto invisible. En la web: un clic nuevo al reintentar, no releer el chat, perder el borrador, dejar un hueco en el hilo, no sonar con un segundo fallo y callar el aviso antes de que alguien la tome. Una rotura siguió en verde, mostrar pedidos de otra conversación del mismo cliente, y se le agregó su caso.
- **L4.** La pantalla se miró en Chromium a 1280×800, 800×1280 y 390×844. Salió de ahí un arreglo: en pantallas angostas el botón de enviar quedaba fuera de la vista. Ahora tiene su prueba.
- **L5.** `live.test.ts` es de M9.1, pero fallaba siempre al correr después de las pruebas de conversaciones. Con la base ya conectada, la alerta salía antes de que el navegador empezara a escuchar. Se reprodujo en `main` (`0286da4`), sin este cambio, publicando antes una alerta. El producto está bien: lo anterior a la conexión lo cubre el `resync`. La prueba ahora espera la conexión, y no perdió ninguna comprobación.
- **L6.** Lint, tipos y compilación en verde. 1226 pruebas unitarias, 920 de integración, 51 conversaciones y 35 en navegador.
- **L7.** RDD de `main` (`0286da4`) a `9a4c379`, riesgo alto porque toca el webhook: riesgo, resiliencia y fiabilidad, aprobada y confirmada (`review-8f4af3bf49e1edd1`). Cuatro observaciones, ninguna bloquea. Corregidas en `d53512d`: un motivo desconocido ocultaba toda la lista, y los registros de la prueba se compartían. Un identificador mal formado lo rechaza `ValidPipe` en la ruta.
- **L8.** RDD de `9a4c379` a `60d3a1e`, riesgo medio: riesgo, resiliencia y fiabilidad, aprobada y confirmada (`review-97271b89406484dd`). Tres observaciones que no bloquean, y se dejan:
  - La lista solo se relee sola mientras se ve. Es lo que pide D-151, y una alerta que se pudo perder llega como `resync`.
  - Repetir un envío cuando otro ya la tomó responde 409 aunque el primero salió. El hilo muestra el mensaje. El comentario que decía otra cosa se corrigió en `89f7349`.
  - Todo fallo de la red llega como `ApiError`, así que el mensaje de «no respondió» sí sale.
- **L9.** RDD de `60d3a1e` a `89f7349` (`review-7ea42786bf43fdc5`), sin observaciones, y de `89f7349` a `928618f` (`review-1050a0b117146407`), con una que se deja: los dos `resync` que espera la prueba están documentados en `docs/arquitectura.md`. Las dos de riesgo medio, con fiabilidad, aprobadas y confirmadas. Después solo cambia este documento.
- **L10.** Riesgo: ninguno de la lista. Rutas y pantalla nuevas. El webhook publica una alerta más, que ya estaba en el contrato; no cambia ninguna migración ni dependencia. Cierre del carril A, 2026-12-28.
