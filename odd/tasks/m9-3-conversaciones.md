# M9.3 · Conversaciones

Objetivo: que el encargado vea las conversaciones, las tome, escriba al cliente y las devuelva al bot.
Rama: `claude/m9-3-conversaciones`. Entrega: `single-pr`. Pruebas: Jest (`pnpm test`, `pnpm test:integration`) y Playwright (`pnpm test:panel`).

## Specs

Copiado literalmente de `docs/plan.md`, `docs/producto.md` y `docs/pruebas.md`:

- **S1.** «Conversaciones escaladas y chat: tomar, escribir y devolver»
- **S2.** F-11: «Atender una conversación escalada». Criterio: «La alerta trae el motivo. El encargado lee el hilo, responde desde el panel y devuelve la conversación al bot»
- **S3.** F-24: «Conversar con el cliente desde el panel». Criterio: «Abre el chat de una conversación escalada o de un pedido en curso y lee el hilo completo. Al tomarlo, el bot se pausa. Cada mensaje sale por el outbox y registra quién lo escribió. Al terminar, la devuelve al bot, que retoma con el hilo y el carrito como quedaron»
- **S4.** T-31: «Los campos libres con HTML se muestran como texto en el panel»
- **S5.** T-38: «El mismo clic de envío del encargado, repetido, produce un solo mensaje»
- **S6.** «Cada pantalla incluye sus rutas en la API y sus pruebas en navegador.»
- **S7.** De `docs/contratos/lote-4.md`: `Conversations` real, que pasa `describeConversationsContract`; «Las rutas», «Las alertas en vivo» y, en «Para cada una», M9.3. Se citan por referencia: ese documento es la fuente.

## Tasks

Ruta: todas en línea, sin motivo para delegar.

- [ ] **T1** (S7): `PostgresConversations` y la alerta `customer_message_received`.
- [ ] **T2** (S1 a S3, S5 a S7): rutas de `/api/panel/conversations` y sus pruebas.
- [ ] **T3** (S1 a S5, S7): lista, chat, sonido y avisos en la web, con pruebas en navegador.
- [ ] **T4**: documentos y cierre.

## Log

- **L1.** Fila del lote 4 en `docs/plan.md`, literal:

  > | ID | Nombre | Modo | Depende de | Integración |
  > | --- | --- | --- | --- | --- |
  > | M9.3 | `m9-3-conversaciones` | Paralelo | M9.1 | Sí |

  Sección, literal:

  > ### M9 · Panel operativo
  >
  > Cada pantalla incluye sus rutas en la API y sus pruebas en navegador.
  >
  > **M9.3 · Conversaciones**
  >
  > - [ ] Conversaciones escaladas y chat: tomar, escribir y devolver
  >
  > **Cubre** F-11, F-24. **Pruebas** T-31, T-38.

- **L2.** Carril A toma la funcionalidad, 2026-12-28 12:33 UTC.
