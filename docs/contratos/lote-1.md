# Contrato del lote 1

Lo que M1, M3, M7 y M8 acuerdan antes de avanzar a la vez. Está congelado: si no te alcanza, sigue la regla del ajuste de contrato de [plan.md](../plan.md).

## Qué ofrece cada módulo

El detalle de cada operación está en su archivo, que es la fuente.

| Servicio                                                      | Contrato                          | Lo implementa | Lo usan                                                                       |
| ------------------------------------------------------------- | --------------------------------- | ------------- | ----------------------------------------------------------------------------- |
| `Outbox`: encolar un mensaje y registrar un estado de entrega | `modules/outbox/outbox.ts`        | M8            | M1, para los estados de entrega; desde el lote 2, quien le escriba al cliente |
| `Kitchen`: publicar y actualizar la comanda                   | `modules/kitchen/kitchen.ts`      | M7            | `orders`, en el lote 2                                                        |
| `Catalog`: menú, búsqueda, agotados, zonas y horario          | `modules/catalog/catalog.ts`      | M3            | `cart`, `agent` y el panel, desde el lote 2                                   |
| `PanelAlerts`: avisar al panel dentro de la transacción       | `platform/alerts/panel-alerts.ts` | Ya está       | M7 y M8                                                                       |

`webhook` no exporta nada: su entrada es `/webhooks/whatsapp`, `GET` para la verificación de Meta y `POST` para los eventos.

## Quién edita qué

Las rutas son relativas a `apps/server/`, salvo las que empiezan por `docs/` y las de la raíz.

| Funcionalidad | Archivos suyos                                                                                                                                                     |
| ------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| M1            | `src/modules/webhook/`, `src/platform/whatsapp/webhook-signature.ts` y su prueba, `test/integration/webhook/`                                                      |
| M3            | `src/modules/catalog/`, `src/main.load-catalog.ts`, `test/integration/catalog/`. De la raíz: `package.json` (el comando `catalog:load`), `AGENTS.md` y `README.md` |
| M7            | `src/modules/kitchen/`, `test/integration/kitchen/`                                                                                                                |
| M8            | `src/modules/outbox/`, el resto de `src/platform/whatsapp/`, `src/platform/config/limits.ts`, `test/integration/outbox/`, `test/support/meta/`                     |

**Nadie edita** los tres contratos ni sus versiones falsas, `test/support/contracts/`, `test/integration/support/`, `api.module.ts`, `worker.module.ts`, `src/platform/` fuera de lo asignado, el esquema ni las migraciones. Ninguna de las cuatro necesita una dependencia ni una variable de entorno nueva.

**Los documentos son la excepción:** todas los actualizan. Cada una toca solo sus casillas del plan y sus secciones, y usa estos números para sus decisiones. Si dos agregan filas en el mismo sitio, al traer `main` se conservan las dos.

| M1          | M3          | M7          | M8          |
| ----------- | ----------- | ----------- | ----------- |
| D-50 a D-54 | D-55 a D-59 | D-60 a D-64 | D-65 a D-69 |

## Cómo se demuestra

Cada contrato tiene una serie de pruebas en `test/support/contracts/`. La versión falsa ya la pasa; la real la corre contra Postgres, desde `test/integration/<módulo>/`:

```ts
describeKitchenContract('PostgresKitchen', async () => {
  const db = await createTestDatabase();
  const alerts = new FakePanelAlerts();
  return {
    kitchen: new PostgresKitchen(alerts),
    alerts,
    createRestaurant: async () => (await createRestaurant(db.owner)).restaurantId,
    inRestaurant: (restaurantId, work) => db.database.withRestaurant(restaurantId, work),
    close: () => db.drop(),
    // createOrder y countTickets
  };
});
```

La serie cubre lo que ven los demás módulos, no todo lo que exige cada funcionalidad: la implementación agrega sus propias pruebas. Las versiones falsas guardan todo en memoria, así que no se deshacen con la transacción.

## Lo que ya está conectado

- **Módulos.** `api` importa `webhook`; `worker` importa `OutboxSenderModule`, donde va el emisor para que solo corra ahí. Los dos importan `catalog` y `kitchen`. Cada funcionalidad registra su implementación en su propio `*.module.ts`.
- **Outbox pendiente.** Hasta que M8 se fusione, usar `Outbox` en un proceso falla (D-45). En sus pruebas, M1 lo reemplaza por `FakeOutbox`.
- **HTTP.** `request.rawBody` trae los bytes exactos, y un cuerpo puede pesar 3 MB. Una prueba que arma su propia aplicación usa `HTTP_OPTIONS` y `configureHttp`.
- **Configuración.** Se inyecta con `APP_CONFIG`. Fuera de producción, una variable puede faltar: quien la necesita decide qué hace sin ella.
- **Tiempos.** La agrupación de mensajes, los reintentos del outbox y el límite de envío están en `limits.ts`.

## Para cada una

- **M1.** T-37 se demuestra dos veces: aquí, desde el webhook hasta `FakeOutbox`; en M8, contra Postgres. Un estado con `unknown_message` responde 200: Meta también informa mensajes que no enviamos.
- **M3.** La serie solo prueba el horario abierto siempre y sin horario. El cruce de medianoche, la hora de Bogotá y `opensAt` los demuestra M3 con sus pruebas. Dos zonas que comparten un barrio dejan al cliente sin respuesta posible: el script de carga debe rechazarlas.
- **M7.** `createOrder` de `fixtures.ts` ya crea una comanda. El contrato pide un pedido sin ella. El panel lee el contenido del pedido: al actualizar, lo que cambia en la comanda es su fecha, y esa prueba es de M7.
- **M8.** Al encolar, bloquea primero la fila de la conversación; si no, dos escritores pueden cruzar el orden. Un mensaje queda fallido por el emisor o por el webhook, y en los dos casos se alerta una sola vez.

## Para los lotes siguientes

- **C2.** Encolar bloquea la conversación. Quien además bloquee un pedido debe hacerlo siempre en el mismo orden, o dos transacciones pueden esperarse entre sí.
- **C2.** La confirmación que crea un turno es la respuesta de ese turno (D-16): se encola con origen `turn`, no también como `order_notice`.
- **C4.** Marcar una comanda como vista todavía no está en `Kitchen`.
