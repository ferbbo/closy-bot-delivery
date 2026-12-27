# Modelo de datos

Quince tablas de Postgres en cuatro áreas, y una de configuración del sistema. El modelo se aprobó el 26 de diciembre de 2026 para crear la primera migración (D-25). Las columnas exactas están en `apps/server/prisma/schema.prisma`; lo que Prisma no describe (restricciones de valor, índices parciales, políticas, permisos y funciones), en las migraciones.

## Reglas

1. Un solo vocabulario de estados del pedido, en `orders.status`. El pago tiene el suyo, en `orders.payment_status`.
2. Solo el módulo `orders` escribe los dos estados. Cada transición, modificación y cambio de pago deja una fila en `order_events` con quién lo hizo.
3. El pedido copia lo que vende: nombres, precios y tarifa. Cambiar el menú no altera pedidos pasados.
4. La idempotencia la impone la base de datos, con las restricciones de abajo.
5. El dinero se guarda en enteros, en pesos sin decimales.
6. Todas las tablas del negocio llevan `restaurant_id`, también las hijas; en `restaurants` es su propio `id`. Las claves foráneas entre tablas del negocio son compuestas, `(restaurant_id, id)`: un pedido no puede apuntar a un cliente, una zona o un producto de otro restaurante.
7. Las fechas se guardan con zona horaria, en UTC.

## Tablas

| Tabla             | Qué guarda                                          | Campos clave                                                                                                                                                                                                                                                                                           |
| ----------------- | --------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `restaurants`     | El local y su configuración                         | Nombre, número de WhatsApp, identificador del número en Meta, token de Meta cifrado (D-68), horario, medios de pago, umbral de confirmación manual, pago anticipado (nunca, solo transferencia o clientes nuevos; por defecto nunca), topes de cantidad y de turnos, políticas y respuestas frecuentes |
| `staff_users`     | Accesos del panel                                   | Nombre, usuario, credencial cifrada, rol (encargado o dueño), activo                                                                                                                                                                                                                                   |
| `products`        | Platos del menú                                     | Nombre, descripción, precio, categoría, disponible                                                                                                                                                                                                                                                     |
| `modifier_groups` | Grupos de variantes o adiciones de un plato         | Plato, nombre, mínimo y máximo a elegir                                                                                                                                                                                                                                                                |
| `modifiers`       | Cada variante o adición                             | Nombre, precio adicional, disponible                                                                                                                                                                                                                                                                   |
| `delivery_zones`  | Zonas de cobertura                                  | Nombre, barrios, tarifa, activa                                                                                                                                                                                                                                                                        |
| `customers`       | Quien escribe                                       | Teléfono, nombre, última dirección, fecha del aviso de datos                                                                                                                                                                                                                                           |
| `conversations`   | El hilo y quién lo atiende                          | Modo (bot o persona), motivo, encargado asignado, último mensaje del cliente, turnos sin avanzar, turnos y tokens acumulados, turno pendiente desde (vacío si no hay), procesable desde, reserva con vencimiento, intentos del turno                                                                   |
| `messages`        | Cada mensaje entrante o saliente                    | Id de Meta, autor (cliente, bot o encargado), tipo (texto, audio, imagen o no admitido), orden de llegada, turno que lo atendió o lo produjo, texto o transcripción, id del archivo en Meta y en el bucket, encargado que lo escribió, tokens                                                          |
| `outbox_messages` | Mensajes por enviar                                 | Contenido, mensaje del hilo, orden de envío, estado (pendiente, enviado, entregado, leído, fallido; «leído» es provisional, P-14), intentos, próximo intento, último error, id de Meta, clave de idempotencia                                                                                          |
| `carts`           | Pedido en armado, o cambio de uno confirmado (D-72) | Ítems elegidos (JSON), dirección, zona, medio de pago, huella del último resumen                                                                                                                                                                                                                       |
| `orders`          | Pedido que el cliente confirmó                      | Código, carrito de origen, estado, medio de pago, dirección, tarifa, subtotal, total, tomado por bot o persona, estado del pago, medio con que se pagó, pagado en y por quién, comprobante                                                                                                             |
| `order_items`     | Líneas del pedido                                   | Nombre y precio copiados, cantidad, adiciones, notas                                                                                                                                                                                                                                                   |
| `order_events`    | Historial                                           | Tipo (transición, modificación o pago), estado anterior y nuevo, detalle (D-92, D-95), quién, momento                                                                                                                                                                                                  |
| `kitchen_tickets` | La comanda publicada                                | Destino (panel o POS), vista por, vista en, actualizada en                                                                                                                                                                                                                                             |
| `system_settings` | Una sola fila, de todo el sistema                   | Tope total de turnos en paralelo (D-110)                                                                                                                                                                                                                                                               |

