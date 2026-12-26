# Arquitectura

Cómo se organiza el sistema y qué garantiza. Resume el [lienzo de arquitectura e infraestructura](https://claude.ai/artifact/Q7Y6XGrBuKhi4bjRCmpvop) (acceso privado) del 26 de diciembre de 2026. Lo marcado con *propuesta* no está en ese lienzo y se confirma en [decisiones.md](decisiones.md).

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
    D[(pedidos, catálogo, zonas)]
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

| Unidad | Qué corre |
| --- | --- |
| `api` | Webhook, API del panel, alertas en vivo (SSE) y los archivos estáticos del panel |
| `worker` | Ejecutor de turnos, emisor del outbox y vigilante |
| Postgres | Datos y las dos colas, por la red privada |
| Bucket | Comprobantes y audios, con retención de 30 días |

Un cambio llega a producción así: pruebas, staging con un número de prueba de Meta, migraciones con el comando previo al despliegue, y producción. Al apagarse, el worker deja de tomar conversaciones y termina las que tiene en 30 segundos.

## Módulos

| Módulo | Responsabilidad | Escribe en | Puede usar |
| --- | --- | --- | --- |
| `webhook` | Valida la firma, descarta duplicados, guarda y marca la conversación | `messages`, `customers`, `conversations` (turno pendiente) | `outbox`, para los estados de entrega |
| `orchestrator` | Reserva la conversación, transcribe, aplica guardas, llama al agente y cierra el turno | `conversations` (reserva, intentos, contadores), `messages` (transcripción), `customers` (aviso de datos) | `agent`, `escalation`, `orders`, `outbox` |
| `agent` | Bucle del modelo con herramientas y guarda de salida | Nada directamente | `catalog`, `cart`, `orders`, `escalation` |
| `catalog` | Menú, disponibilidad, horario, zonas y tarifas | `products`, `modifier_groups`, `modifiers`, `delivery_zones` | — |
| `cart` | Ítems, dirección, tarifa y total calculado | `carts` | `catalog`, `orders` |
| `orders` | Única máquina de estados e historial | `orders`, `order_items`, `order_events` | `kitchen`, `outbox` |
| `kitchen` | Publica y actualiza la comanda detrás de un destino intercambiable | `kitchen_tickets` | — |
| `escalation` | Motivos, pausa y devolución al bot | `conversations` (modo, motivo, encargado) | `outbox` |
| `outbox` | Encola y envía con orden y reintentos | `outbox_messages`, `messages` (salientes) | — |

El panel es un adaptador HTTP sobre estos módulos, no un décimo módulo con lógica propia. `restaurants` y `staff_users` pertenecen a la capa compartida de configuración y acceso.

Reglas entre módulos:

- Un módulo llama al servicio exportado de otro. No lee ni escribe sus tablas ni importa sus archivos internos.
- No hay ciclos. Si aparece uno, falta decidir quién es el dueño del dato.
- Quien orquesta abre la transacción y la pasa; los servicios aceptan la que reciben.

### Estructura de carpetas *(propuesta)*

```text
apps/
  server/
    src/
      main.api.ts          arranque del proceso api
      main.worker.ts       arranque del proceso worker
      modules/             un directorio por módulo de la tabla
      panel/               controladores HTTP, sesión y SSE
      platform/            configuración, base de datos, reloj, registros, bucket
        ai/                interfaces de modelo, transcriptor y decisor, y sus proveedores
        whatsapp/          cliente de Meta: envío, medios y firma
    test/                  integración y conversaciones
  panel/                   aplicación web estática
prisma/                    esquema, migraciones y semillas
docs/
```

`apps/server` y `apps/panel` pueden tener su propio `AGENTS.md` cuando existan y acumulen reglas que solo valgan ahí, con un `CLAUDE.md` al lado que lo importe.

## Cola de entrada: un turno a la vez

1. **Llega el webhook.** Se valida la firma de Meta sobre el cuerpo crudo, antes de leer el mensaje.
2. **Se guarda en `messages`,** único por id de Meta. Un reenvío no entra dos veces.
3. **Se marca la conversación** con turno pendiente, procesable 3 segundos después del último mensaje y nunca más de 10 después del primero.
4. **Un worker la reserva 60 segundos.** Toma la más antigua que esté libre, con `FOR UPDATE SKIP LOCKED`.
5. **Corre el turno:** transcribe, aplica guardas y llama al agente. Sin transacción abierta.
6. **Cierra de una vez:** carrito, pedido y respuesta al outbox en una sola transacción.

Los pasos 1 a 3 son una sola transacción del proceso `api`, que responde 200 en milisegundos. Si Postgres no responde, el webhook devuelve error y Meta reintenta.

- **Orden.** El turno lee todos los mensajes pendientes en orden de llegada. Uno que entra mientras corre queda pendiente y dispara el turno siguiente.
- **Reintentos.** Hasta 3 intentos con espera creciente. Al tercer fallo la conversación pasa al encargado y el cliente recibe un único aviso.
- **Caídas.** La reserva vence a los 60 segundos y otro worker retoma. Confirmar el pedido lleva una clave única por carrito.

**La reserva y la duración del turno** *(propuesta, D-13)*. Con los límites por llamada de abajo, un turno lento puede pasar de 60 segundos: otro worker lo tomaría y habría dos turnos vivos. Por eso:

- El turno completo tiene un límite de 45 segundos, y cada llamada recibe lo que quede de ese presupuesto.
- Cada reserva lleva un identificador propio. La transacción de cierre exige que siga vigente; si no, descarta todo.

**Los efectos de las herramientas** *(propuesta, D-14)*. Las herramientas que escriben preparan el cambio durante el turno y se aplican en la transacción de cierre. Así un turno que falla y se repite no agrega dos veces el mismo plato.

## Cola de salida: outbox

1. Se escribe en la misma transacción del turno o del cambio de estado.
2. El emisor toma el más antiguo de cada conversación, para no cruzar el orden.
3. Envía a Meta, una llamada por mensaje, con límite de 10 segundos.
4. Marca enviado y guarda el id que devuelve Meta.
5. El webhook de estado marca entregado o fallido.

- **Reintentos:** ante un 429, un 5xx o silencio, a los 2 s, 10 s, 1 min y 5 min. Tras el quinto intento queda fallido y suena una alerta en el panel.
- **Errores definitivos:** número inválido o ventana de 24 horas vencida. Fallido de inmediato, sin reintentos.
- **Duplicados:** la clave única impide escribir dos veces el mismo mensaje. Si el proceso cae entre enviar y marcar, el envío puede repetirse; ese riesgo se acepta en la fase 1.

Los mensajes del encargado y los avisos de pedido salen por esta misma tabla.

## Alertas en vivo

El panel las recibe por SSE. El worker y la API son procesos distintos, así que un evento nacido en el worker debe cruzar a la API: con `LISTEN/NOTIFY` de Postgres como señal, y la base como verdad *(propuesta, D-15)*. Al reconectarse, el panel vuelve a pedir el estado completo. Una alerta perdida nunca puede esconder un pedido.

## Límites y tiempos

Son valores iniciales, se nombran en un solo lugar de la configuración y se ajustan con el piloto.

| Control | Valor |
| --- | --- |
| Turnos en paralelo | 8 |
| Transcripciones en paralelo | 4 |
| Agrupar mensajes seguidos | 3 s, máximo 10 s |
| Reserva de la conversación | 60 s |
| Rondas de herramientas | 4 por turno |
| Reintento por llamada al modelo | 1, con espera aleatoria |
| Historial que se envía al modelo | 12 mensajes y el carrito |
| Largo de la respuesta | 300 tokens |
| Duración del audio | 60 s |
| Tiempo límite: transcribir | 10 s |
| Tiempo límite: llamada al modelo | 20 s |
| Tiempo límite: herramienta sobre Postgres | 2 s |
| Tiempo límite: envío a Meta | 10 s |

## Cuando algo falla

| Qué pasa | Qué hace el sistema |
| --- | --- |
| Meta reenvía un webhook | El id único lo descarta |
| El worker cae a mitad de un turno | La reserva vence y el vigilante devuelve la conversación a la cola |
| Falla el proveedor de IA | Reintenta una vez; con 30 % de errores en un minuto cambia al respaldo; si también falla, pasa al encargado con un único aviso |
| Postgres no responde | El webhook devuelve error y Meta entrega más tarde |
| Meta rechaza un envío | El outbox reintenta; si es definitivo, alerta en el panel |

## Qué se vigila

| Señal | Alerta cuando |
| --- | --- |
| Turno pendiente más antiguo | Pasa de 30 s por 2 min |
| Latencia del turno | El percentil 95 pasa de 15 s |
| Errores del modelo o del transcriptor | Más del 10 % en 5 min |
| Mensajes fallidos en el outbox | Hay alguno |
| Tokens y mensajes por pedido | Suben 30 % en una semana |
| Conexiones a Postgres | Más del 80 % en uso |

## Cómo se crece

Primero se sube el tope de turnos y se suman workers: la reserva evita turnos dobles. Redis entra en la fase 4, cuando haya varios restaurantes y el sondeo de Postgres pese. El cuello de botella es el proveedor de IA, no la base ni el webhook.
