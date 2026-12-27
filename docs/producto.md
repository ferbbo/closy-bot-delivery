# Producto

Qué hace Closy Delivery y con qué criterio se acepta cada cosa. Resume la [especificación funcional](https://claude.ai/artifact/U2xdH7drEhM6NBntEdTLhc) (acceso privado) en su versión del 26 de diciembre de 2026, con el pago separado del pedido (F-28) y la separación entre restaurantes. Para el código manda este archivo: si la especificación cambia, se actualiza aquí.

## Alcance del MVP

Un restaurante de comidas rápidas con domicilio propio, una sede y un número en la API oficial de WhatsApp.

| Capacidad                 | Entra                                                                                     | Queda para después                                           |
| ------------------------- | ----------------------------------------------------------------------------------------- | ------------------------------------------------------------ |
| IA sobre el menú real     | Menú, precios, horario y cobertura, por texto y nota de voz                               | Fotos, venta sugerida, memoria de preferencias               |
| Pedido cerrado en el chat | Varios platos con variantes y adiciones, confirmación explícita, efectivo o transferencia | Links de pago, revisión automática de comprobantes, reservas |
| Tarifa por zona           | Zonas con tarifa fija; aviso fuera de cobertura                                           | Tarifa por mapa o distancia, multisede                       |
| Envío a cocina            | Comanda en el panel con alerta sonora, una vez por pedido                                 | Ticket impreso, KDS, POS                                     |
| Panel                     | Fase 1: operación. Fase 2: bandeja completa y configuración                               | Cierre de caja, rentabilidad, informes                       |
| Escalamiento a humano     | Alerta, pausa del bot y respuesta desde el panel                                          | Reparto entre varios agentes                                 |

Fuera de todas las fases de este documento: campañas, cupones y puntos, facturación electrónica, repartidores propios e integración con agregadores.

En la fase 1 el menú, las zonas y los accesos se cargan por script. El encargado opera solo en el panel, nunca por WhatsApp.

## Personas

- **Cliente:** escribe por WhatsApp.
- **Encargado:** atiende pedidos y conversaciones en el panel, en tableta o computador. Hay varios por turno.
- **Dueño:** configura el restaurante en el panel, desde la fase 2.

## Flujo de un pedido

1. El cliente escribe, envía una nota de voz o la foto del comprobante. El webhook valida la firma, descarta duplicados y guarda.
2. Tras 3 segundos sin mensajes nuevos, un worker toma la conversación, transcribe si hace falta y aplica las guardas.
3. El agente responde con herramientas que leen el catálogo y escriben el carrito.
4. Con la dirección, el servicio de zonas devuelve la tarifa o declara la dirección fuera de cobertura.
5. El bot muestra el resumen y el total. El cliente confirma.
6. El pedido pasa a confirmado, sea cual sea el medio de pago. Solo queda por aprobar si supera $300.000 o si el restaurante exige pago anticipado.
7. Al entrar en confirmado, el cliente recibe la confirmación y la comanda aparece en el panel, una sola vez.
8. El encargado lo avanza a en preparación, en camino y entregado. El cliente solo se entera si pregunta.

**El pago corre aparte.** El cliente puede pagar antes o después de recibir, en efectivo, por Nequi o por transferencia. El encargado lo marca en cualquier momento, y el pedido queda cerrado cuando está entregado y pagado.

Un pedido de más de $300.000 queda por aprobar y la conversación pasa al encargado, que lo aprueba o lo rechaza.

## Funcionalidades de la fase 1

### Cliente, por WhatsApp

| ID   | Funcionalidad                                            | Criterio de aceptación                                                                                                                                                                                                                                                          |
| ---- | -------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| F-01 | Consultar menú, precios, horario y cobertura             | Ningún precio ni producto sale del modelo: todos vienen de una consulta a la base de datos                                                                                                                                                                                      |
| F-02 | Armar el pedido con varios platos, variantes y adiciones | El carrito persiste entre mensajes. Un producto agotado no se ofrece ni se agrega                                                                                                                                                                                               |
| F-03 | Dar la dirección y recibir la tarifa                     | La tarifa es la de la zona configurada. Fuera de cobertura no se crea pedido                                                                                                                                                                                                    |
| F-04 | Confirmar el pedido                                      | El bot muestra ítems, domicilio y total calculado por código. Solo una afirmación sin condiciones crea el pedido                                                                                                                                                                |
| F-05 | Pagar en efectivo o por transferencia                    | El medio de pago no frena la cocina: el pedido confirmado se prepara y se paga antes o después de recibirlo, en efectivo, por Nequi o por transferencia (F-28)                                                                                                                  |
| F-06 | Recibir la confirmación y consultar el estado            | El único mensaje proactivo de avance es la confirmación. Los demás estados se informan cuando el cliente pregunta. Si el local rechaza o cancela, el cliente sí recibe aviso                                                                                                    |
| F-07 | Cancelar antes de la preparación                         | El pedido se cancela y el panel alerta al encargado. Si ya estaba pagado, pasa al encargado para resolver la devolución                                                                                                                                                         |
| F-08 | Pedir hablar con una persona                             | El bot pasa la conversación al encargado y deja de responder                                                                                                                                                                                                                    |
| F-22 | Usar notas de voz                                        | Se transcribe y se responde igual que a un texto. La transcripción queda guardada y visible en el panel. Si no se entiende, el bot pide repetir o escribir. Más de 60 segundos no se transcribe: pide uno más corto o texto                                                     |
| F-23 | Modificar el pedido confirmado                           | Solo antes de la preparación. El total se recalcula en código y el cliente confirma el cambio; la misma comanda se actualiza con alerta. Ya en preparación, o si ya está pagado, pasa al encargado                                                                              |
| F-25 | Enviar el comprobante por el chat                        | Puede llegar antes o después de la entrega. La imagen se guarda unida al pedido sin pagar más reciente del cliente (si tiene varios, el encargado elige) y el bot acusa recibo. El encargado la ve junto al pedido y desde ahí lo marca pagado; el bot nunca lo da por recibido |

### Encargado, en el panel

| ID   | Funcionalidad                                                              | Criterio de aceptación                                                                                                                                                                                                                                                                                                                                              |
| ---- | -------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| F-09 | Recibir la comanda                                                         | Aparece en vivo con alerta sonora al confirmarse el pedido, una sola vez, con ítems, notas, dirección, total y medio de pago. Una modificación actualiza esa misma comanda, con alerta                                                                                                                                                                              |
| F-10 | Cambiar el estado: aprobar, en preparación, en camino, entregado, rechazar | Cada acción llama al único ciclo de vida. Aprobar un pedido que está por aprobar lo confirma y muestra la comanda. El pago va aparte (F-28)                                                                                                                                                                                                                         |
| F-28 | Marcar el pedido como pagado y ver lo que falta por cobrar                 | El pago es un estado aparte (pendiente, comprobante recibido, pagado) y se marca en cualquier momento, también después de entregar. El encargado elige el medio con que se pagó, y queda quién y cuándo. La vista «Por cobrar» lista los entregados sin pagar. Si el restaurante exige pago anticipado (por defecto no), el pedido espera por aprobar hasta el pago |
| F-11 | Atender una conversación escalada                                          | La alerta trae el motivo. El encargado lee el hilo, responde desde el panel y devuelve la conversación al bot                                                                                                                                                                                                                                                       |
| F-12 | Marcar un producto como agotado y reactivarlo                              | Se refleja en la siguiente respuesta del bot                                                                                                                                                                                                                                                                                                                        |
| F-13 | Entrar con un acceso por encargado                                         | Varios trabajan a la vez. Cada cambio registra quién lo hizo, y una transición repetida se rechaza                                                                                                                                                                                                                                                                  |
| F-24 | Conversar con el cliente desde el panel                                    | Abre el chat de una conversación escalada o de un pedido en curso y lee el hilo completo. Al tomarlo, el bot se pausa. Cada mensaje sale por el outbox y registra quién lo escribió. Al terminar, la devuelve al bot, que retoma con el hilo y el carrito como quedaron                                                                                             |

### Sistema

| ID   | Funcionalidad                                                  | Criterio de aceptación                                                                                                                                                                                 |
| ---- | -------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| F-18 | Procesar cada mensaje entrante una sola vez                    | Un reintento de Meta no genera dos respuestas ni dos pedidos, aunque el worker se caiga a mitad del turno                                                                                              |
| F-19 | Reintentar los salientes y alertar si fallan                   | Reintentos a los 2 s, 10 s, 1 min y 5 min. Un mensaje fallido genera una alerta. Un error definitivo no se reintenta: el panel lo muestra para que el encargado llame                                  |
| F-20 | Mostrar el aviso de tratamiento de datos en el primer contacto | Se envía una sola vez por cliente                                                                                                                                                                      |
| F-21 | Registrar quién cerró cada pedido: el bot o una persona        | El porcentaje cerrado por el bot sale de una consulta                                                                                                                                                  |
| F-26 | Responder una sola vez a mensajes seguidos                     | Con menos de 3 segundos entre mensajes, una sola respuesta los cubre todos. Un turno a la vez por conversación, y dos conversaciones nunca se esperan entre sí                                         |
| F-27 | Pasar al encargado cuando el sistema falla                     | Tras tres fallos del turno, o si el proveedor de IA y su respaldo no responden, la conversación pasa al panel y el cliente recibe un único aviso. Si el worker cae, otra instancia retoma en un minuto |

## Funcionalidades de la fase 2

No se construyen todavía. Se listan para no cerrarles la puerta.

| ID   | Funcionalidad                                    | Criterio de aceptación                                               |
| ---- | ------------------------------------------------ | -------------------------------------------------------------------- |
| F-14 | Bandeja completa de conversaciones               | Se ven todos los hilos; el dueño puede tomar cualquiera y devolverlo |
| F-15 | Configurar menú, zonas, horario y medios de pago | El restaurante queda operativo sin tocar la base de datos            |
| F-16 | Gestionar accesos del panel                      | El dueño crea y desactiva accesos                                    |
| F-17 | Crear un restaurante desde la interfaz           | Queda activo sin script                                              |

## Cuándo interviene el encargado

**Escala:** el bot se pausa y el encargado toma la conversación. **Delega:** el bot sigue y el encargado hace una acción. En todos los casos el panel muestra el motivo.

| Situación                                                  | Tipo   | Qué hace el bot                                              |
| ---------------------------------------------------------- | ------ | ------------------------------------------------------------ |
| El cliente pide una persona                                | Escala | Avisa y se pausa                                             |
| Dos turnos seguidos sin avanzar                            | Escala | Avisa que lo atenderá una persona y se pausa                 |
| Insultos, reclamos o reembolsos                            | Escala | Respuesta neutra y se pausa                                  |
| Fuera de cobertura y el cliente quiere hablar con el local | Escala | No crea pedido; se pausa si el cliente acepta                |
| Pedido de más de $300.000                                  | Escala | Crea el pedido por aprobar y pasa la conversación            |
| Cambio o cancelación ya en preparación                     | Escala | No modifica ni cancela; pasa la conversación                 |
| Cambio de un pedido ya pagado                              | Escala | No modifica; pasa la conversación                            |
| Cancelación de un pedido ya pagado                         | Escala | No cancela; pasa la conversación para resolver la devolución |
| Tope de turnos o tokens superado                           | Escala | Se pausa                                                     |
| Pago pendiente o comprobante recibido                      | Delega | Sigue atendiendo; el pedido va a cocina igual                |

Además, el encargado puede tomar por su cuenta el chat de cualquier pedido en curso.

## Objetivos de operación del piloto

- **Carga:** unos 200 pedidos diarios y picos de 600 en unas 5 horas. En la ráfaga, 29 turnos y 58 llamadas al modelo por minuto.
- **Respuesta:** unos 10 segundos por turno; 95 de cada 100 en menos de 15.
- **Recuperación:** la base se restaura a cualquier momento de las últimas cuatro semanas. Ningún mensaje se pierde si un proceso cae.

## Fases y compuertas

Una fase se abre cuando la anterior cumple su compuerta, no por fecha.

1. **Validación.** Compuerta: dos semanas de operación, 50 pedidos reales, 60 % o más cerrados por el bot y ningún pedido confirmado que no llegue a cocina.
2. **Base mínima.** Compuerta: un restaurante nuevo se da de alta y opera una semana sin que nadie toque la base de datos.
3. **Diferenciar:** fotos, cobro en el chat, POS, venta sugerida. Compuerta: varios restaurantes o una segunda vertical.
4. **Escala:** multisede, segunda vertical, colas en Redis y procesos separados.
