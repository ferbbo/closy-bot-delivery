# Contrato del lote 4

Lo que M9.1 le entrega a las tres pantallas, y lo que M9.2, M9.3 y M9.4 acuerdan entre ellas. Está congelado: si no te alcanza, sigue la regla del ajuste de contrato de [plan.md](../plan.md).

**Las pruebas en navegador** usan `@playwright/test`, ya aceptado (D-148 en [decisiones.md](../decisiones.md)). M9.1 deja la base, en `apps/panel/e2e/support/`, y su paso en la CI; cada pantalla agrega su archivo en `apps/panel/e2e/`. Sin ellas ninguna funcionalidad del lote se cierra.

## Qué ofrece cada pieza

El detalle de cada operación está en su archivo, que es la fuente. Las rutas son relativas a `apps/server/src/`.

| Servicio | Contrato | Lo implementa | Lo usan |
| --- | --- | --- | --- |
| `PanelAccess`: iniciar sesión y saber de quién es | `panel/access/panel-access.ts` | M9.1 | `StaffGuard` y las rutas de la sesión |
| `LiveAlerts`: las alertas de un restaurante, a medida que llegan | `panel/live/live-alerts.ts` | M9.1 | La ruta SSE, de M9.1 |
| `Conversations`: la lista, el hilo y sus archivos | `modules/escalation/conversations.ts` | M9.3 | M9.3 |
| `PanelController`, `CurrentStaff` y `ValidPipe`: una ruta con sesión y datos validados | `panel/http/` y `panel/access/staff-guard.ts` | Ya está | Las cuatro |
| `OrderViews`: el pedido como lo muestran las pantallas | `panel/order-views/order-views.ts` | Ya está | M9.2 y M9.4 |
| `StaffNames`: el nombre de cada `staffUserId` que devuelven los módulos | `panel/staff-names/staff-names.ts` | Ya está | M9.2 y M9.3 |
| `Orders.listForPanel`: lo que está en curso y lo que cambió hace poco | `modules/orders/orders.ts` | Ya está | M9.2 |
| `Kitchen.statesOf` y `Kitchen.markSeen`: qué comanda no ha visto nadie | `modules/kitchen/kitchen.ts` | Ya está | M9.2 |
| `Payments`, `Catalog`, `Escalation` y `Outbox` | Lotes 1 y 2 | Ya está | M9.2, M9.3 y M9.4 |

En la web, con rutas relativas a `apps/panel/src/`:

| Pieza | Archivo | La escribe | La usan |
| --- | --- | --- | --- |
| `usePanel` y `useLive`: quién entró, la API y las alertas | `panel-context.ts` | El contrato, ya; el proveedor, M9.1 | Las tres pantallas |
| Tipos de la API y `formatPesos` | `api.ts` | Ya está | Todas |
| Menú de pantallas | `screens.ts` | Ya está | M9.1 |
| Nombres de los estados y medios de pago | `labels.ts` | Ya está | Todas |
| Enlaces entre pantallas | `links.ts` | Ya está | M9.2 enlaza al chat; M9.3 y M9.4, al pedido |
| Componentes de shadcn/ui: botón, campos, tarjeta, aviso, diálogo | `components/ui/` | Ya está | Todas |
| `MarkPaid`: el botón de pagado | `screens/payments/MarkPaid.tsx` | M9.4 | M9.2, junto al comprobante |

## Quién edita qué

| Funcionalidad | En `apps/server/` | En `apps/panel/` | Decisiones |
| --- | --- | --- | --- |
| M9.1 | `src/panel/access/`, `src/panel/live/`, `src/platform/process/`, el script de accesos, `test/integration/panel/access/` y `live/` | `src/shell/`, `App.tsx`, `main.tsx`, `index.html`, `vite.config.ts` y la base de las pruebas en navegador | D-150 a D-154 |
| M9.2 | `src/panel/orders/`, `src/modules/orders/`, `src/modules/kitchen/`, `test/integration/panel/orders/` | `src/screens/orders/` | D-155 a D-159 |
| M9.3 | `src/panel/conversations/`, `src/modules/escalation/`, `src/modules/webhook/`, `test/integration/panel/conversations/`, `escalation/` y `webhook/` | `src/screens/conversations/` | D-160 a D-164 |
| M9.4 | `src/panel/payments/`, `src/modules/catalog/`, `test/integration/panel/payments/` | `src/screens/payments/`, `src/screens/menu/` | D-165 a D-169 |

