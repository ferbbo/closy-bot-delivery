# M6.1 · Ciclo de vida del pedido

Objetivo: crear, modificar, mover y consultar pedidos en Postgres, con una sola función de transición y su historial.
Rama: `claude/m6-1-ciclo-de-vida`. Entrega: `single-pr`. Pruebas: Jest (`pnpm test`, `pnpm test:integration`).

## Specs

Contrato interno, copiado literalmente de `docs/plan.md`, `docs/producto.md`, `docs/pruebas.md`, `docs/contratos/lote-2.md`, `docs/modelo-de-datos.md` y `src/modules/orders/orders.ts`:

- **S1.** «Función única de transición con su tabla e historial». T-19: «Toda transición fuera de la tabla se rechaza y no deja rastro»
- **S2.** «Crear, consultar, cancelar y modificar, como servicio del módulo `orders`»
- **S3.** «Por aprobar cuando supera $300.000»
- **S4.** «Al entrar en confirmado, una sola comanda y una sola confirmación». T-18: «Efectivo y transferencia llegan a cocina al confirmar, sin esperar el pago; uno de más de $300.000, al aprobarlo. Una sola comanda cada uno»
- **S5.** «Registro de quién cerró el pedido». F-21: «El porcentaje cerrado por el bot sale de una consulta». T-21: «Cada transición y cada modificación registran quién la hizo»
- **S6.** F-04, T-16: «Un doble «sí» crea un solo pedido»
- **S7.** F-05: «El medio de pago no frena la cocina»
- **S8.** F-06: «El único mensaje proactivo de avance es la confirmación. […] Si el local rechaza o cancela, el cliente sí recibe aviso». T-25: «Avanzar a en preparación, en camino o entregado no envía mensajes; confirmar, rechazar o cancelar desde el local sí, uno»
- **S9.** F-07: «El pedido se cancela y el panel alerta al encargado. Si ya estaba pagado, pasa al encargado para resolver la devolución»
- **S10.** F-23: «Solo antes de la preparación. El total se recalcula en código […]; la misma comanda se actualiza con alerta. Ya en preparación, o si ya está pagado, pasa al encargado». T-22: «Modificar antes de la preparación actualiza la misma comanda; después, escala»
- **S11.** T-20: «Dos encargados que hacen la misma transición a la vez: una pasa y la otra recibe el estado actual y quién lo marcó»
- **S12.** T-29: «Un cliente no puede leer ni cambiar el pedido de otro»
- **S13.** «Si un pedido exige pago anticipado se decide al crearlo, y no tiene columna: va en el detalle de su primer evento. M6.1 deja ese dato en «no», y M6.2 lo calcula»
- **S14.** «Al insertar pueden chocar dos claves, la del carrito y la del código: solo la primera significa «ya estaba creado».»
- **S15.** «Siempre la conversación, después el pedido y al final la comanda.»
- **S16.** «Un pedido pagado que se cancela queda `paid` y `cancelled`, con la devolución anotada en `order_events` (D-23).»
- **S17.** «La versión falsa ya la pasa; la real la corre contra Postgres, desde `test/integration/<módulo>/`.» Aparte de la serie se prueba «que todo se deshace con la transacción, el texto exacto de los mensajes, los registros y los cruces que solo ocurren con el outbox real».

Archivos: `src/modules/orders/` (sin `orders.ts`, `payments.ts` ni sus versiones falsas) y `test/integration/orders/`. Decisiones: D-90 a D-94.

## Tasks

Ruta: en línea, sin motivo para delegar. Riesgo: punto 4 (dos personas, o una persona y un turno, cambian el mismo pedido a la vez).

