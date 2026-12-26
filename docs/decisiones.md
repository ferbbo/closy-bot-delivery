# Decisiones

Registro corto de lo decidido, lo propuesto y lo que falta. Una decisión se cambia agregando una fila nueva que reemplaza a la anterior, no borrándola.

## Aceptadas

D-01 a D-08, D-14, D-17 y D-18 vienen de la especificación y del lienzo de arquitectura. Las demás se aprobaron el 26 de diciembre de 2026.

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
| D-09 | Prisma para esquema y migraciones, con SQL directo para reservas, outbox y políticas de fila | Closy ya lo usa y portar cuesta menos. `SKIP LOCKED`, los índices parciales y las políticas piden SQL. Cada acceso va en una transacción corta que declara el restaurante |
| D-10 | pnpm con espacio de trabajo, Node LTS y Jest | Igual que Closy, así que sus pruebas se portan casi intactas |
| D-11 | Panel en React con Vite, sin renderizado en servidor | El lienzo pide una aplicación estática servida por la API; Next.js sobra |
| D-12 | La tabla de transiciones de [modelo-de-datos.md](modelo-de-datos.md) | La especificación fija los estados, no todas las transiciones. Permite cancelar en preparación solo al encargado |
| D-13 | Límite de 45 s por turno completo | Los límites por llamada suman más que los 60 s de la reserva: D-18 evita el daño, pero el turno se perdería y se repetiría |
| D-14 | Las herramientas preparan los cambios y se aplican al cerrar el turno | Repetir un turno fallido no duplica nada |
| D-15 | `LISTEN/NOTIFY` de Postgres para llevar eventos del worker a la API | Son procesos distintos y no hay Redis |
| D-16 | La confirmación del ciclo de vida es la respuesta del turno que confirma | Cumple «un mensaje por turno» |
| D-17 | El pago es un estado aparte del pedido y no frena la cocina. Reemplaza el estado «pendiente de pago» por «por aprobar» | El cliente puede pagar antes o después de recibir |
| D-18 | El cierre del turno exige su propia reserva vigente | Un worker lento no escribe sobre el turno de otro |
| D-19 | Tres capas de separación entre restaurantes desde la fase 1, con seguridad a nivel de fila | Cuesta cerca de un día ahora; después obliga a revisar cada consulta |
| D-20 | Lo que ocurre antes de conocer el restaurante (ubicar el número, iniciar sesión, tomar trabajo de las colas, vigilar) pasa por unas pocas funciones de Postgres que devuelven solo identificadores | Con políticas de fila, esas consultas no verían ninguna fila. Así la excepción es pequeña y se puede revisar |
| D-21 | El tope de turnos por restaurante es 8 en el piloto y baja a 5 al llegar el segundo restaurante | Con un solo restaurante, 5 anularía el tope total de 8 y dejaría el pico sin margen |
| D-22 | Con pago anticipado, marcar pagado aprueba el pedido, salvo que supere $300.000 | Evita una segunda acción; los pedidos grandes conservan su revisión |
| D-23 | Un pedido pagado que se cancela queda pagado y cancelado, y la devolución se anota en el historial | No hace falta otro estado del pago en la fase 1 |
| D-24 | Se construye por lotes, en paralelo solo a partir de un contrato común. Cada funcionalidad es un pull request que se fusiona al pasar los controles de [plan.md](plan.md) | Varias tareas avanzan a la vez sin pisarse |
| D-25 | El modelo de quince tablas de [modelo-de-datos.md](modelo-de-datos.md) es la base de la primera migración | La especificación lo dejaba pendiente de revisión. Sin datos reales, un cambio es otra migración |

## Propuestas

No hay ninguna sin confirmar. Una nueva se anota aquí con ID, propuesta, motivo y alternativa, y pasa a la tabla de arriba al aceptarse.

**Versiones.** Se fijan en M0 con la versión estable del momento, después de leer su guía. Consultado en npm el 26 de diciembre de 2026: NestJS va en la 12 y Prisma en la 8, mientras Closy usa la 10 y la 5. Prisma 8 es muy reciente: confirma en su documentación que sirve para producción o usa la última de la serie 7.

## Preguntas abiertas

P-03, P-04, P-05 y P-14 tienen **respuesta provisional**: M0 se construye con su columna «Mientras tanto», sin esperar. ferbbo no las ha confirmado y puede cambiarlas; ajustarlas después es otra migración.

| ID | Pregunta | Bloquea | Mientras tanto |
| --- | --- | --- | --- |
| P-01 | ¿Qué modelos se usan en producción? | M10 | Los recomendados, detrás de interfaces |
| P-02 | ¿Qué restaurante hace el piloto, y con número nuevo o coexistencia? | M10 | Semilla ficticia; el diseño sirve para ambos casos |
| P-03 | ¿Los ítems del carrito van como JSON o en tabla propia? | Nada (provisional) | JSON: el carrito es transitorio |
| P-04 | ¿Políticas y respuestas frecuentes en `restaurants` o en tabla propia? | Nada (provisional) | En `restaurants` hasta la fase 2 |
| P-05 | ¿Los productos llevan imagen en la fase 1? | Nada (provisional) | No |
| P-06 | ¿Qué valores tienen los topes de longitud, frecuencia, cantidad, turnos y tokens? | Nada | Configurables, con valores iniciales prudentes |
| P-07 | ¿Cuándo se cierra una conversación? Los topes se cuentan por conversación y el modelo admite una abierta por cliente, pero nada dice cuándo termina | M2 | Cerrarla tras 24 h sin mensajes y sin pedido en curso |
| P-08 | Los topes de paralelismo deben cambiarse sin desplegar. ¿Dónde viven? | M2 | En la base, leídos por el worker cada cierto tiempo |
| P-09 | ¿Qué pasa fuera de horario: solo informar, o también armar el carrito? | M2 | Informar el horario y no tomar pedidos |
| P-10 | Un cambio con comprobante recibido pero sin marcar pagado, ¿lo hace el bot o el encargado? La especificación solo aparta los pagados | M6 | El encargado, porque ya hay dinero en juego |
| P-11 | F-10 no incluye «cancelar» entre las acciones del panel, pero F-06 avisa si el local cancela. ¿Hay botón? | M9 | Sí, con motivo obligatorio |
| P-12 | Si el encargado aprueba un pedido pasadas 24 h del último mensaje, la confirmación no sale como texto libre. ¿Se usa plantilla? | M8 | Error definitivo y alerta en el panel, como dice F-19 |
| P-13 | ¿Cuánto se conservan mensajes y datos de clientes en la base? El bucket ya tiene 30 días | M10 | No borrar nada hasta decidirlo |
| P-14 | La especificación habla de mensajes leídos, pero `outbox_messages` solo tiene pendiente, enviado, entregado y fallido. ¿Se guarda «leído»? | Nada (provisional) | Sí, como un estado más después de entregado |
