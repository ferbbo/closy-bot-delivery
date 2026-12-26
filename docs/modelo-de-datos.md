# Modelo de datos

Quince tablas de Postgres en cuatro áreas. La especificación marca este modelo como **pendiente de revisión**: confírmalo en M0, antes de la primera migración.

## Reglas

1. Un solo vocabulario de estados, en `orders.status`.
2. Solo el ciclo de vida escribe el estado. Cada transición y cada modificación dejan una fila en `order_events` con quién la hizo.
3. El pedido copia lo que vende: nombres, precios y tarifa. Cambiar el menú no altera pedidos pasados.
4. La idempotencia la impone la base de datos, con las restricciones de abajo.
5. El dinero se guarda en enteros, en pesos sin decimales.
6. Todas las tablas llevan `restaurant_id`, también las hijas; en `restaurants` es su propio `id`.
7. Las fechas se guardan con zona horaria, en UTC.

## Tablas

| Tabla | Qué guarda | Campos clave |
| --- | --- | --- |
| `restaurants` | El local y su configuración | Nombre, número de WhatsApp, horario, medios de pago, umbral de confirmación manual, topes de cantidad y de turnos, políticas y respuestas frecuentes |
| `staff_users` | Accesos del panel | Nombre, credencial cifrada, rol (encargado o dueño), activo |
| `products` | Platos del menú | Nombre, descripción, precio, categoría, disponible |
| `modifier_groups` | Grupos de variantes o adiciones | Nombre, mínimo y máximo a elegir |
| `modifiers` | Cada variante o adición | Nombre, precio adicional, disponible |
| `delivery_zones` | Zonas de cobertura | Nombre, tarifa, activa |
| `customers` | Quien escribe | Teléfono, nombre, última dirección, fecha del aviso de datos |
| `conversations` | El hilo y quién lo atiende | Modo (bot o persona), motivo, encargado asignado, último mensaje del cliente, turnos sin avanzar, turnos y tokens acumulados, turno pendiente, procesable desde, reserva con vencimiento, intentos del turno |
| `messages` | Cada mensaje entrante o saliente | Id de Meta, autor (cliente, bot o encargado), tipo (texto, audio o imagen), texto o transcripción, id del archivo en el bucket, encargado que lo escribió, tokens |
| `outbox_messages` | Mensajes por enviar | Contenido, estado (pendiente, enviado, entregado, fallido), intentos, próximo intento, último error, id de Meta, clave de idempotencia |
| `carts` | Pedido en armado | Ítems elegidos (JSON), dirección, zona, medio de pago |
| `orders` | Pedido que el cliente confirmó | Código, estado, medio de pago, dirección, tarifa, subtotal, total, cerrado por bot o persona, comprobante |
| `order_items` | Líneas del pedido | Nombre y precio copiados, cantidad, adiciones, notas |
| `order_events` | Historial | Tipo (transición o modificación), estado anterior y nuevo, detalle, quién, momento |
| `kitchen_tickets` | La comanda publicada | Destino (panel o POS), vista por, vista en, actualizada en |

Si se agregan costos de proveedor, van en una tabla que ninguna herramienta del agente lee.

## Restricciones que protegen el negocio

| Restricción | Evita |
| --- | --- |
| `messages`: id de Meta único | Procesar dos veces un reenvío |
| `customers`: teléfono único por restaurante | Avisos de datos repetidos |
| `conversations`: una abierta por cliente | Dos hilos y dos turnos a la vez |
| `carts`: uno abierto por conversación | Carritos paralelos |
| `orders`: un pedido por carrito | Dos pedidos por un doble «sí» |
| `orders`: código único por restaurante | Confundir pedidos en cocina |
| `kitchen_tickets`: pedido y destino, únicos | Dos comandas |
| `outbox_messages`: clave de idempotencia única | Dos avisos iguales |

La unicidad de «una abierta» se logra con un índice único parcial.

## Ciclo de vida del pedido

| Español | `orders.status` |
| --- | --- |
| Pendiente de pago | `pending_payment` |
| Confirmado | `confirmed` |
| En preparación | `preparing` |
| En camino | `on_the_way` |
| Entregado | `delivered` |
| Cancelado | `cancelled` |
| Rechazado | `rejected` |

La especificación fija los siete estados, pero no la tabla completa de transiciones. Esta es la *propuesta* (D-12); parte de la de Closy y agrega `rejected`.

| Desde | Hacia | Quién |
| --- | --- | --- |
| (nuevo) | `confirmed` | Sistema: efectivo, hasta $300.000 |
| (nuevo) | `pending_payment` | Sistema: transferencia, o más de $300.000 |
| `pending_payment` | `confirmed` · `rejected` | Encargado |
| `pending_payment` · `confirmed` | `cancelled` | Cliente o encargado |
| `confirmed` | `preparing` · `rejected` | Encargado |
| `preparing` | `on_the_way` · `cancelled` | Encargado |
| `on_the_way` | `delivered` | Encargado |

`delivered`, `cancelled` y `rejected` son finales.

La función de transición, en una sola transacción:

1. Bloquea el pedido o compara el estado leído con el actual. Una transición repetida se rechaza.
2. Valida contra la tabla y contra quién actúa.
3. Escribe el estado y la fila de `order_events`.
4. Al entrar en `confirmed`, publica la comanda y encola la confirmación al cliente.
5. Al entrar en `cancelled` o `rejected` por acción del local, encola el aviso al cliente. Si cancela el cliente, alerta al panel.

Crear un pedido directamente en `confirmed` pasa por el mismo paso 4. Modificarlo (F-23) no cambia el estado: recalcula el total, actualiza la comanda existente y deja un evento de tipo modificación.

## Glosario

Usa estos nombres en el código; no inventes sinónimos.

| Español | Código | Significado |
| --- | --- | --- |
| Turno | `turn` | Una pasada del agente que produce una respuesta |
| Reserva | `lease` | Derecho temporal de un worker sobre una conversación |
| Comanda | `kitchen ticket` | Lo que cocina necesita para preparar un pedido |
| Escalar | `escalate` | Pasar la conversación a una persona y pausar el bot |
| Devolver | `release` | Regresar la conversación al bot |
| Encargado | `staff` | Quien opera el panel |
| Adición o variante | `modifier` | Opción de un plato, con o sin precio adicional |
| Comprobante | `payment receipt` | Imagen de la transferencia |
| Vigilante | `watchdog` | Proceso que libera turnos colgados y avisa fallos |
