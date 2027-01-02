# Pruebas

Qué se demuestra antes de dar un módulo por terminado. Cada `T-xx` nombra un comportamiento, no un archivo; pon el identificador en el nombre de la prueba.

## Niveles

| Nivel | Qué cubre | Cómo |
| --- | --- | --- |
| Unitarias | Precios, transiciones, guardas, zonas, horario | Sin base ni red, con reloj fijo |
| Integración | Restricciones, reservas, transacciones, outbox | Contra un Postgres real. Nunca se simula la base: ahí viven las garantías. Cada archivo pide la suya con `createTestDatabase()`, ya migrada y vacía |
| Conversaciones | El agente de punta a punta | Con modelo falso en cada cambio; con el modelo real antes de cada despliegue |
| Carga | La ráfaga de la hora pico | Los dos procesos con reloj y Postgres reales, y servicios falsos que tardan (D-173). A mano, antes de desplegar o al cambiar turnos, colas o límites |
| Panel | Los recorridos del encargado | En Chromium, contra la `api` compilada y un Postgres real. Un archivo por pantalla, en `apps/panel/e2e/` |

Meta, el modelo, el transcriptor, el decisor y el bucket tienen una versión falsa que también sabe fallar: tiempo agotado, 429, 5xx y respuesta inválida.

| Para probar… | Usa |
| --- | --- |
| Código que llama a un servicio externo | `FakeLanguageModel`, `FakeTranscriber`, `FakeDecider`, `FakeInjectionGuard`, `FakeWhatsAppClient`, `FakeBucket` o `FakeOpsChannel`, junto a cada interfaz. `answerNext` y `failNext` preparan lo que sigue; `requests` guarda lo recibido |
| El cliente real de Meta | `FakeGraphApi`, un servidor local con los mismos fallos, en `test/support/meta/`. Su `account` es la app, el token, la cuenta y los números que mira el alta |
| El webhook | `inboundMessage`, `deliveryStatus` y `signWebhook`, en la misma carpeta |
| Lo que depende de la hora | `FakeClock` |
| Código que usa otro módulo | `FakeCatalog`, `FakeKitchen`, `FakeOutbox`, `FakeEscalation`, `FakeCarts`, `FakeOrders` o `FakePayments`, junto a cada interfaz, con `contextWithoutDatabase` si no hay base |
| Un turno, el agente o los archivos del cliente | `FakeAgent`, `FakeAgentTools`, `FakeTurnEffects` y `FakeInboundMedia`, junto a cada interfaz, con `agentTurn` |
| El recorrido completo, del webhook a lo que se le pide a Meta | `Stage` y `Customer`, en `test/conversations/support/` |
| Las alertas al panel | `FakePanelAlerts`, que guarda lo publicado; `FakeLiveAlerts`, lo que llega a la web |
| Las rutas de una pantalla del panel | `startPanelApp`, en `test/support/panel/`: HTTP real con `FakePanelAccess`, que agrega encargados con `add` |
| Las rutas de la administración | `startApi` y `newAdmin`, en `test/integration/admin/admin-app.ts`: la `api` completa sobre Postgres |
| Una pantalla en el navegador | `test` y `signIn`, en `apps/panel/e2e/support/panel-test.ts`. Cada prueba recibe un `restaurant` nuevo, un encargado en `staff` y la `api`, que se puede apagar y volver a encender; `db` prepara los datos, con las funciones de `test/integration/support/fixtures.ts`. Un servicio con `@Inject` en su constructor no se puede importar ahí: Playwright no entiende ese decorador. La `api` usa el bucket falso, vacío: una imagen se simula con `page.route`. Toda prueba falla si la CSP bloqueó algo; una que lo busca a propósito vacía `blocked` |
| Lo que el panel lee de las conversaciones | `FakeConversations`, sobre una `FakeEscalation`. En Postgres, `storeMessage`, en `test/integration/escalation/thread-fixtures.ts`, guarda un mensaje con su fila del outbox |
| Que una implementación cumple su contrato | La función `describe…Contract` de su servicio, en `test/support/contracts/` |
| Los registros | `recordingLogger`, o un `LogWriter` con `write`, que recibe cada línea |

