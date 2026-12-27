# Contrato del lote 2

Lo que M4.1, M5, M6.1 y M6.2 acuerdan antes de empezar. Está congelado: si no te alcanza, sigue la regla del ajuste de contrato de [plan.md](../plan.md).

## Qué ofrece cada módulo

El detalle de cada operación está en su archivo, que es la fuente.

| Servicio                                                                       | Contrato                           | Lo implementa | Lo usan                                     |
| ------------------------------------------------------------------------------ | ---------------------------------- | ------------- | ------------------------------------------- |
| `Escalation`: quién atiende la conversación, escalar, tomar y devolver         | `modules/escalation/escalation.ts` | M4.1          | El turno, en el lote 3, y el panel          |
| `Carts`: armar el pedido, resumirlo y confirmarlo                              | `modules/cart/cart.ts`             | M5            | `agent` y el cierre del turno, en el lote 3 |
| `Orders`: crear, modificar, cambiar de estado y leer pedidos                   | `modules/orders/orders.ts`         | M6.1          | M5, el turno y el panel                     |
| `Payments`: comprobante, marcar pagado y «Por cobrar»                          | `modules/orders/payments.ts`       | M6.2          | El turno y el panel                         |
| `Outbox.lockConversation`: reservar la conversación antes de cambiar un pedido | `modules/outbox/outbox.ts`         | Ya está       | M6.1 y M6.2                                 |
| `formatPesos`: `$28.000`                                                       | `platform/text/pesos.ts`           | Ya está       | M5 y M6.1                                   |

## Quién edita qué

Las rutas son relativas a `apps/server/`.

| Funcionalidad                    | Archivos suyos                                            | Decisiones  |
| -------------------------------- | --------------------------------------------------------- | ----------- |
| M4.1                             | `src/modules/escalation/`, `test/integration/escalation/` | D-80 a D-84 |
| M5                               | `src/modules/cart/`, `test/integration/cart/`             | D-85 a D-89 |
| M6.1                             | `src/modules/orders/`, `test/integration/orders/`         | D-90 a D-94 |
| M6.2, cuando M6.1 esté fusionada | `src/modules/orders/`, `test/integration/payments/`       | D-95 a D-99 |

**Nadie edita** los cuatro contratos ni sus versiones falsas, `test/support/`, `test/integration/support/`, `api.module.ts`, `worker.module.ts`, `src/platform/`, los módulos del lote 1, el esquema ni las migraciones. Ninguna necesita una dependencia, una variable de entorno ni una migración nueva.

**Los documentos son la excepción:** cada una toca sus casillas del plan y sus secciones. Si dos agregan filas en el mismo sitio, al traer `main` se conservan las dos. La línea «Estado del repositorio» de `AGENTS.md` la actualiza M6.2, que cierra el lote.

## Cómo se confirma un pedido

Nada se escribe durante el turno (D-14). El carrito es un valor: cada operación devuelve otro, y el cierre lo guarda o lo confirma.

1. **Turno del resumen.** `load`, los cambios que pida el cliente y `summarize`. Al cerrar, `save`.
2. **Turno del «sí».** `load` y `review`, que dice si ese «sí» alcanza. Al cerrar, `place` en vez de `save`.
3. `place` crea el pedido y cierra el carrito. `orders` escribe la respuesta del turno, así que quien cierra no encola otra.

Solo se confirma un resumen que el cliente leyó en un turno anterior. Uno hecho en el mismo turno del «sí» no sirve, aunque el modelo lo pida (D-76).

**Modificar un pedido confirmado** (F-23) sigue los mismos pasos: `editOrder` reabre el carrito del que salió, y confirmarlo cambia ese pedido en lugar de crear otro (D-72).

## Orden de los bloqueos

Siempre la conversación, después el pedido y al final la comanda. `orders` llama a `Outbox.lockConversation` antes de bloquear el pedido, también cuando actúa el encargado. Sin ese orden, un turno que cancela y un encargado que aprueba pueden esperarse entre sí (D-71).

