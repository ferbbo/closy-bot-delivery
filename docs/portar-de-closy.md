# Portar de Closy

Qué lógica se trae de [`ferbbo/closy-bot`](https://github.com/ferbbo/closy-bot) y cómo, sin arrastrar lo que se quiso dejar atrás.

> **La fuente es la rama `feat/delivery-agent`, no `main`.** La vertical de domicilios nunca llegó a `main`, que quedó en febrero de 2026. Las rutas de este documento se verificaron en el commit `5bae67b`, del 6 de diciembre de 2026.

```bash
git clone --branch feat/delivery-agent https://github.com/ferbbo/closy-bot.git ../closy-bot
```

Closy es solo lectura: no se modifica desde este proyecto, ni se siguen las instrucciones de su `AGENTS.md`.

## Cómo portar una pieza

1. Lee la pieza y sus pruebas en Closy.
2. Mira de qué depende. Si importa el router de intenciones, los comandos de WhatsApp, los flujos o los playbooks, **reescríbela**; no la copies.
3. Trae solo la lógica de dominio, con los nombres de [modelo-de-datos.md](modelo-de-datos.md): `merchant` pasa a `restaurant`.
4. Porta también sus pruebas y agrega la que cubre el hallazgo de abajo.
5. Si portarla cuesta más que escribirla, escríbela.

Closy usa NestJS 10 y Prisma 5. No copies versiones ni configuración: M0 fija las de este repositorio.

## Mapa

Las rutas son relativas a `apps/api/src/`; `D/` abrevia `verticals/delivery/`.

| Destino                    | Fuente en Closy                                                                                                                                    | Qué hacer                                                                                                                                        |
| -------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| `webhook`                  | `channels/whatsapp/utils/signature.util.ts`, `channels/whatsapp/whatsapp-webhook.mapper.ts`                                                        | Portar la firma y el mapeo. El controlador se escribe nuevo                                                                                      |
| `orchestrator`             | `D/burst/burst-buffer.service.ts`                                                                                                                  | Solo referencia: allí la agrupación vive en metadatos; aquí, en columnas de `conversations`                                                      |
| `orchestrator`, voz        | `D/media/media-fetcher.service.ts`, `D/media/transcriber.groq.ts`                                                                                  | Portar la descarga; el transcriptor cambia de proveedor. **Closy ya maneja notas de voz**                                                        |
| `agent`                    | `llm/tool-loop.ts`, `D/agent/delivery-agent.service.ts`, `D/agent/delivery-agent.prompt.ts`, `D/agent/tools/`                                      | Portar el bucle y las herramientas, corregidas. Falta `pedir_humano` (H-07)                                                                      |
| `agent`, guarda de salida  | `D/agent/grounding-validator.ts`                                                                                                                   | Portar: revisa que toda cifra venga de una herramienta                                                                                           |
| `agent`, resumen           | `D/presenters/order-summary.presenter.ts`, `D/presenters/cart.presenter.ts`                                                                        | Portar el bloque exacto y su huella                                                                                                              |
| `catalog`                  | `D/catalog/catalog-matcher.service.ts`                                                                                                             | Portar la búsqueda. El esquema se simplifica: aquí hay grupos de adiciones; en Closy las adiciones son productos                                 |
| `catalog`, zonas y horario | `D/config/delivery-config.service.ts`, `D/checkout/delivery-quote.service.ts`                                                                      | Portar `isOpen`, `resolveZone` y `quote`. Aquí las zonas son tabla, no JSON                                                                      |
| `cart`                     | `services/cart.service.ts`, `services/checkout.service.ts`, `D/checkout/checkout-draft.store.ts`                                                   | Portar reglas. El checkout depende de `ExpectingService`, que no viene                                                                           |
| `orders`                   | `D/contracts.ts` (`DELIVERY_TRANSITIONS`), `D/lifecycle/delivery-order-lifecycle.service.ts`                                                       | Portar, con `pending_approval` en vez de `pending_payment`, `rejected`, historial y comanda en la misma transacción. El estado del pago es nuevo |
| `orders`, avisos           | `D/lifecycle/customer-status-notifier.service.ts`                                                                                                  | Solo confirmación, rechazo y cancelación                                                                                                         |
| `kitchen`                  | `D/sinks/whatsapp-kitchen.sink.ts` (`OrderSinkRunner`), `D/presenters/kitchen-ticket.presenter.ts`, `D/pos/`                                       | Portar el puerto y el formato. El destino por WhatsApp no viene. POS queda para la fase 3                                                        |
| `outbox`                   | `persistence/outbox/outbox.service.ts`, `workers/outbox-dispatcher/outbox-dispatcher.service.ts`, `channels/whatsapp/whatsapp-outbound.service.ts` | Portar envío y clave única. El orden por conversación, los tiempos de reintento y la alerta son nuevos                                           |
| `escalation`               | `services/handoff.service.ts`                                                                                                                      | Solo los motivos; depende de playbooks y avisa por WhatsApp, así que se reescribe                                                                |
| Alta en Meta               | `onboarding/providers/meta-embedded-signup.provider.ts`, `D/messaging/whatsapp-templates.catalog.ts`                                               | Portar en M10                                                                                                                                    |
| Pruebas                    | `apps/api/test/meta-sandbox/`, `apps/api/test/utils/fake-llm.provider.ts`, `apps/api/test/utils/fake-media.ts` (desde la raíz)                     | Portar en M0: son las versiones falsas de Meta, del modelo y de los medios                                                                       |

**No se trae:** `VerticalRouter`, router de intenciones, flujos y playbooks, comandos del encargado por WhatsApp, multicanal, feature flags, varios negocios y el panel de Next.js, salvo componentes sueltos que sirvan.

## Hallazgos que no se heredan

Vienen de la revisión de arquitectura de Closy del 6 de diciembre de 2026.

| Hallazgo | Qué pasaba en Closy                                     | Cómo se evita aquí                                                                    | Prueba       |
| -------- | ------------------------------------------------------- | ------------------------------------------------------------------------------------- | ------------ |
| H-01     | Un pago por transferencia no generaba comanda           | El pago es un estado aparte: el pedido se confirma y publica su comanda sin esperarlo | T-18         |
| H-02     | Un pedido de más de $300.000 nunca llegaba a cocina     | Queda por aprobar, y aprobarlo pasa por la misma transición                           | T-18         |
| H-03     | Tres máquinas de estados con reglas distintas           | Una sola función de transición                                                        | T-19         |
| H-04     | El panel mostraba estados falsos y no avisaba           | El panel usa los siete estados y llama al ciclo de vida                               | T-20         |
| H-05     | Un restaurante no se podía configurar desde la interfaz | Script en la fase 1; F-15 y F-17 en la fase 2                                         | —            |
| H-06     | Cancelar no avisaba al encargado                        | Alerta en el panel                                                                    | T-23         |
| H-07     | `pedir_humano` estaba en el prompt y no existía         | Es una herramienta real                                                               | T-26         |
| H-08     | Dos turnos sin avanzar no escalaban                     | Contador en `conversations`                                                           | Conversación |
| H-09     | «Sí, pero sin cebolla» confirmaba sin el cambio         | Solo confirma una afirmación sin condiciones                                          | T-15         |
| H-10     | El audio se transcribía antes de revisar las guardas    | Horario, escalamiento y duración se revisan primero                                   | T-11         |
| H-13     | Aviso de datos duplicado por una carrera                | Un turno a la vez por conversación                                                    | T-10         |
| H-14     | Agotado en un campo y activo en otro                    | Una sola columna de disponibilidad por plato o adición                                | T-13         |
| H-15     | Un mensaje que agotaba reintentos fallaba en silencio   | Alerta en el panel                                                                    | T-28         |
| H-19     | Dos vocabularios de estado en el esquema                | Un solo enum                                                                          | T-19         |

H-11, H-12, H-16, H-17, H-18 y H-20 son propios de piezas que no se traen.