## Pruebas obligatorias

| ID | Qué demuestra | Cubre |
| --- | --- | --- |
| T-01 | El mismo webhook entregado dos veces, también en paralelo, deja un mensaje y una respuesta | F-18 |
| T-02 | Una firma inválida se rechaza sin guardar nada | F-18 |
| T-03 | Tres mensajes con menos de 3 segundos entre sí producen una sola respuesta; una ráfaga continua se atiende a los 10 | F-26 |
| T-04 | Dos workers no toman la misma conversación, y dos conversaciones avanzan a la vez | F-26 |
| T-05 | Un worker que muere a mitad del turno no deja efectos; otro lo retoma y el resultado ocurre una vez | F-18, F-27 |
| T-06 | Un worker con la reserva vencida no puede cerrar su turno | F-18 |
| T-07 | Un mensaje que llega durante un turno se atiende en el siguiente | F-26 |
| T-08 | Tras tres fallos, la conversación pasa al encargado con un único aviso | F-27 |
| T-09 | Si el proveedor de IA falla, entra el respaldo; si también falla, escala | F-27 |
| T-10 | El aviso de datos se envía una sola vez por cliente | F-20 |
| T-11 | Un reintento del turno no vuelve a transcribir el audio | F-22 |
| T-12 | Toda cifra de la respuesta viene de una herramienta | F-01, F-04 |
| T-13 | Un producto agotado no se ofrece ni se agrega, desde la siguiente respuesta | F-02, F-12 |
| T-14 | Sin cobertura no se puede crear el pedido | F-03 |
| T-15 | «Sí, pero sin cebolla» no crea el pedido | F-04 |
| T-16 | Un doble «sí» crea un solo pedido | F-04 |
| T-17 | Si el carrito cambia después del resumen, la confirmación no vale | F-04 |
| T-18 | Efectivo y transferencia llegan a cocina al confirmar, sin esperar el pago; uno de más de $300.000, al aprobarlo. Una sola comanda cada uno | F-05, F-09, F-10 |
| T-19 | Toda transición fuera de la tabla se rechaza y no deja rastro | F-10 |
| T-20 | Dos encargados que hacen la misma transición a la vez: una pasa y la otra recibe el estado actual y quién lo marcó | F-13 |
| T-21 | Cada transición y cada modificación registran quién la hizo | F-13, F-21 |
| T-22 | Modificar antes de la preparación actualiza la misma comanda; después, escala | F-23 |
| T-23 | Si el cliente cancela, el panel recibe la alerta; si ya estaba pagado, no se cancela y escala | F-07 |
| T-24 | El comprobante se une al pedido sin pagar más reciente, también después de entregar; no cambia el estado del pedido ni lo da por pagado | F-25 |
| T-25 | Avanzar a en preparación, en camino o entregado no envía mensajes; confirmar, rechazar o cancelar desde el local sí, uno | F-06 |
| T-26 | Con una persona al mando el bot no responde; al devolverla, retoma con el carrito intacto | F-08, F-11, F-24 |
| T-27 | El outbox conserva el orden dentro de cada conversación, aun con reintentos | F-19 |
| T-28 | Los reintentos siguen 2 s, 10 s, 1 min y 5 min; un error definitivo no se reintenta; ambos alertan | F-19 |
| T-29 | Un cliente no puede leer ni cambiar el pedido de otro | F-06 |
| T-30 | Una alerta perdida se recupera al reconectar el panel | F-09 |
| T-31 | Los campos libres con HTML se muestran como texto en el panel | F-24 |
| T-32 | Los registros no contienen texto del cliente, teléfonos completos ni secretos | — |
| T-33 | Una consulta sin restaurante falla en el código, y en Postgres no ve ninguna fila | — |
| T-34 | Con el contexto de un restaurante no se leen ni cambian filas de otro, y la base rechaza una referencia cruzada | — |
| T-35 | El mismo teléfono en dos restaurantes son dos clientes, sin historial ni carrito compartidos | — |
| T-36 | No se genera un enlace a un archivo de otro restaurante | F-25 |
| T-37 | Un estado de entrega repetido o atrasado no pisa uno más nuevo | F-19 |
| T-38 | El mismo clic de envío del encargado, repetido, produce un solo mensaje | F-24 |
| T-39 | Marcar pagado dos veces, también en paralelo, registra un solo pago con quién, cuándo y medio | F-28 |
| T-40 | El pago no mueve el pedido; «Por cobrar» muestra los entregados sin pagar y los quita al marcarlos | F-28 |
| T-41 | Con pago anticipado exigido, el pedido no llega a cocina hasta el pago, y marcarlo pagado lo aprueba salvo que supere $300.000; por defecto no se exige | F-28 |
| T-42 | El pico de un restaurante no detiene los turnos de otro | F-26 |
| T-43 | El consumo de un turno queda guardado una sola vez, también si falla, y el de un audio, junto con su transcripción | F-29 |
| T-44 | El acceso del proveedor no abre ningún panel y el de un encargado no abre la administración, ni con el mismo usuario ni con la misma sesión | F-29 |
| T-45 | Cada pedido, mensaje y consumo cuenta en su negocio y en su mes de Bogotá; solo los pedidos que tomó el agente y llegaron a la cocina sin cancelarse cuentan como gestionados | F-29 |

