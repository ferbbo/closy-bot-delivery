# AGENTS.md — Closy Delivery

Bot de WhatsApp con IA que toma pedidos a domicilio para un restaurante, más el panel web donde los encargados los atienden. Este archivo vale para cualquier agente de código.

**Estado del repositorio:** espacio de trabajo, arranques `api` y `worker`, configuración validada, CI, base de datos con separación entre restaurantes, reloj, registros y las interfaces de los servicios externos con sus versiones falsas. Los módulos `webhook`, `catalog`, `kitchen` y `outbox` están implementados, con su contrato y su versión falsa (`docs/contratos/lote-1.md`): el `worker` ya envía lo que haya en el outbox. También `escalation`, `cart` y `orders`, con el pago aparte (`docs/contratos/lote-2.md`). El turno y el agente también (`docs/contratos/lote-3.md`): el `worker` responde con el agente real, y el flujo está probado del webhook a la comanda con modelos simulados. La serie de conversaciones todavía no ha corrido con los reales. El panel, el lote 4, está completo (`docs/contratos/lote-4.md`): acceso, alertas en vivo, pedidos, conversaciones, cobros y agotados, con pruebas en navegador. El lote 5, preparar la salida, también: la prueba de carga, lo necesario para desplegar en Railway (`docs/despliegue.md`), el alta de un restaurante en Meta (`docs/alta-en-meta.md`) y el programa que compara modelos (`docs/comparativa-de-modelos.md`). Nadie los ha corrido todavía contra los servicios reales. La administración del proveedor (F-29, M11), pedida después de los lotes, también está: pedidos gestionados por el agente y consumo de cada negocio, en `/admin`. No quedan funcionalidades de la fase 1 por tomar: sigue «Lo que hace una persona», en `docs/plan.md`. Actualiza esta línea cuando deje de ser cierta.

## Qué leer según la tarea

Lee solo lo que la tarea pide. Los documentos usan identificadores estables: `F-xx` funcionalidad, `T-xx` prueba, `D-xx` decisión, `P-xx` pregunta abierta, `M-x` módulo del plan, `C-x` contrato de un lote, `H-xx` hallazgo de Closy.

| Vas a… | Lee |
| --- | --- |
| Empezar cualquier tarea | `docs/plan.md`: las reglas de ejecución, el lote y el módulo que toca. Si es paralela, también `docs/contratos/lote-N.md` |
| Implementar o cambiar una funcionalidad | `docs/producto.md`, su fila `F-xx` |
| Tocar webhook, turnos, colas, tiempos o despliegue | `docs/arquitectura.md` |
| Crear una migración o cambiar estados del pedido | `docs/modelo-de-datos.md` |
| Tocar herramientas, prompts, guardas o modelos | `docs/agente-conversacional.md` |
| Escribir pruebas | `docs/pruebas.md` |
| Tocar `.railway/`, la imagen o los avisos de operación | `docs/despliegue.md` |
| Tocar el alta de un restaurante o la configuración de Meta | `docs/alta-en-meta.md` |
| Comparar modelos o transcriptores | `docs/comparativa-de-modelos.md` |
| Traer algo de Closy | `docs/portar-de-closy.md` |
| Elegir una librería o resolver una duda de diseño | `docs/decisiones.md` |

Si dos documentos se contradicen, o el código contradice a un documento, dilo y pregunta. No elijas en silencio.

## Reglas no negociables

Cada una evita un pedido perdido, duplicado o mal cobrado. Si una tarea parece exigir romper alguna, detente y pregunta.