Si se agregan costos de proveedor, van en una tabla que ninguna herramienta del agente lee.

## Restricciones que protegen el negocio

| Restricción                                                    | Evita                                         |
| -------------------------------------------------------------- | --------------------------------------------- |
| `restaurants`: identificador del número en Meta, único         | Atribuir un mensaje al restaurante equivocado |
| `staff_users`: usuario único entre todos los restaurantes      | Iniciar sesión en el restaurante de otro      |
| `messages`: id de Meta único                                   | Procesar dos veces un reenvío                 |
| `customers`: teléfono único por restaurante                    | Avisos de datos repetidos                     |
| `conversations`: una abierta por cliente                       | Dos hilos y dos turnos a la vez               |
| `carts`: uno abierto por conversación                          | Carritos paralelos                            |
| `orders`: carrito de origen único                              | Dos pedidos por un doble «sí»                 |
| `orders`: código único por restaurante                         | Confundir pedidos en cocina                   |
| `kitchen_tickets`: pedido y destino, únicos                    | Dos comandas                                  |
| `outbox_messages`: clave de idempotencia única por restaurante | Dos avisos iguales                            |

La unicidad de «una abierta» se logra con un índice único parcial: está abierta mientras `closed_at` está vacío.

La base también rechaza filas incoherentes: un total distinto de subtotal más tarifa, un pago sin quién, cuándo y con qué, una reserva sin vencimiento o un teléfono que no sea solo dígitos con indicativo.

Claves del outbox: un aviso al cliente usa pedido y estado; un mensaje del encargado, el identificador que la tableta genera por clic; la respuesta de un turno, el identificador del turno.

## Seguridad a nivel de fila

- Todas las tablas tienen políticas de fila por `restaurant_id`.
- Cada transacción declara su restaurante antes de leer o escribir: `SET LOCAL app.restaurant_id`. Sin declararlo no se ve ninguna fila.
- La aplicación se conecta con el rol `closy_app`, que **no** es dueño de las tablas, porque el dueño se salta las políticas. Las migraciones usan el dueño.
- La migración crea `closy_app` sin acceso; cada entorno le pone su clave con `ALTER ROLE closy_app LOGIN PASSWORD …`. Sus permisos son los mínimos: no crea ni cambia restaurantes ni accesos, y en `order_events` solo agrega.
- `system_settings` no es de ningún restaurante: tiene las políticas activas y ninguna regla, así que `closy_app` no la ve. El dueño cambia el tope con `UPDATE system_settings SET max_concurrent_turns = …`.
- Una tabla nueva necesita en su migración su política de fila y sus permisos. Sin la política, los procesos no arrancan.
- Hay pasos que ocurren antes de conocer el restaurante: ubicar el número que recibió un webhook, iniciar sesión en el panel y tomar trabajo de las colas. Pasan por unas pocas funciones de Postgres que devuelven solo identificadores (D-20):

| Función                              | `Database`                      | Devuelve                                                                         |
| ------------------------------------ | ------------------------------- | -------------------------------------------------------------------------------- |
| `find_restaurant_by_phone_number_id` | `findRestaurantByPhoneNumberId` | El restaurante del número que recibió el mensaje                                 |
| `find_staff_user_by_username`        | `findStaffUserByUsername`       | El acceso activo y su restaurante; no revisa la clave                            |
| `lock_next_pending_turn`             | `claimPendingTurn`              | La conversación lista más antigua, dentro del tope total y del de su restaurante |
| `lock_next_expired_turn`             | `claimExpiredTurn`              | Una conversación con la reserva vencida, para el vigilante                       |
| `lock_next_idle_conversation`        | `claimIdleConversation`         | Una conversación que el vigilante puede cerrar (D-112)                           |
| `lock_next_outbox_message`           | `claimOutboxMessage`            | El siguiente mensaje por enviar, en el orden de su conversación                  |
| `max_concurrent_turns`               | `maxConcurrentTurns`            | El tope total de turnos: un número, de nadie en particular                       |

Las que empiezan por `lock` bloquean la fila hasta que termina la transacción. En esa misma transacción, ya con el restaurante declarado, el módulo dueño escribe su reserva o mueve el próximo intento.

`lock_next_pending_turn` no mira quién atiende la conversación ni si está cerrada: quien escala o cierra decide qué pasa con el turno pendiente.

## Ciclo de vida del pedido

| Español        | `orders.status`    |
| -------------- | ------------------ |
| Por aprobar    | `pending_approval` |
| Confirmado     | `confirmed`        |
| En preparación | `preparing`        |
| En camino      | `on_the_way`       |
| Entregado      | `delivered`        |
| Cancelado      | `cancelled`        |
| Rechazado      | `rejected`         |

