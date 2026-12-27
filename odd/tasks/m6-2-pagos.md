# M6.2 · Pagos

Objetivo: comprobante, marca de pagado, «Por cobrar» y pago anticipado en Postgres, sobre el ciclo de vida de M6.1.
Rama: `claude/m6-2-pagos`. Entrega: `single-pr`. Pruebas: Jest (`pnpm test`, `pnpm test:integration`).

## Specs

Contrato interno, copiado literalmente de `docs/plan.md`, `docs/producto.md`, `docs/pruebas.md`, `docs/contratos/lote-2.md`, `docs/modelo-de-datos.md` y `src/modules/orders/payments.ts`:

- **S1.** «Estado del pago, comprobante y marca de pagado»
- **S2.** «Pago anticipado, que retiene el pedido y lo aprueba al pagarse (D-22)»
- **S3.** F-25: «Puede llegar antes o después de la entrega. La imagen se guarda unida al pedido sin pagar más reciente del cliente (si tiene varios, el encargado elige) y el bot acusa recibo. El encargado la ve junto al pedido y desde ahí lo marca pagado; el bot nunca lo da por recibido»
- **S4.** T-24: «El comprobante se une al pedido sin pagar más reciente, también después de entregar; no cambia el estado del pedido ni lo da por pagado»
- **S5.** F-28: «El pago es un estado aparte (pendiente, comprobante recibido, pagado) y se marca en cualquier momento, también después de entregar. El encargado elige el medio con que se pagó, y queda quién y cuándo. La vista «Por cobrar» lista los entregados sin pagar. Si el restaurante exige pago anticipado (por defecto no), el pedido espera por aprobar hasta el pago»
- **S6.** T-39: «Marcar pagado dos veces, también en paralelo, registra un solo pago con quién, cuándo y medio»
- **S7.** T-41: «Con pago anticipado exigido, el pedido no llega a cocina hasta el pago, y marcarlo pagado lo aprueba salvo que supere $300.000; por defecto no se exige»
- **S8.** T-36: «No se genera un enlace a un archivo de otro restaurante»
- **S9.** ««Solo transferencia» incluye Nequi, y un cliente es nuevo hasta que se le entrega un pedido (D-79). Para validar un comprobante lee el mensaje de `messages`, sin cambiarlo.»
- **S10.** «Es un cambio condicional (`WHERE payment_status <> 'paid'`): el segundo clic no registra nada.» «Un comprobante que llega con el pedido ya pagado no lo devuelve a `receipt_received`.»
- **S11.** «Siempre la conversación, después el pedido y al final la comanda.»
- **S12.** «Same rules as `Orders`: the transaction it receives, the conversation locked before the order, a row in the history and a single alert for each change.»
- **S13.** «The panel chooses another order for a receipt. The unpaid one that had it goes back to pending; a paid one keeps it, because one transfer may pay two orders.»
- **S14.** «A link to the image that expires. Null if the order has no receipt, if its file is not stored, or if any of them is of another restaurant (T-36).»
- **S15.** «La versión falsa ya la pasa; la real la corre contra Postgres, desde `test/integration/<módulo>/`.» Aparte de la serie se prueba «que todo se deshace con la transacción, el texto exacto de los mensajes, los registros y los cruces que solo ocurren con el outbox real».
- **S16.** «La línea «Estado del repositorio» de `AGENTS.md` la actualiza M6.2, que cierra el lote.»
- **S17.** Pendiente de la revisión de M6.1 (su L8): «Al cancelar el cliente, `transition` usa el destino que trae la petición sin compararlo con la tabla. […] conviene comprobarlo también en el código.»

Archivos: `src/modules/orders/` (sin `orders.ts`, `payments.ts` ni sus versiones falsas) y `test/integration/payments/`. Decisiones: D-95 a D-98, del bloque D-95 a D-99.

## Tasks

Ruta: en línea, sin motivo para delegar. Riesgo: punto 4 (dos personas, o una persona y un turno, cambian el mismo pago a la vez).