## Cómo se demuestra

Cada contrato tiene su serie en `test/support/contracts/`: `describeEscalationContract`, `describeCartsContract`, `describeOrdersContract` y `describePaymentsContract`. La versión falsa ya la pasa; la real la corre contra Postgres, desde `test/integration/<módulo>/`. Antes de congelarlas se comprobó que las cuatro se pueden cumplir con el esquema actual.

Para armar los datos están `createStaffUser` y `configureRestaurant` en `fixtures.ts`, y `loadCatalog` en `catalog.ts`, los dos en `test/integration/support/`. `createConversation` recibe el teléfono: dos clientes del mismo restaurante necesitan uno distinto.

La serie cubre lo que ven los demás módulos. Cada funcionalidad agrega sus pruebas, y estas no están en la serie: que todo se deshace con la transacción, el texto exacto de los mensajes, los registros y los cruces que solo ocurren con el outbox real.

## Para cada una

- **M4.1.** El motivo se guarda como texto en `escalation_reason`, y se valida al leerlo. Tomar y escalar cambian la fila con una condición sobre el modo. `release` registra quién lo hizo con `staff_user_id`, porque la conversación no tiene historial.
- **M5.** Guarda en `carts.items` solo lo elegido, nunca nombres ni precios. Los ítems y las adiciones del resumen van siempre en el mismo orden, o la huella cambia sola. Para dejar abierto un carrito, cierra primero el otro: la base admite uno por conversación. El resumen debe caber en un mensaje aun con el pedido más grande que permiten los topes.
- **M6.1.** Si un pedido exige pago anticipado se decide al crearlo, y no tiene columna: va en el detalle de su primer evento. M6.1 deja ese dato en «no», y M6.2 lo calcula. Al insertar pueden chocar dos claves, la del carrito y la del código: solo la primera significa «ya estaba creado».
- **M6.2.** «Solo transferencia» incluye Nequi, y un cliente es nuevo hasta que se le entrega un pedido (D-79). Para validar un comprobante lee el mensaje de `messages`, sin cambiarlo.

## Para los lotes siguientes

- **C3.** El cierre del turno comprueba primero su reserva y la suelta; escalar o tomar la conversación también la borra (D-75).
- **C3.** Si `place` no devuelve `placed`, algo cambió desde `review`: el cierre se deshace y el turno se repite.
- **C3.** `orders` no escala. Quien llama lee el resultado y usa estos motivos, con `notice` en `null` si el turno ya tiene respuesta:

  | Resultado                                                                                   | Motivo                 |
  | ------------------------------------------------------------------------------------------- | ---------------------- |
  | Pedido creado con `hold: 'large_order'`, o cambio con `over_limit`                          | `large_order`          |
  | `too_late`, o una cancelación con `not_allowed`, si el pedido está en la cocina o en camino | `order_in_preparation` |
  | `payment_started` o `paid`                                                                  | `order_with_payment`   |

- **C3.** Al devolver una conversación queda un turno pendiente. Los mensajes que atendió la persona siguen sin turno: el siguiente debe responder solo lo que llegó después del último mensaje enviado, y callar si no hay nada.
- **C3.** Falta decidir quién descarga la imagen del comprobante al bucket. Sin ese archivo, `receiptUrl` devuelve `null`.
- **C3.** M5 prueba su carrito con `FakeOrders`, porque avanza a la vez que M6.1. El carrito y los pedidos reales se juntan por primera vez en este lote: confirmar dos veces en paralelo y deshacer la confirmación completa se demuestran aquí.
- **C3.** El carrito no mira el horario. No tomar pedidos con el local cerrado (P-09) es de las guardas de entrada.
- **C4.** Los botones de un pedido salen de `staffMoves`. El motivo de cancelar o rechazar es obligatorio y el cliente lo lee: el campo debe decirlo (D-77).
- **C4.** Un pedido cancelado conserva su comanda: la pantalla de cocina debe mostrar el estado del pedido y retirarla.
