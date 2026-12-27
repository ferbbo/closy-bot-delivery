# Contrato del lote 3

Lo que M2.1, M2.2, M4.2 y M4.3 acuerdan antes de empezar, y lo que M4.4 junta. Está congelado: si no te alcanza, sigue la regla del ajuste de contrato de [plan.md](../plan.md).

## Qué ofrece cada pieza

El detalle de cada operación está en su archivo, que es la fuente.

| Servicio                                                      | Contrato                                      | Lo implementa | Lo usa      |
| ------------------------------------------------------------- | --------------------------------------------- | ------------- | ----------- |
| `Agent`: responde un turno, sin escribir nada                 | `modules/agent/agent.ts`                      | M4.2          | M2.1        |
| `AgentTools`: lo que el modelo puede consultar y preparar     | `modules/agent/agent-tools.ts`                | M4.3          | M4.2        |
| Nombres y argumentos de las doce herramientas                 | `modules/agent/tool-arguments.ts`             | Ya está       | M4.2 y M4.3 |
| `TurnEffects`: escribe lo preparado, al cerrar el turno       | `modules/agent/turn-effects.ts`               | M4.3          | M2.1        |
| `InboundMedia`: transcribe notas de voz y guarda imágenes     | `modules/orchestrator/media/inbound-media.ts` | M2.2          | M2.1        |
| `Deadline`: cuánto queda del turno                            | `platform/clock/deadline.ts`                  | Ya está       | Las cuatro  |
| `callHttp`, `readJson` y `failureOfStatus`: toda llamada HTTP | `platform/external/http-call.ts`              | Ya está       | M2.2 y M4.2 |

## Quién edita qué

Las rutas son relativas a `apps/server/`.

| Funcionalidad                            | Archivos suyos                                                                                                                                                              | Decisiones    |
| ---------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------- |
| M2.1                                     | `src/modules/orchestrator/`, menos `media/`; `prisma/`; `src/platform/database/`; `test/integration/orchestrator/`                                                          | D-110 a D-114 |
| M2.2                                     | `src/modules/orchestrator/media/`; `src/platform/storage/`; `src/platform/whatsapp/`; `transcriber*` en `src/platform/ai/`; `test/support/meta/`; `test/integration/media/` | D-115 a D-119 |
| M4.2                                     | `src/modules/agent/loop/`; lo demás de `src/platform/ai/`                                                                                                                   | D-120 a D-124 |
| M4.3                                     | `src/modules/agent/tools/`; `test/integration/agent/`                                                                                                                       | D-125 a D-129 |
| M4.4, cuando las cuatro estén fusionadas | `agent.module.ts`, `test/conversations/`, `package.json` y lo que haga falta para juntarlas                                                                                 | D-130 a D-134 |

**Nadie edita** los contratos ni sus versiones falsas, `ai.module.ts`, `storage.module.ts`, `whatsapp.module.ts`, `worker.module.ts`, `api.module.ts`, `test/support/` (salvo `meta/`, que es de M2.2), `test/integration/support/` ni los módulos de los lotes 1 y 2. `limits.ts` ya tiene los tiempos y topes del turno; un valor que solo usa una funcionalidad va en su carpeta.

- **Solo M2.1 agrega una migración:** el sitio del tope total de turnos (P-08) y la función para encontrar conversaciones sin actividad (P-07).
- **Ninguna agrega una dependencia ni una variable de entorno** (D-105). El respaldo del transcriptor es una constante de M2.2.
- **Los documentos son la excepción:** cada una toca sus casillas del plan y sus secciones. Si dos agregan filas en el mismo sitio, al traer `main` se conservan las dos. La línea «Estado del repositorio» de `AGENTS.md` la actualiza M4.4, que cierra el lote.

## Cómo corre un turno

1. **Reserva** (M2.1). El identificador del turno es nuevo en cada intento.
2. **Mensajes por atender** (M2.1): los del cliente sin `turn_id` que llegaron después del último mensaje **de una persona** (D-102). Si no hay ninguno, el turno se cierra callado.
3. **Guardas que no necesitan el archivo** (M2.1): quién atiende, horario, frecuencia y topes. Van antes de descargar o transcribir (H-10).
4. **Archivos** (M2.1 llama a `InboundMedia`).
5. **El agente** (`Agent.respond`), sin transacción abierta. Si solo había imágenes o mensajes no admitidos, no se llama.
6. **Cierre**, en una sola transacción de M2.1 y en este orden:
   1. Suelta su propia reserva con un cambio condicional. Si no toca ninguna fila, no escribe nada más (D-18). Ese cambio también bloquea la conversación (D-71).
   2. Pone `turn_id` en los mensajes que atendió, salvo que escale por un fallo, y suma contadores.
   3. Une el comprobante, si llegó una imagen y hay un pedido sin pagar, y escribe su `media_key`.
   4. `TurnEffects.apply`.
   5. Escala o encola la respuesta, nunca las dos.

| Qué devolvió            | Qué hace el cierre                                                         |
| ----------------------- | -------------------------------------------------------------------------- |
| `failed`, del agente    | Escala con `system_failure`, sin repetir el turno (D-106)                  |
| `outdated`, de `apply`  | Deshace la transacción completa. Cuenta como un intento fallido            |
| `escalate`              | Escala con ese motivo y `text: null`: el cliente lee el texto fijo (D-101) |
| `answered: true`        | No encola nada: `orders` ya escribió la respuesta                          |
| `escalation` de `apply` | Escala con ese motivo. Como el pedido ya respondió, `notice` va en `null`  |
| `reply`                 | Encola el texto, con lo que el orquestador tenga que agregar antes (D-108) |