- [x] **T1** (S2, S7, S9, S17): la política de pago anticipado al crear el pedido, y la tabla comprobada en el único sitio que cambia el estado. RED y GREEN en L5. Commit `cd45c10`.
- [x] **T2** (S1, S3 a S15): `PostgresPayments`, conectado al módulo, con su contrato y sus cruces contra Postgres. RED y GREEN en L5. Commit `cd45c10`.
- [x] **T3** (S16): documentos, decisiones y casillas.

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
- **L3.** Los pagos aprueban por `Orders.transition`, no con otra copia de la transición: la comanda, el aviso y el historial salen del mismo sitio. Lo que los dos servicios hacen igual (bloquear, leer, anotar y exigir que el pedido siga como se leyó) pasó de `postgres-orders.ts` a `order-changes.ts`, sin cambiar su comportamiento.
- **L4.** Las ayudas de `postgres-orders.test.ts` pasaron a `test/integration/orders/order-fixtures.ts`, porque los pagos necesitan los mismos datos. Es un archivo fuera de los asignados a M6.2; M6.1 ya está fusionada y nadie más lo edita.
- **L5.** RED: con `PostgresPayments` sin escribir, 53 pruebas fallan y las 94 de pedidos pasan. GREEN: las 147 pasan, y 62 del carrito.
- **L6.** Un cliente puede tener pedidos de una conversación ya cerrada. Por eso la imagen se busca por su cliente y no por la conversación del pedido, y quien la une a un pedido bloquea antes la conversación de la imagen: así dos personas no dejan el mismo comprobante en dos pedidos sin pagar.
- **L7.** Se rompieron 34 líneas, una por una, con un control sin cambios. Las pruebas detectaron 29. Tres eran huecos y ya tienen prueba (L6, con pedidos de dos conversaciones). Las otras dos no se pueden provocar: el filtro de `takeFromOthers` repite lo que se comprueba después de bloquear, y la condición del `UPDATE` la cubre el bloqueo, como en M6.1.
- **L8.** Verificador independiente sobre `087d5fb`, con mezclas al azar de pagos, comprobantes, cambios y cancelaciones a la vez: S1 a S15 y S17 se cumplen, salvo dos cosas que se corrigieron, con prueba en rojo primero:
  - **S13, bloqueante.** Si el encargado pasaba la imagen a un pedido y el turno la registraba después, el comprobante quedaba en dos pedidos sin pagar. Ahora se queda donde la persona lo puso (D-98). La versión falsa está congelada y todavía lo repite: ninguna prueba de la serie lo cubre.
  - **S11.** Dos cambios cruzados entre dos conversaciones del mismo cliente podían esperarse entre sí, y Postgres cortaba uno. Ahora se bloquean de la más nueva a la más antigua, que es el orden en que las toma un turno. Hoy nada cierra conversaciones (P-07), pero pasará.

  Quedan para revisar, sin cambio: un pedido grande ya pagado dice que espera su pago si después el restaurante sube el tope (una persona igual lo aprueba, y la regla es de M6.1), y con «solo transferencia» un pedido en efectivo ya confirmado que el cliente cambia a transferencia no pasa a exigir pago anticipado (D-79).
- **L9.** Segunda pasada del verificador sobre `36407f9`, solo por esos dos puntos: corregidos, sin estados inválidos en ninguna mezcla. Encontró dos casos estrechos, sin bloqueo:
  - Tres personas que mueven a la vez el mismo comprobante entre dos conversaciones del cliente, o un turno sobre una conversación que ya no es la más nueva, todavía pueden hacer que Postgres corte a una. Esa llamada falla entera y no deja nada a medias. Bloquear todas las conversaciones del cliente lo evita, a costa de una consulta por cada una. Conviene decidirlo cuando algo cierre conversaciones (P-07, en M2.1).
  - Un comprobante asignado a un pedido que se cancela antes de que el turno lo registre se queda en ese pedido. Es a propósito, y quedó en D-98.
- **L10.** RDD. El tramo completo desde `main` hasta `114309e` se evaluó alto, por ser pagos y por el punto 4, y se revisó junto: `review-e184e588abad0155`, con los revisores de riesgo, resiliencia y fiabilidad. Aprobada y confirmada, con 6 observaciones sin bloqueo. Revisado hasta `114309e`; después solo cambian documentos.
  - Corregidas en el cierre, por ser de documentos: el `D-90` que se había borrado en `decisiones.md` y el rango de decisiones de este archivo.
  - El registro se escribe antes de confirmar la transacción, igual que en M4.1 y M6.1. Los pagos se cuentan en la base, no en los registros.
  - «Por cobrar» no tiene tope, a propósito: un pedido que falte en la lista es dinero que nadie cobra. Si crece demasiado, C4 decide cómo paginarla.
  - `lockNewestUnpaid` vuelve a buscar sin un máximo de intentos (la anotaron dos revisores). Termina porque cada consulta ve lo ya confirmado, que es el nivel de Postgres por defecto y el que usa `Database`. Si alguien lo cambia, hay que ponerle un máximo.
- **L11.** Cierre sobre `114309e`, con `main` al día. El resultado de los controles, la CI y la fusión se ven en el pull request.