- [x] **T1** (S1 a S17): `PostgresOrders`, conectado al módulo, con su contrato y sus cruces contra Postgres, la tabla de transiciones, los textos y los documentos. Sin RED observado (L6). GREEN: 110 pruebas unitarias del módulo y 91 de integración. Commits `28dde60`, `1743d2c`, `73dbb44` y `c7bcd42`.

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
- **L3.** De Closy (`feat/delivery-agent`) se traen la tabla `DELIVERY_TRANSITIONS`, el cambio condicional sobre el estado leído y los textos de confirmación y cancelación. Cambian: `pending_approval` en vez de `pending_payment`, `rejected`, el historial, la comanda en la misma transacción y una repetición que se rechaza en vez de darse por buena.
- **L4.** El bloqueo va en orden: conversación, pedido y comanda (S15). Además del bloqueo, cada `UPDATE` lleva la condición sobre el estado y el pago que se leyeron (regla 6 de `AGENTS.md`). Si alguien escribiera sin bloquear, el cambio falla en vez de repetirse.
- **L5.** El módulo del carrito arma `OrdersModule` en su prueba con un registro vacío, y ese archivo es de M5. Por eso `PostgresOrders` nombra su registro al usarlo y no en el constructor.
- **L6.** El código se escribió antes de correr las pruebas de integración, así que no hay un RED observado para ellas; las del contrato ya existían desde C2. En su lugar se cambiaron 45 líneas una por una, con un control sin cambios. Las pruebas detectaron 37. De las otras ocho, cinco eran huecos y ya tienen prueba: el bloqueo al crear, la fecha del cambio de estado, la devolución en un pedido que sigue, quién lo dejó en su estado después de modificarlo y el comprobante. Las otras tres no se pueden provocar: la condición del `UPDATE` sobre el estado y sobre el pago (la cubre el bloqueo) y el restaurante en la consulta (la cubren las políticas de fila).
- **L7.** Verificador independiente sobre `1743d2c`, con el outbox, la cocina, las alertas y el carrito reales: S1 a S17 pasan, sin bloqueantes. Dos corridas de 38 segundos con 9 trabajadores, códigos forzados a chocar y una de cada ocho transacciones deshechas: más de 2.000 pedidos y 5.000 cambios, sin interbloqueos, historiales inválidos ni comandas o mensajes de más. La primera corrida terminó en rojo por una aserción suya sobre los registros, que corrigió. De sus observaciones se atendieron dos, con prueba:
  - Un carrito que ya es pedido de otro cliente devolvía ese pedido. Ahora falla.
  - Un motivo de solo caracteres invisibles se aceptaba, y el cliente leía «Motivo:» vacío.

  Se agregaron sus tres pruebas: nada de otro restaurante entra en un pedido, cincuenta platos conservan su orden y varios «sí» a la vez con el carrito real cuentan como uno.

  Quedan para otros lotes:
  - **C3:** la conversación y el cliente salen siempre de la conversación reservada. `orders` no puede comprobar que van juntos, porque no lee esa tabla.
  - **C4:** el panel valida en su frontera el identificador del pedido. Aquí uno mal formado da un error de Postgres.
  - El registro se escribe antes de confirmar la transacción: si se deshace, la línea queda. Es lo mismo que en M4.1. Los pedidos se cuentan en la base, no en los registros.
- **L8.** RDD. El tramo completo desde `main` hasta `c7bcd42` se evaluó alto, por el punto 4, y se revisó junto: `review-95200f4289d2360b`, con los revisores de riesgo, resiliencia y fiabilidad. Aprobada y confirmada, con 2 observaciones sin bloqueo. Revisado hasta `c7bcd42`. Después solo cambia este documento.
  - Al cancelar el cliente, `transition` usa el destino que trae la petición sin compararlo con la tabla. El tipo del contrato solo admite `cancelled`, así que hoy no se puede llegar a otro. Para M6.2, que edita este archivo: conviene comprobarlo también en el código.
  - La hora del último cambio viaja como texto y podría correrse sin zona horaria. No aplica: la columna es `timestamptz` y el texto lleva su diferencia horaria. Se comprobó con la sesión en hora de Bogotá, y el contrato la compara con el reloj.
- **L9.** Cierre sobre `c7bcd42`, con `main` al día: lint, tipos y compilación pasan; 615 pruebas unitarias y 505 de integración. La CI y la fusión se ven en el pull request.