## Cómo termina el agente

- **`reply`.** Si `ToolSession.summary` no es `null`, el texto lo lleva completo, una vez y sin cambios. Si no cabe con el texto del modelo, sale solo el resumen. Vale también cuando la guarda de salida reemplaza la respuesta: el carrito ya recuerda ese resumen, y sin verlo el cliente podría confirmar algo que no leyó.
- **`confirm` y `escalate`.** Los pide una herramienta. El bucle se detiene ahí: no corre las llamadas que faltan ni vuelve al modelo.
- **Cambios.** Se guardan también al escalar, para que el carrito siga cuando la conversación vuelva. El carrito confirmado va en el final, no en `changes.cart`.

## Cómo se demuestra

Cada contrato tiene su serie en `test/support/contracts/`: `describeAgentContract`, `describeAgentToolsContract`, `describeTurnEffectsContract` y `describeInboundMediaContract`. La versión falsa ya la pasa; la real la corre desde su carpeta. La de `TurnEffects` se comprobó además contra Postgres, con el carrito y los pedidos reales.

| Para probar…                               | Usa                                                                                                                                                                   |
| ------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Un turno para el agente o las herramientas | `agentTurn`, en `test/support/agent-turn.ts`                                                                                                                          |
| El orquestador                             | `FakeAgent`: `finishNext`, `failNext`, y `duringNext` para lo que ocurre a mitad de un turno. `FakeTurnEffects`, y `FakeInboundMedia` con `setVoiceNote` y `failNext` |
| El bucle del modelo                        | `FakeLanguageModel` con `FakeAgentTools`, que valida los argumentos como las reales y responde lo que le prepares                                                     |
| Los registros                              | `recordingLogger`, en `test/support/recording-logger.ts`                                                                                                              |

## Lo que ya está conectado

- **Servicios externos.** `AiModule` y `WhatsAppModule` los usa el `worker`; `StorageModule`, los dos procesos. Fuera de producción, si falta configuración se usa la versión falsa y se avisa. Con la configuración completa, lo que falta por escribir falla al usarse (D-45). Cada `*-connection.ts` es de quien escribe la real: al hacerlo, cambia la prueba que dice «Until M…».
- **Módulos.** `OrchestratorModule` ya importa todo lo que un turno necesita. `MediaModule` lo completa M2.2.
- **El agente del `worker` es el falso** hasta M4.4, y responde siempre lo mismo (D-107). En producción falla.

## Para cada una

- **M2.1.** Atiende el comprobante (F-25): solo guarda la imagen si el cliente tiene un pedido sin pagar. Con `missing` pide que la envíe de nuevo y no une nada; con `failed` repite el turno. Con el local cerrado responde el horario sin llamar al agente, salvo que el cliente tenga un pedido en curso: entonces lo llama con `acceptsOrders: false` (D-103). El comprobante se recibe también cerrado. Un mensaje que llega durante el turno queda sin `turn_id`: la conversación sigue pendiente. El clasificador de inyecciones es un apoyo: si no responde, el turno sigue. `tokens` cuenta también cuando el agente devuelve `failed`. Al escalar por un fallo, los mensajes quedan sin `turn_id`: si la persona devuelve la conversación sin haber escrito, el bot todavía los responde.
- **M2.2.** El webhook no trae la duración: sale del archivo OGG. Va en la misma escritura la transcripción y la `media_key` del audio; si solo falla el bucket, la transcripción se guarda igual. Un archivo que pasa de `MEDIA_SIZE_LIMIT_BYTES` es `too_long` si es audio y `missing` si es imagen. La firma del bucket se escribe con `node:crypto` y se prueba con los ejemplos publicados de la versión 4. El token del restaurante se abre con `AccessTokenVault`.
- **M4.2.** Las instrucciones no llevan nada que cambie entre turnos: ni menú, ni precios, ni si está abierto. Sí el nombre del restaurante. La guarda de salida acepta cifras y enlaces de `ToolOutcome.content`, de `ToolSession.cart` y de `summary`, y de nada más: tampoco del historial. `stalled` sigue la regla de D-109.
- **M4.3.** El texto del cliente que confirma está en `AgentTurn.messages`: con `Decider` y `Carts.review` se decide si ese «sí» alcanza, y ante la duda no se confirma (T-15). `pedir_humano` va también cuando el cliente dice que ya pagó un pedido cancelado o rechazado (D-93), con `sensitive_topic`. Los motivos `large_order`, `order_in_preparation` y `order_with_payment` salen de la tabla de [lote-2.md](lote-2.md), como final de la herramienta que lo descubrió. El carrito y los pedidos reales ya se probaron juntos, en paralelo y al deshacer la transacción (`cart-with-orders.test.ts`): corre la serie de `TurnEffects` con ellos.
- **M4.4.** Reemplaza las versiones falsas en `agent.module.ts` y borra las que ocupan el lugar en producción.

## Para el lote siguiente

- **C4.** El enlace de un comprobante sale de `Payments.receiptUrl`, y `StorageModule` ya está en `api`. Con la versión falsa del bucket el enlace no abre nada, porque cada proceso guarda sus archivos en memoria.
