# Decisiones

Registro corto de lo decidido, lo propuesto y lo que falta. Una decisión se cambia agregando una fila nueva que reemplaza a la anterior, no borrándola.

## Aceptadas

Vienen de la especificación y del lienzo de arquitectura.

| ID | Decisión | Motivo |
| --- | --- | --- |
| D-01 | Repositorio nuevo, solo para domicilios de restaurantes | La arquitectura se lee sin código legacy alrededor |
| D-02 | Monolito modular en NestJS y TypeScript, un módulo por caja del diagrama | Un despliegue y una transacción por pedido; lo que se porta ya está en NestJS |
| D-03 | Postgres es la fuente de verdad y también las dos colas; Redis, en la fase 4 | Menos piezas que entender y operar |
| D-04 | Un agente con herramientas tipadas, sin recuperación semántica ni router de intenciones | El catálogo es pequeño y estructurado |
| D-05 | El encargado opera en el panel web, sin comandos de WhatsApp | Varios comparten los pedidos y no se gastan mensajes |
| D-06 | Destino de comanda intercambiable: el panel hoy, POS después | El POS no cambia el ciclo de vida |
| D-07 | Railway, con `api` y `worker` separados, límite de gasto y DigitalOcean como plan B | Cumple los requisitos al menor costo |
| D-08 | Ningún modelo propio: Groq y OpenRouter, detrás de interfaces | Cambiar de proveedor no toca el código |

## Propuestas

No están en los documentos de origen. Son la recomendación para poder arrancar y **se confirman antes de M0**. Al aceptarlas, pásalas a la tabla de arriba.

| ID | Propuesta | Motivo | Alternativa |
| --- | --- | --- | --- |
| D-09 | Prisma para esquema y migraciones, con SQL directo para reservar conversaciones y tomar el outbox | Closy ya lo usa y portar cuesta menos. `SKIP LOCKED` y los índices parciales piden SQL | Drizzle o Kysely |
| D-10 | pnpm con espacio de trabajo, Node LTS y Jest | Igual que Closy, así que sus pruebas se portan casi intactas | Vitest |
| D-11 | Panel en React con Vite, sin renderizado en servidor | El lienzo pide una aplicación estática servida por la API; Next.js sobra | Exportación estática de Next.js |
| D-12 | La tabla de transiciones de [modelo-de-datos.md](modelo-de-datos.md) | La especificación fija los estados, no todas las transiciones. Permite cancelar en preparación solo al encargado | — |
| D-13 | Límite de 45 s por turno e identificador de reserva verificado al cerrar | Los límites por llamada suman más que los 60 s de la reserva: sin esto puede haber dos turnos vivos | Renovar la reserva mientras corre |
| D-14 | Las herramientas preparan los cambios y se aplican al cerrar el turno | Repetir un turno fallido no duplica platos en el carrito | Clave de idempotencia por llamada |
| D-15 | `LISTEN/NOTIFY` de Postgres para llevar eventos del worker a la API | Son procesos distintos y no hay Redis | Que la API sondee la base |
| D-16 | La confirmación del ciclo de vida es la respuesta del turno que confirma | Cumple «un mensaje por turno» | Dos mensajes, con su costo |

**Versiones.** Se fijan en M0 con la versión estable del momento, después de leer su guía. Consultado en npm el 26 de diciembre de 2026: NestJS va en la 12 y Prisma en la 8, mientras Closy usa la 10 y la 5. Prisma 8 es muy reciente: confirma en su documentación que sirve para producción o usa la última de la serie 7.

## Preguntas abiertas

| ID | Pregunta | Bloquea | Mientras tanto |
| --- | --- | --- | --- |
| P-01 | ¿Qué modelos se usan en producción? | M10 | Los recomendados, detrás de interfaces |
| P-02 | ¿Qué restaurante hace el piloto, y con número nuevo o coexistencia? | M10 | Semilla ficticia; el diseño sirve para ambos casos |
| P-03 | ¿Los ítems del carrito van como JSON o en tabla propia? | M0 | JSON: el carrito es transitorio |
| P-04 | ¿Políticas y respuestas frecuentes en `restaurants` o en tabla propia? | M0 | En `restaurants` hasta la fase 2 |
| P-05 | ¿Los productos llevan imagen en la fase 1? | M0 | No |
| P-06 | ¿Qué valores tienen los topes de longitud, frecuencia, cantidad, turnos y tokens? | Nada | Configurables, con valores iniciales prudentes |
| P-07 | ¿Cuándo se cierra una conversación? Los topes se cuentan por conversación y el modelo admite una abierta por cliente, pero nada dice cuándo termina | M2 | Cerrarla tras 24 h sin mensajes y sin pedido en curso |
| P-08 | Los topes de paralelismo deben cambiarse sin desplegar. ¿Dónde viven? | M2 | En la base, leídos por el worker cada cierto tiempo |
| P-09 | ¿Qué pasa fuera de horario: solo informar, o también armar el carrito? | M2 | Informar el horario y no tomar pedidos |
| P-10 | Un cambio con comprobante enviado pero pago sin confirmar, ¿lo hace el bot o el encargado? | M6 | El encargado, porque ya hay dinero en juego |
| P-11 | F-10 no incluye «cancelar» entre las acciones del panel, pero F-06 avisa si el local cancela. ¿Hay botón? | M9 | Sí, con motivo obligatorio |
| P-12 | Si el encargado confirma un pago pasadas 24 h, la confirmación no sale como texto libre. ¿Se usa plantilla? | M8 | Error definitivo y alerta en el panel, como dice F-19 |
| P-13 | ¿Cuánto se conservan mensajes y datos de clientes en la base? El bucket ya tiene 30 días | M10 | No borrar nada hasta decidirlo |