M9.1 va sola, así que también toca lo de la raíz: `package.json`, `Dockerfile`, la CI y el README. Después de ella nadie más lo edita. Las pruebas en navegador van en un archivo por pantalla, y su base no se edita.

**Nadie edita** los contratos ni sus versiones falsas, `src/panel/api/`, `src/panel/http/`, `src/panel/order-views/`, `src/panel/staff-names/`, `panel.module.ts`, `api.module.ts`, `src/platform/` (salvo `process/`, de M9.1), `test/support/`, `test/integration/support/`, ni los archivos sueltos de `apps/panel/src/`. Los tipos de una ruta que solo usa una pantalla van en `api.ts`, en su carpeta del servidor, y la pantalla los trae con otro `api.ts` en la suya (D-140).

- **Ninguna agrega una variable de entorno:** `SESSION_SECRET` ya existe. `pg` pasa a ser dependencia de producción en M9.1, para escuchar las alertas (D-29).
- **Ninguna necesita una migración.** `closy_app` lee `staff_users`, pero no escribe en ella: el script de accesos usa `DATABASE_MIGRATION_URL`.
- **Los documentos son la excepción:** cada una toca sus casillas del plan y sus secciones. Si dos agregan filas en el mismo sitio, al traer `main` se conservan las dos. La línea «Estado del repositorio» de `AGENTS.md` la actualiza la última en fusionarse.

## Los componentes

Cambio del 28 de diciembre de 2026, con M9.2 y M9.3 ya fusionadas: la web usa shadcn/ui, con Radix y Tailwind (D-170). M9.4 lo sigue así:

- **Los botones, campos, tarjetas, avisos y diálogos salen de `components/ui/`.** Lo demás se escribe con clases de Tailwind. Una pantalla nueva no trae su propio archivo de estilos. La de pedidos sirve de ejemplo.
- **Los colores son los de `shell/styles.css`,** por su uso: `primary` es lo que se puede tocar; `call`, lo que espera a alguien; `destructive`, lo que falló o no se puede deshacer. Ninguna pantalla escribe un color.
- **Un componente que falta** se agrega con `pnpm dlx shadcn@latest add <nombre>`, desde `apps/panel/`, y se ajusta a 48 px. Es un archivo nuevo: los que ya están no se editan. Todos usan `radix-ui`, que ya es dependencia.
- **Un diálogo se dibuja fuera de su pantalla,** así que queda encima si alguien cambia de pantalla. Ciérralo cuando la tuya deje de verse: los de pedidos lo hacen porque su detalle se desmonta.
- **Lo que ya se escribió con el CSS anterior sigue funcionando** por `shell/legacy.css`: colores, botones, campos, títulos, enlaces y listas. Los márgenes de títulos y listas no. Es el caso de la pantalla de conversaciones: pasarla a los componentes y borrar ese archivo va en un cambio aparte, que no es de M9.4.

## Las rutas

Todas empiezan por `/api/panel/`.

| Ruta | De quién |
| --- | --- |
| `session`: entrar, saber quién soy y salir | M9.1 |
| `live`: SSE, con un `LiveEvent` en JSON por evento | M9.1 |
| `orders`: pedidos, estados, comandas y comprobantes | M9.2 |
| `conversations`: lista, hilo, tomar, escribir, devolver y archivos | M9.3 |
| `payments`: por cobrar y marcar pagado | M9.4 |
| `menu`: platos, adiciones y agotados | M9.4 |

- **El restaurante sale siempre de `CurrentStaff`,** y va a `Database.withRestaurant`. Ninguna ruta lo acepta como dato (regla 10).
- **Cada identificador pasa por `ValidPipe`,** también los de la dirección. Uno mal formado es un 400; sin él, un error de Postgres.
- **Lo que otro ya hizo es un 409,** no un error: trae un `OrderConflict` con el pedido como está y quién lo cambió (T-20, T-39). Lo que no existe en ese restaurante es un 404.
- **Dentro de la transacción no se llama a nada externo** (regla 7). Firmar un enlace del bucket no usa la red.

## Las alertas en vivo

Una alerta es solo prisa por leer. `useLive` entrega `resync` al empezar y cada vez que se pudo perder algo: ahí la pantalla lee todo. Si una pantalla solo se corrige al llegar una alerta, está mal.