La especificación fija los siete estados, pero no la tabla completa de transiciones. Esta es la aprobada (D-12); parte de la de Closy, cambia `pending_payment` por `pending_approval` y agrega `rejected`.

| Desde                            | Hacia                      | Quién                                                |
| -------------------------------- | -------------------------- | ---------------------------------------------------- |
| (nuevo)                          | `confirmed`                | Sistema: el caso normal, con cualquier medio de pago |
| (nuevo)                          | `pending_approval`         | Sistema: más de $300.000, o pago anticipado exigido  |
| `pending_approval`               | `confirmed` · `rejected`   | Encargado                                            |
| `pending_approval` · `confirmed` | `cancelled`                | Cliente, si no está pagado, o encargado              |
| `confirmed`                      | `preparing` · `rejected`   | Encargado                                            |
| `preparing`                      | `on_the_way` · `cancelled` | Encargado                                            |
| `on_the_way`                     | `delivered`                | Encargado                                            |

`delivered`, `cancelled` y `rejected` son finales.

La función de transición, en una sola transacción:

1. Cambia el estado con una condición sobre el anterior (`UPDATE … WHERE status = …`). Una transición repetida no toca ninguna fila: se rechaza, y el panel muestra el estado actual y quién lo marcó.
2. Valida contra la tabla y contra quién actúa.
3. Escribe el estado y la fila de `order_events`.
4. Al entrar en `confirmed`, publica la comanda y encola la confirmación al cliente.
5. Al entrar en `cancelled` o `rejected` por acción del local, encola el aviso al cliente, con el motivo (D-77). Si cancela el cliente, alerta al panel.

La tabla está en `order-lifecycle.ts`, que también dice qué puede hacer cada quien con un pedido.

Crear un pedido directamente en `confirmed` pasa por el mismo paso 4. Modificarlo (F-23) no cambia el estado: recalcula el total, actualiza la comanda existente y deja un evento de tipo modificación. El bot no puede llevar un pedido confirmado por encima del tope de aprobación (D-73).

## Estado del pago

| Español              | `orders.payment_status` | Quién lo pone                 |
| -------------------- | ----------------------- | ----------------------------- |
| Pendiente            | `pending`               | Sistema, al crear el pedido   |
| Comprobante recibido | `receipt_received`      | Sistema, al llegar la imagen  |
| Pagado               | `paid`                  | Encargado, con el medio usado |

- Es independiente de `orders.status`: no mueve el pedido ni publica la comanda. La única relación es el pago anticipado, que retiene el pedido en `pending_approval`: marcarlo pagado lo aprueba, salvo que supere $300.000 (D-22).
- Un pedido pagado que se cancela queda `paid` y `cancelled`, con la devolución anotada en `order_events` (D-23).
- Se puede marcar en cualquier momento, también después de `delivered`. Es un cambio condicional (`WHERE payment_status <> 'paid'`): el segundo clic no registra nada.
- Un comprobante que llega con el pedido ya pagado no lo devuelve a `receipt_received`: se une al siguiente pedido sin pagar del cliente, si lo hay. Uno cancelado o rechazado no recibe comprobantes.
- Si el encargado pasa un comprobante a otro pedido, el que lo tenía vuelve a `pending`. Si ya estaba pagado, lo conserva.
- Un pedido cancelado que se marca pagado también debe devolverse, y queda anotado (D-95).
- **Por cobrar** son los pedidos `delivered` sin pagar. **Cerrado** es entregado y pagado. Los dos se calculan; no son estados.

## Glosario

Usa estos nombres en el código; no inventes sinónimos.

| Español            | Código            | Significado                                          |
| ------------------ | ----------------- | ---------------------------------------------------- |
| Turno              | `turn`            | Una pasada del agente que produce una respuesta      |
| Reserva            | `lease`           | Derecho temporal de un worker sobre una conversación |
| Comanda            | `kitchen ticket`  | Lo que cocina necesita para preparar un pedido       |
| Escalar            | `escalate`        | Pasar la conversación a una persona y pausar el bot  |
| Devolver           | `release`         | Regresar la conversación al bot                      |
| Encargado          | `staff`           | Quien opera el panel                                 |
| Adición o variante | `modifier`        | Opción de un plato, con o sin precio adicional       |
| Por cobrar         | `receivable`      | Pedido entregado sin pagar                           |
| Pedido cerrado     | `settled`         | Entregado y pagado. No es lo mismo que quién lo tomó |
| Tomado por         | `taken_by`        | Si el pedido lo cerró el bot o una persona (F-21)    |
| Comprobante        | `payment receipt` | Imagen de la transferencia                           |
| Vigilante          | `watchdog`        | Proceso que libera turnos colgados y avisa fallos    |