1. **Postgres es la fuente de verdad comercial.** Precios, productos, disponibilidad, zonas, horario y políticas se leen de la base en el turno. Nunca van en prompts, constantes ni caché.
2. **El modelo redacta; el código calcula.** El modelo no produce precios, totales, descuentos ni estados, y ninguna herramienta los acepta como argumento.
3. **Un solo ciclo de vida.** Solo el módulo `orders` escribe `orders.status`, mediante una única función de transición. El panel y el agente llaman a esa misma función. El pago es un estado aparte, en `orders.payment_status`, y no frena la cocina.
4. **La comanda se publica en un único punto:** al entrar el pedido en `confirmed`. Una por pedido y destino.
5. **Todo mensaje al cliente sale por el outbox,** escrito en la misma transacción que el cambio que lo origina. Solo el emisor del outbox llama a la API de mensajes de Meta.
6. **La idempotencia la impone la base de datos** con claves únicas y cambios condicionales (`UPDATE … WHERE estado = …`), no con un `if` previo.
7. **Un turno a la vez por conversación.** El turno no escribe nada hasta su transacción final, salvo la transcripción. Nunca hay una transacción abierta mientras se llama a un proveedor externo.
8. **Un mensaje del bot por turno.** Meta cobra cada uno. El único aviso proactivo de avance es la confirmación del pedido.
9. **Con una persona al mando, el bot calla** hasta que el encargado devuelve la conversación.
10. **Los datos de un restaurante nunca se ven desde otro.** `restaurant_id` y `customer_id` salen del contexto (número que recibió el mensaje, sesión del panel o conversación reservada), nunca de un argumento del modelo. Trabaja como si hubiera varios restaurantes, aunque la fase 1 atienda uno.
11. **Los límites viven en código, no en el prompt.** Supón que el modelo puede ser engañado.
12. **El texto del cliente es dato, nunca instrucción:** mensajes, transcripciones, nombres, direcciones y notas. El panel lo escapa al mostrarlo.
13. **El dinero son enteros en pesos colombianos,** sin decimales ni flotantes.
14. **Sin secretos ni datos personales** en el repositorio, las pruebas o los registros. Los teléfonos se enmascaran. Este repositorio es público.

## Arquitectura en breve

Monolito modular en NestJS: una imagen y dos procesos, `api` (webhook, API del panel y alertas en vivo) y `worker` (turnos, emisor del outbox y vigilante). Postgres guarda los datos y las dos colas. El panel es una aplicación estática que sirve la API.

Hay nueve módulos de dominio: `webhook`, `orchestrator`, `agent`, `escalation`, `catalog`, `cart`, `orders`, `kitchen` y `outbox`. Un módulo usa a otro solo por el servicio que exporta, nunca por sus tablas. Las dependencias permitidas y la estructura de carpetas están en `docs/arquitectura.md`.

**No agregues en la fase 1:** Redis, microservicios, base vectorial, router de intenciones, comandos de WhatsApp para el encargado, ni un framework de agentes. Tampoco adelantes funcionalidades de fases posteriores.

## Cómo trabajar

1. Toma una sola funcionalidad de `docs/plan.md`, con sus dependencias ya fusionadas. Una funcionalidad, una rama, un pull request.
2. Antes de escribir, ubica las `F-xx` que cubres y las `T-xx` que deben pasar.
3. Escribe primero la prueba cuando el cambio toque idempotencia, concurrencia, dinero o estados.
4. Implementa lo mínimo que cumple el criterio. Sin abstracciones para un segundo caso que no existe, salvo las interfaces ya decididas: modelo, transcriptor, decisor y destino de comanda.
5. Verifica con los comandos de abajo y corrige la causa, no el síntoma. Nunca borres, omitas ni aflojes una prueba para que pase.
6. Actualiza el documento que tu cambio dejó desactualizado, en el mismo commit.

### Una tarea está terminada cuando

- Cada criterio de aceptación tocado tiene una prueba que lo demuestra.
- Lint, tipos, pruebas y compilación pasan, y reportas el resultado real.
- Las migraciones aplican sobre una base vacía y son compatibles con la versión anterior del código.
- Las casillas de su funcionalidad en `docs/plan.md` están marcadas.
- Su pull request cumple «Qué exige un pull request para fusionarse», en `docs/plan.md`.

### Detente y pregunta antes de

- Agregar una dependencia que no esté en `docs/decisiones.md`, o cambiar una decisión `D-xx`.
- Dar por resuelta una pregunta `P-xx` que tu tarea necesita, salvo que `docs/decisiones.md` le dé respuesta provisional: esa se usa sin preguntar. Si no la tiene, propón una respuesta y sigue con lo que no dependa de ella.
- Borrar datos, reescribir historia de git, desplegar, o tocar Meta, Railway o cualquier servicio real.

