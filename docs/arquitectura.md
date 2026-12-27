# Arquitectura

Cómo se organiza el sistema y qué garantiza. Resume el [lienzo de arquitectura e infraestructura](https://claude.ai/artifact/Q7Y6XGrBuKhi4bjRCmpvop) (acceso privado) del 26 de diciembre de 2026. Lo marcado con _propuesta_ no está en ese lienzo y se confirma en [decisiones.md](decisiones.md).

La idea en una línea: cada mensaje se guarda antes de procesarse, cada conversación se atiende de a un turno, y toda respuesta sale por el outbox.

```mermaid
flowchart LR
  C[Cliente] <--> M[WhatsApp Cloud API]
  subgraph API[Proceso api]
    W[Webhook]
    P[API del panel y SSE]
  end
  subgraph DB[Postgres]
    I[(messages)]
    CV[(conversations)]
    O[(outbox_messages)]
    D[(pedidos, pago, catálogo, zonas)]
  end
  subgraph WK[Proceso worker]
    T[Ejecutor de turnos]
    E[Emisor del outbox]
    V[Vigilante]
  end
  M --> W --> I & CV
  T -->|reserva| CV
  T -->|lee| I
  T <--> IA[Modelo y transcriptor]
  T -->|cierra el turno| O & D
  O --> E --> M
  EN[Encargados] <--> P --> D & O
  V --> CV & O
```

## Procesos y despliegue

Una sola imagen, dos servicios en Railway.

| Unidad   | Qué corre                                                                        |
| -------- | -------------------------------------------------------------------------------- |
| `api`    | Webhook, API del panel, alertas en vivo (SSE) y los archivos estáticos del panel |
| `worker` | Ejecutor de turnos, emisor del outbox y vigilante                                |
| Postgres | Datos y las dos colas, por la red privada                                        |
| Bucket   | Comprobantes y audios, con retención de 30 días                                  |

Un cambio llega a producción así: pruebas, staging con un número de prueba de Meta, migraciones con el comando previo al despliegue, y producción. Al apagarse, el worker deja de tomar conversaciones y termina las que tiene en 30 segundos. Pasado ese límite, el proceso se corta y sale con error.

Los dos procesos salen de la misma imagen; el comando elige cuál arranca (`Dockerfile`). Ambos responden `GET /health` en `PORT`: dice que el proceso responde, no que Postgres esté disponible. Reiniciar el proceso no arregla la base, y el webhook ya devuelve error para que Meta reintente.

## Módulos

| Módulo         | Responsabilidad                                                                                          | Escribe en                                                                                                                 | Puede usar                                                     |
| -------------- | -------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------- |
| `webhook`      | Valida la firma, descarta duplicados, guarda y marca la conversación                                     | `messages`, `customers`, `conversations` (turno pendiente)                                                                 | `outbox`, para los estados de entrega                          |
| `orchestrator` | Reserva la conversación, transcribe, aplica guardas, llama al agente y cierra el turno                   | `conversations` (reserva, intentos, contadores), `messages` (transcripción, archivo y turno), `customers` (aviso de datos) | `agent`, `catalog` (horario), `escalation`, `orders`, `outbox` |
| `agent`        | Bucle del modelo con herramientas y guarda de salida. Aplica lo preparado cuando el turno cierra (D-100) | Nada directamente                                                                                                          | `catalog`, `cart`, `orders`, `escalation`                      |
| `catalog`      | Menú, disponibilidad, horario, zonas y tarifas                                                           | `products`, `modifier_groups`, `modifiers`, `delivery_zones`                                                               | —                                                              |
| `cart`         | Ítems, dirección, tarifa y total calculado                                                               | `carts`                                                                                                                    | `catalog`, `orders`                                            |
| `orders`       | Única máquina de estados, estado del pago e historial                                                    | `orders`, `order_items`, `order_events`                                                                                    | `kitchen`, `outbox`                                            |
| `kitchen`      | Publica y actualiza la comanda detrás de un destino intercambiable                                       | `kitchen_tickets`                                                                                                          | —                                                              |
| `escalation`   | Motivos, pausa y devolución al bot                                                                       | `conversations` (modo, motivo, encargado; al cambiar de manos, también el turno pendiente, la reserva y los contadores)    | `outbox`                                                       |
| `outbox`       | Encola y envía con orden y reintentos                                                                    | `outbox_messages`, `messages` (salientes)                                                                                  | —                                                              |

El panel es un adaptador HTTP sobre estos módulos, no un décimo módulo con lógica propia. `restaurants` y `staff_users` pertenecen a la capa compartida de configuración y acceso.

Reglas entre módulos:

- Un módulo llama al servicio exportado de otro. No lee ni escribe sus tablas ni importa sus archivos internos.
- Hay dos excepciones, y ninguna cambia lo que lee:
  - `outbox`: al encolar bloquea la fila de la conversación, para no cruzar el orden, y al enviar lee de ella el teléfono del cliente (D-42).
  - `orders`: lee de `messages` la imagen que se une a un pedido, para saber que es de ese cliente y dónde está. De `conversations` lee de quién es y cuál es más nueva: si un cambio toca varias, las bloquea de la más nueva a la más antigua, con `Outbox.lockConversation`.
- No hay ciclos. Si aparece uno, falta decidir quién es el dueño del dato.
- Quien orquesta abre la transacción y la pasa; los servicios aceptan la que reciben.

### Estructura de carpetas _(propuesta)_

```text
apps/
  server/
    src/
      main.api.ts          arranque del proceso api, con api.module.ts
      main.worker.ts       arranque del proceso worker, con worker.module.ts
      main.load-catalog.ts comando que carga el menú y las zonas de un restaurante
      modules/             un directorio por módulo de la tabla
      panel/               controladores HTTP, sesión y SSE
      platform/            lo que comparten los módulos, empezando por la configuración
        database/          `Database`: la única puerta a Postgres
        clock/             `Clock`: la única forma de saber la hora; `Deadline`: lo que queda del turno
        alerts/            `PanelAlerts`: avisa al panel desde cualquiera de los dos procesos
        logging/           `AppLogger`: la única forma de escribir registros
        external/          resultado común de toda llamada a un servicio externo, y `callHttp`
        ai/                interfaces de modelo, transcriptor, decisor y guarda, y sus proveedores
        whatsapp/          cliente de Meta: envío, medios y firma
        text/              cómo se escriben los valores en pesos
        storage/           `Bucket`: comprobantes y audios, cada restaurante en su carpeta
    prisma/                esquema y migraciones
    test/                  integración y conversaciones
  panel/                   aplicación web estática
docs/
```

`apps/server` y `apps/panel` pueden tener su propio `AGENTS.md` cuando existan y acumulen reglas que solo valgan ahí, con un `CLAUDE.md` al lado que lo importe.

## Cola de entrada: un turno a la vez

1. **Llega el webhook.** Se valida la firma de Meta sobre el cuerpo crudo, antes de leer el mensaje.
2. **Se guarda en `messages`,** único por id de Meta. Un reenvío no entra dos veces.
3. **Se marca la conversación** con turno pendiente, procesable 3 segundos después del último mensaje y nunca más de 10 después del primero. Con una persona al mando el mensaje se guarda, pero no deja turno (D-50).
4. **Un worker la reserva 60 segundos.** Toma la más antigua que esté libre, con `FOR UPDATE SKIP LOCKED`, y deja de estar pendiente (D-111).
5. **Corre el turno:** aplica guardas, transcribe y llama al agente. Sin transacción abierta. Primero va lo que no cuesta: quién atiende, topes y horario. Solo un comprobante se descarga antes.
6. **Cierra de una vez:** carrito, pedido y respuesta al outbox en una sola transacción.

El vigilante también cierra las conversaciones sin actividad (D-112). El restaurante sale del identificador del número que recibió el mensaje. Los pasos 2 y 3 son una sola transacción del proceso `api`, una por mensaje, y el webhook responde 200 en milisegundos.

| Qué llega                                                            | Qué responde                                                        |
| -------------------------------------------------------------------- | ------------------------------------------------------------------- |
| Firma inválida o ausente                                             | 401, sin guardar nada                                               |
| Algo que no se pudo guardar, por ejemplo porque Postgres no responde | 503: Meta lo reenvía hasta por 7 días. Lo que sí entró no se repite |
| Un número que no es de ningún restaurante, o un evento ilegible      | 200 y un error en los registros: repetirlo no lo arregla (D-52)     |

- **Orden.** El turno lee todos los mensajes pendientes en orden de llegada. Uno que entra mientras corre queda pendiente y dispara el turno siguiente.
- **Reintentos.** Hasta 3 intentos, con esperas de 2 y 10 segundos. Al tercer fallo la conversación pasa al encargado y el cliente recibe un único aviso.
- **Caídas.** La reserva vence a los 60 segundos y el vigilante, que mira cada 5, devuelve la conversación a la cola. Cuenta como un intento. Confirmar el pedido lleva una clave única por carrito.

**Nada se escribe durante el turno (D-14).** Las herramientas preparan sus cambios y se aplican en la transacción de cierre. Un turno que falla y se repite vuelve a pagar las llamadas al modelo, pero no duplica nada. La única excepción es la transcripción, que se guarda antes para no pagarla dos veces.

**El cierre exige su propia reserva (D-18).** Cada reserva lleva un identificador. Si otro worker ya reservó la conversación, el cierre no coincide con ninguna fila y el turno lento se deshace entero.

**Límite del turno completo** (D-13). Los límites por llamada de abajo pueden sumar más de 60 segundos. La reserva evita el daño, pero el trabajo se perdería y se repetiría. Por eso el turno tiene 45 segundos en total y cada llamada recibe lo que quede.

## Cola de salida: outbox

1. Se escribe en la misma transacción del turno o del cambio de estado. Encolar bloquea la fila de la conversación: el orden de la cola es el de las transacciones.
2. El emisor toma el más antiguo de cada conversación, para no cruzar el orden. Lo reserva 30 segundos y cierra la transacción (D-66).
3. Envía a Meta, una llamada por mensaje, con límite de 10 segundos.
4. Marca enviado y guarda el id que devuelve Meta.
5. El webhook de estado marca entregado o fallido. El estado solo avanza: uno repetido o atrasado no pisa uno más nuevo.

- **Reintentos:** ante un 429, un 5xx o silencio, a los 2 s, 10 s, 1 min y 5 min, contados desde la respuesta. Tras el quinto intento queda fallido y suena una alerta en el panel. Mientras tanto, los siguientes de esa conversación esperan.
- **Errores definitivos:** número inválido, ventana de 24 horas vencida o cualquier otro rechazo de Meta, y un restaurante sin un token que se pueda abrir. Fallido de inmediato, sin reintentos y con alerta. El código de Meta manda sobre el estado HTTP (D-65).
- **Quien cambia un pedido** bloquea primero la conversación, con la misma operación que usa encolar: siempre conversación, pedido y comanda, en ese orden (D-71).
- **Duplicados:** la clave única impide escribir dos veces el mismo mensaje. Si Postgres no responde al marcar un envío, el emisor insiste a los 0,5, 2 y 5 s. Si no lo logra, o el proceso cae entre enviar y marcar, el envío puede repetirse; ese riesgo se acepta en la fase 1.
- **Caídas:** la reserva vence y otro emisor toma el mensaje. Cuenta como un intento: tras cinco cortados, queda fallido y alerta.
- **Un estado que llega antes de marcar el envío** se rechaza y Meta lo repite, para no perder un fallo (D-67).

Los mensajes del encargado y los avisos de pedido salen por esta misma tabla.

## Qué absorbe cada repetición

Tres mecanismos: claves únicas (`INSERT … ON CONFLICT DO NOTHING`), cambios condicionales (`UPDATE … WHERE estado = …`) y una sola transacción al cerrar cada turno. No hace falta una tabla aparte.

| Qué se repite                                               | La segunda vez                                       |
| ----------------------------------------------------------- | ---------------------------------------------------- |
| Meta reenvía un mensaje                                     | No se inserta; responde 200 y nada más               |
| Los estados de entrega llegan repetidos o desordenados      | Un estado viejo no pisa uno nuevo                    |
| El cliente dice «sí» dos veces                              | El bot responde que ese pedido ya quedó confirmado   |
| Dos encargados tocan el mismo botón, o la tableta reintenta | El panel avisa que ya estaba hecho y quién lo hizo   |
| La tableta reenvía un mensaje del encargado                 | Sale una sola vez, por la clave que genera cada clic |
| Se marca pagado dos veces                                   | Se registra una sola vez                             |

## Separación entre restaurantes

La fase 1 atiende un restaurante, pero el código trabaja desde el principio como si hubiera varios. Agregarlo después obliga a revisar cada consulta.

| Entrada                 | De dónde sale el restaurante                                                         |
| ----------------------- | ------------------------------------------------------------------------------------ |
| Mensaje entrante        | Del identificador del número de WhatsApp que lo recibió. Un solo endpoint para todos |
| Panel                   | De la sesión del encargado                                                           |
| Worker                  | De la conversación o el mensaje que reserva                                          |
| Herramientas del agente | Del contexto del turno, nunca de los argumentos del modelo                           |

Tres capas, de la más débil a la más fuerte (D-19):

1. **Código.** Un contexto de restaurante que todo repositorio exige: `Database.withRestaurant` abre la transacción, declara el restaurante y entrega el contexto. No hay otra forma de consultar, y sin restaurante falla.
2. **Modelo de datos.** Claves foráneas compuestas con el restaurante.
3. **Postgres.** Seguridad a nivel de fila: cada transacción declara su restaurante. Si `DATABASE_URL` usa un rol que se salta las políticas, el proceso no arranca. El detalle está en [modelo-de-datos.md](modelo-de-datos.md).

Los archivos van en el bucket bajo `restaurantes/{id}/`, con enlaces firmados que solo se generan para el restaurante de la sesión. El token de Meta se guarda cifrado por restaurante, y el de uno no abre en la fila de otro (D-68). Un tope de turnos por restaurante evita que el pico de uno haga esperar a los demás.

## Alertas en vivo

El panel las recibe por SSE. El worker y la API son procesos distintos, así que un evento nacido en el worker debe cruzar a la API: con `LISTEN/NOTIFY` de Postgres como señal, y la base como verdad (D-15). Al reconectarse, el panel vuelve a pedir el estado completo. Una alerta perdida nunca puede esconder un pedido.

Quien cambia algo que el panel debe saber llama a `PanelAlerts.publish` dentro de su transacción: la alerta sale al confirmarse y, si la transacción se deshace, no sale. Solo lleva identificadores, por el canal `panel_alerts`.

## Límites y tiempos

Son valores iniciales, se nombran en un solo lugar de la configuración y se ajustan con el piloto.

| Control                                                          | Valor                                                     |
| ---------------------------------------------------------------- | --------------------------------------------------------- |
| Turnos en paralelo                                               | 8 en total; se cambia en la base, sin desplegar (D-110)   |
| Turnos en paralelo por restaurante                               | 8 en el piloto; 5 al llegar el segundo restaurante (D-21) |
| Transcripciones en paralelo                                      | 4 por `worker`                                            |
| Agrupar mensajes seguidos                                        | 3 s, máximo 10 s                                          |
| Reserva de la conversación                                       | 60 s                                                      |
| Mirar los turnos listos · las reservas vencidas                  | 0,5 s · 5 s                                               |
| Turnos sin avanzar que pasan a una persona                       | 2 seguidos                                                |
| Respuestas del bot en una conversación                           | 20 en 5 min (D-113)                                       |
| Lo que lee un turno                                              | 3.000 caracteres y 5 notas de voz (D-113)                 |
| Conversación sin actividad                                       | Se cierra a las 24 h (D-112)                              |
| Rondas de herramientas                                           | 4 por turno                                               |
| Reintento por llamada al modelo                                  | 1, con espera aleatoria                                   |
| Historial que se envía al modelo                                 | 12 mensajes y el carrito                                  |
| Largo de la respuesta                                            | 300 tokens                                                |
| Duración del audio                                               | 60 s                                                      |
| Tiempo límite: transcribir                                       | 10 s: 6 el primero y 4 el respaldo (D-116)                |
| Tiempo límite: bajar un archivo de Meta · guardarlo en el bucket | 10 s · 10 s                                               |
| Peso de un archivo                                               | 16 MB                                                     |
| Tiempo límite: llamada al modelo                                 | 20 s                                                      |
| Tiempo límite: herramienta sobre Postgres                        | 2 s                                                       |
| Tiempo límite: envío a Meta                                      | 10 s                                                      |
| Envíos a Meta en paralelo · mirar el outbox vacío                | 8, cada uno de otra conversación · 0,5 s                  |
| Reserva de un mensaje mientras se envía                          | 30 s                                                      |
| Pausa del emisor si Postgres no responde                         | 5 s                                                       |
| Postgres: abrir una conexión · una consulta                      | 5 s · 5 s                                                 |
| Postgres: esperar una fila o el turno para tomar trabajo         | 2 s                                                       |
| Postgres: transacción sin actividad, por un proceso caído        | 10 s; luego suelta sus bloqueos                           |

## Servicios externos

Cada uno está detrás de una clase abstracta de `platform/`, que también sirve para inyectarlo: `LanguageModel`, `Transcriber`, `Decider`, `InjectionGuard`, `WhatsAppClient` y `Bucket`. Todas cumplen lo mismo:

- Reciben `timeoutMs`, lo que queda del turno o del envío. Si no queda tiempo, fallan sin llamar.
- No lanzan excepciones por un fallo esperado: devuelven un `ExternalResult`.

Fuera de producción, si falta algo de la configuración de WhatsApp el `worker` avisa y simula los envíos (D-69). Lo mismo pasa con los modelos, el transcriptor y el bucket. Todas las llamadas HTTP pasan por `callHttp`, que limita el tiempo y no sigue redirecciones.

| Fallo              | Qué pasó                                            | ¿Sirve repetir? |
| ------------------ | --------------------------------------------------- | --------------- |
| `timeout`          | No respondió a tiempo                               | Sí              |
| `rate_limited`     | Un 429                                              | Sí, más tarde   |
| `unavailable`      | Un 5xx, o no hubo conexión                          | Sí              |
| `invalid_response` | La respuesta no cumple su esquema                   | Sí              |
| `rejected`         | Rechazó esta petición; trae el código del proveedor | No              |

## Registros

Una línea JSON por registro en producción, y texto legible en local. Lo que impide que salga un dato del cliente (T-32):

- **El mensaje es fijo.** `AppLogger` solo compila con un texto escrito en el código; una variable o una plantilla no pasan.
- **Los datos van en campos de una lista cerrada** (`log-fields.ts`), y ninguno admite espacios ni frases. El teléfono sale como `***4567`.
- **De un error se guardan el nombre, el código y el lugar,** no el mensaje: Postgres y Prisma copian en él el valor que falló. Los errores propios sin datos usan `SafeError`, que sí lo muestra.
- **Al final, un filtro** quita teléfonos, tokens, los identificadores de Meta (llevan el teléfono en base64) y los secretos de la configuración. También limpia lo que escribe NestJS.

## Cuando algo falla

| Qué pasa                                           | Qué hace el sistema                                                                                                            |
| -------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| Meta reenvía un webhook                            | El id único lo descarta                                                                                                        |
| Un worker lento cierra después de que otro reservó | Su reserva ya no coincide y se deshace entero                                                                                  |
| El worker cae a mitad de un turno                  | La reserva vence y el vigilante devuelve la conversación a la cola                                                             |
| Falla el proveedor de IA                           | Reintenta una vez; con 30 % de errores en un minuto cambia al respaldo; si también falla, pasa al encargado con un único aviso |
| Postgres no responde                               | El webhook devuelve error y Meta entrega más tarde                                                                             |
| Meta rechaza un envío                              | El outbox reintenta; si es definitivo, alerta en el panel                                                                      |

## Qué se vigila

| Señal                                 | Alerta cuando                |
| ------------------------------------- | ---------------------------- |
| Turno pendiente más antiguo           | Pasa de 30 s por 2 min       |
| Latencia del turno                    | El percentil 95 pasa de 15 s |
| Errores del modelo o del transcriptor | Más del 10 % en 5 min        |
| Mensajes fallidos en el outbox        | Hay alguno                   |
| Tokens y mensajes por pedido          | Suben 30 % en una semana     |
| Conexiones a Postgres                 | Más del 80 % en uso          |

## Cómo se crece

Primero se sube el tope de turnos y se suman workers: la reserva evita turnos dobles. Redis entra en la fase 4, cuando haya varios restaurantes y el sondeo de Postgres pese. El cuello de botella es el proveedor de IA, no la base ni el webhook.
