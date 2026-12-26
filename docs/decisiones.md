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
| D-14 | Las herramientas preparan los cambios y se aplican al cerrar el turno | Repetir un turno fallido no duplica nada |
| D-17 | El pago es un estado aparte del pedido y no frena la cocina. Reemplaza el estado «pendiente de pago» por «por aprobar» | El cliente puede pagar antes o después de recibir |
| D-18 | El cierre del turno exige su propia reserva vigente | Un worker lento no escribe sobre el turno de otro |

## Propuestas

D-19 viene de la especificación, que la deja por confirmar. Las demás no están en los documentos de origen: son la recomendación para poder arrancar. Todas **se confirman antes de M0**. Al aceptarlas, pásalas a la tabla de arriba.

| ID | Propuesta | Motivo | Alternativa |
| --- | --- | --- | --- |
| D-09 | Prisma para esquema y migraciones, con SQL directo para reservas, outbox y políticas de fila | Closy ya lo usa y portar cuesta menos. `SKIP LOCKED`, los índices parciales y las políticas piden SQL. Cada acceso va en una transacción corta que declara el restaurante | Drizzle o Kysely |
| D-10 | pnpm con espacio de trabajo, Node LTS y Jest | Igual que Closy, así que sus pruebas se portan casi intactas | Vitest |
| D-11 | Panel en React con Vite, sin renderizado en servidor | El lienzo pide una aplicación estática servida por la API; Next.js sobra | Exportación estática de Next.js |
| D-12 | La tabla de transiciones de [modelo-de-datos.md](modelo-de-datos.md) | La especificación fija los estados, no todas las transiciones. Permite cancelar en preparación solo al encargado | — |
| D-13 | Límite de 45 s por turno completo | Los límites por llamada suman más que los 60 s de la reserva: D-18 evita el daño, pero el turno se perdería y se repetiría | Renovar la reserva mientras corre |
| D-15 | `LISTEN/NOTIFY` de Postgres para llevar eventos del worker a la API | Son procesos distintos y no hay Redis | Que la API sondee la base |
| D-16 | La confirmación del ciclo de vida es la respuesta del turno que confirma | Cumple «un mensaje por turno» | Dos mensajes, con su costo |
| D-19 | Las tres capas de separación entre restaurantes desde la fase 1, con seguridad a nivel de fila | Cuesta cerca de un día ahora; después obliga a revisar cada consulta | Solo código y claves compuestas, y las políticas de fila al llegar el segundo restaurante |
| D-20 | Lo que ocurre antes de conocer el restaurante (ubicar el número, iniciar sesión, tomar trabajo de las colas, vigilar) pasa por unas pocas funciones de Postgres que devuelven solo identificadores | Con políticas de fila, esas consultas no verían ninguna fila. Así la excepción es pequeña y se puede revisar | Un segundo usuario de base de datos que se salta las políticas |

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
| P-10 | Un cambio con comprobante recibido pero sin marcar pagado, ¿lo hace el bot o el encargado? La especificación solo aparta los pagados | M6 | El encargado, porque ya hay dinero en juego |
| P-11 | F-10 no incluye «cancelar» entre las acciones del panel, pero F-06 avisa si el local cancela. ¿Hay botón? | M9 | Sí, con motivo obligatorio |
| P-12 | Si el encargado aprueba un pedido pasadas 24 h del último mensaje, la confirmación no sale como texto libre. ¿Se usa plantilla? | M8 | Error definitivo y alerta en el panel, como dice F-19 |
| P-13 | ¿Cuánto se conservan mensajes y datos de clientes en la base? El bucket ya tiene 30 días | M10 | No borrar nada hasta decidirlo |
| P-14 | La especificación habla de mensajes leídos, pero `outbox_messages` solo tiene pendiente, enviado, entregado y fallido. ¿Se guarda «leído»? | M0 | Sí, como un estado más después de entregado |
| P-15 | Con un solo restaurante, el tope de 5 por restaurante anula el de 8 en total. La carga estimada es de 2 a 5 turnos a la vez, así que el pico queda sin margen. ¿Qué valor va en el piloto? | M2 | 8 para el piloto y 5 cuando haya un segundo restaurante |
| P-16 | Con pago anticipado, ¿marcar pagado aprueba el pedido, o el encargado hace las dos acciones? | M6 | Lo aprueba solo, salvo que también supere $300.000 |
| P-17 | No hay estado para un pago devuelto. ¿Cómo se registra la devolución de un pedido pagado que se cancela? | M9 | Queda pagado y cancelado, con el motivo en el historial |