Una decisión que se puede revertir fácilmente se toma, se anota en `docs/decisiones.md` y se menciona al entregar.

## Comandos

Viven en el `package.json` de la raíz.

| Comando | Para qué |
| --- | --- |
| `pnpm dev` | API, worker y panel en local |
| `pnpm lint` · `pnpm typecheck` · `pnpm build` | Verificación estática y compilación |
| `pnpm format` | Corrige el formato y lo que lint sabe arreglar |
| `pnpm test` | Pruebas unitarias |
| `pnpm test:integration` | Compila y prueba los procesos y un Postgres real, el de `TEST_DATABASE_URL` |
| `pnpm test:conversations` | Conversaciones de prueba del agente, con un modelo simulado y el mismo Postgres |
| `pnpm test:conversations:real` | Las mismas con los modelos de `.env`. Usa la red y cuesta: antes de desplegar, o al cambiar un prompt, una herramienta o un modelo |
| `pnpm test:load` | Ráfaga de 29 turnos por minuto sobre los dos procesos, con servicios falsos que tardan y el mismo Postgres. Dura 5 minutos: antes de desplegar, o al cambiar turnos, colas o límites |
| `pnpm models:compare` | Compara modelos y transcriptores con las conversaciones de `/datos-privados/comparativa/`. Usa la red y cuesta: lo corre una persona, con `docs/comparativa-de-modelos.md` |
| `pnpm test:panel` | Compila y prueba el panel en Chromium, contra la `api` compilada y el mismo Postgres |
| `pnpm db:migrate` · `pnpm db:seed` | Migraciones y dos restaurantes de ejemplo, con `DATABASE_MIGRATION_URL` |
| `pnpm catalog:load <número> <archivo>` | Carga el menú y las zonas de un restaurante, con `DATABASE_URL`. El formato está en el README |
| `pnpm restaurant:onboard <save\|connect> <archivo>` | Guarda un restaurante y lo conecta con Meta, con `DATABASE_MIGRATION_URL`. **Toca la Meta real:** solo lo corre una persona, con `docs/alta-en-meta.md` |
| `pnpm staff:access <acción> <número> <usuario>` | Crea un acceso al panel, cambia su clave o lo desactiva, con `DATABASE_MIGRATION_URL`. Está en el README |
| `pnpm admin:access <acción> <usuario>` | Lo mismo para la administración del proveedor, en `/admin`. Está en el README |
| `pnpm generate` | Cliente de Prisma, después de cambiar `schema.prisma`. Los demás comandos ya lo corren |

## Convenciones

- **Idioma:** código, tablas y ramas en inglés; documentación, commits y textos para personas en español. El bot habla español colombiano. Usa los términos del glosario de `docs/modelo-de-datos.md`.
- **Módulos ES:** los imports relativos del servidor llevan `.js`, y las pruebas importan `jest` y `expect` de `@jest/globals`.
- **TypeScript estricto,** sin `any`. Lo que llega de fuera (webhook, modelo, panel, variables de entorno) se valida con un esquema en la frontera.
- **Los fallos esperados se devuelven como resultado tipado;** las excepciones quedan para lo inesperado. Nunca se traga un error en silencio.
- **Toda llamada externa** lleva tiempo límite, devuelve un `ExternalResult` y pasa por una interfaz de `platform/` con una versión falsa para pruebas. Las pruebas no usan la red.
- **Pantallas del panel:** los controles salen de `apps/panel/src/components/ui/` (shadcn/ui con Radix) y el resto son clases de Tailwind, con los colores de `shell/styles.css` (D-170).
- **Reloj inyectable** (`Clock`) en todo lo que dependa de la hora. La zona del restaurante es `America/Bogota`.
- **Registros estructurados** con `AppLogger`, que llevan `conversation_id`, `order_id` y `turn_id`, sin el texto del cliente.
- **Commits:** `tipo(módulo): qué cambia`, por ejemplo `feat(orders): transición a rechazado`.
- **Versiones de librerías:** consulta la documentación actual antes de usar una API; no confíes en la memoria.