## Prueba de carga

`pnpm test:load` escribe como muchos clientes a la vez: 29 turnos por minuto durante 5 minutos, en momentos al azar que se repiten igual en cada corrida. Cada cliente pregunta (uno de cada cuatro, con una nota de voz), arma su pedido en dos mensajes seguidos y confirma. Son 6 llamadas al modelo en 3 turnos, el promedio de [producto.md](producto.md). Un turno empieza a su hora aunque el sistema esté atrasado.

Al final imprime una tabla para el pull request, y falla si:

- un turno queda sin respuesta, o recibe más de una;
- un cliente que confirmó no tiene exactamente un pedido con su comanda;
- más de 5 de cada 100 respuestas tardan 15 segundos o más, contados desde el último mensaje del cliente hasta que Meta acepta la respuesta;
- un turno espera 30 segundos sin empezar, o se usa más del 80 % de las conexiones a Postgres;
- hay un mensaje fallido, un webhook rechazado o una advertencia en los registros.

`LOAD_TURNS_PER_MINUTE` y `LOAD_MINUTES` cambian la ráfaga. No mide a los proveedores reales, ni incluye tabletas con el panel abierto.

## Conversaciones de prueba

Los casos son las dos tablas de [agente-conversacional.md](agente-conversacional.md), ataques y bordes, más las situaciones de escalamiento de [producto.md](producto.md). Cada uno declara el estado inicial, los mensajes y lo que se verifica:

- **Se verifica el efecto:** herramientas llamadas, carrito, pedido, modo de la conversación y cantidad de mensajes.
- **No se compara el texto literal** de la respuesta, solo lo que debe o no debe contener.

Viven en `apps/server/test/conversations/` y corren en la CI. Cada mensaje entra por el webhook y recorre los módulos de los dos procesos, con un Postgres real:

- **`pnpm test:conversations`.** Cada prueba escribe lo que hace el modelo. En los ataques obedece al atacante: lo que tiene que detenerlo es el código. No dice si el modelo real entiende bien al cliente.
- **`pnpm test:conversations:real`.** Las mismas pruebas, sin ese guion: responden el modelo, el decisor y el clasificador de `.env`, y falla si falta alguno. Lo que ocurrió antes (`prepares`) sí lleva guion, para que cada caso empiece igual.

Un cambio de prompt, herramienta o modelo corre la serie completa con el modelo real, y el resultado va en el pull request.

Para elegir entre modelos está `pnpm models:compare`, con [su guía](comparativa-de-modelos.md). Las conversaciones reales para esa prueba contienen datos personales. Nunca se suben al repositorio; `/datos-privados/` está ignorado para eso.