| Alerta | Quién la atiende | Suena |
| --- | --- | --- |
| `kitchen_ticket_published`, `kitchen_ticket_updated` | M9.2 | Sí, hasta que alguien la vea |
| `kitchen_ticket_seen` | M9.2 | No: calla a las demás |
| `order_awaits_approval`, `order_cancelled_by_customer` | M9.2 | Sí |
| `payment_receipt_received`, `order_changed` | M9.2 y M9.4 | No |
| `conversation_escalated`, `outbox_message_failed` | M9.3 | Sí |
| `customer_message_received`, `conversation_changed` | M9.3 | No |

El sonido de la comanda sale de `isPending` en `Kitchen.statesOf`, no de la alerta: así también suena si la alerta se perdió. Solo cuentan los pedidos que no han terminado: la comanda de uno cancelado puede quedar sin ver para siempre.

**Ninguna alerta avisa que un mensaje nuestro salió, se entregó o lo escribió otra tableta.** El hilo abierto debe leerse de nuevo cada pocos segundos.

## Cómo se demuestra

`PanelAccess`, `LiveAlerts` y `Conversations` tienen su serie en `test/support/contracts/`: `describePanelAccessContract`, `describeLiveAlertsContract` y `describeConversationsContract`. La versión falsa ya la pasa; la real la corre contra Postgres. Las de `LiveAlerts` y `Conversations` se comprobaron además contra Postgres antes de congelarlas.

Las rutas se prueban con `startPanelApp`, en `test/support/panel/`: HTTP real, encargados de `FakePanelAccess` y los servicios que le des, falsos o con un `database` de verdad. Para la ruta SSE, que no termina, da `url` y `cookieOf`.

## Para cada una

- **M9.1.**
  - *Sesión.* La cookie es `SESSION_COOKIE`, con `HttpOnly`, `SameSite=Strict` y, en producción, `Secure`. El guard no la decodifica: el texto va en base64url y puntos. La sesión puede ser un texto firmado con `SESSION_SECRET`, sin tabla: debe llevar algo que cambie con la clave. Salir solo borra la cookie.
  - *Claves.* `scrypt`, de `node:crypto`. Un usuario que no existe debe tardar lo mismo que una clave equivocada. El script genera la clave y la muestra una sola vez.
  - *Origen.* Detrás de Railway la IP llega en una cabecera, y quien llama puede inventar otra: hay que leer la que pone el proxy.
  - *Accesos.* `AccessModule` es global porque el guard pide `PanelAccess` desde el módulo de cada pantalla. Una prueba debe recorrer las rutas de `/api/panel/` y comprobar que todas, menos entrar, dan 401 sin sesión.
  - *Alertas.* Una conexión SSE abierta no deja cerrar el proceso: hay que cortarlas al apagar, o cada despliegue termina en error a los 30 s. También cuando la sesión termina. Un proxy corta una conexión callada: manda un comentario cada tanto.
  - *Web.* El armazón entrega `PanelContext`, y su `live` le da un `resync` a cada pantalla que se suscribe. La API sirve la web compilada; la imagen todavía no la incluye, y para compilarla necesita los archivos del servidor que nombra `api.ts`.
- **M9.2.** Los botones salen de `staffMoves`. Cancelar y rechazar exigen un motivo (`transitionReasonSchema`), y el campo dice que el cliente lo lee (D-77). Un pedido cancelado conserva su comanda: la cocina la retira por el estado del pedido. `markSeen` recibe el `updatedAt` que se mostró. Pasar un comprobante a otro pedido es `Payments.assignReceipt`, y el enlace a la imagen se pide cada vez que se muestra, porque vence en 5 minutos (D-97). `MarkPaid` no muestra nada hasta que M9.4 se fusione: la prueba de ese botón es de M9.4.
- **M9.3.** Escribir es, en una transacción, `Escalation.take` y `Outbox.enqueue`: si `take` no devuelve `taken`, no se envía. Repetirlo no hace daño, y así nadie escribe con el bot al mando. El `clickId` lo crea la web una vez por clic y lo repite al reintentar (T-38). El texto se valida con `messageTextSchema`. Publica `customer_message_received` desde `webhook`, en la transacción que guarda el mensaje. Pasadas 24 h de `lastCustomerMessageAt`, Meta rechaza el texto: conviene avisarlo antes de escribir (P-12). Una imagen que llega con una persona al mando no se descarga, así que no tiene archivo.
- **M9.4.** Los dos servicios existen: faltan las rutas y las pantallas. `MarkPaid` pide el medio con que se pagó y, si ya estaba pagado, dice quién, cuándo y con qué. Marcar agotado lleva el valor que queda, no «cambiar»: dos tabletas a la vez no se deshacen.
