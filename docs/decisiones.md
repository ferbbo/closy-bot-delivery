# Decisiones

Registro corto de lo decidido, lo propuesto y lo que falta. Una decisión se cambia agregando una fila nueva que reemplaza a la anterior, no borrándola.

## Aceptadas

D-01 a D-08, D-14, D-17 y D-18 vienen de la especificación y del lienzo de arquitectura. D-09 a D-25 se aprobaron el 26 de diciembre de 2026. D-26 a D-31 las tomó M0.1; D-32 a D-37, M0.2; D-38 a D-41, M0.3; D-42 a D-45, C1; D-50 a D-52, M1; D-60 a D-62, M7; D-65 a D-69, M8; D-70 a D-79, C2; D-80 y D-81, M4.1; D-85 a D-87, M5;  a D-93, M6.1; y D-95 a D-97, M6.2: son fáciles de revertir y ferbbo no las ha revisado.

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
| D-26 | NestJS 12, Jest 30, ESLint 10, React 19 y Vite 8. TypeScript se queda en la 6 | Son las estables del 26 de diciembre de 2026. `ts-jest` y `typescript-eslint` todavía no admiten TypeScript 7 |
| D-27 | El servidor usa módulos ES, y Jest corre con `--experimental-vm-modules` | NestJS 12 solo publica módulos ES. Se probó con Jest en Node 22 y 24. La alternativa, NestJS 11, ya está en mantenimiento |
| D-28 | Node 24 en la imagen y la CI; se admite desde la 22.18 en local. pnpm 10.28 | Las dos son LTS. La 22 y ese pnpm son los del entorno donde corren las tareas programadas |
| D-29 | `zod` valida lo que llega de fuera, empezando por la configuración. `pg` es el cliente directo de Postgres | `AGENTS.md` pide esquemas en la frontera. `pg` lo usan las pruebas de integración y lo necesita `LISTEN/NOTIFY` (D-15) |
| D-30 | Con `NODE_ENV=production` toda la configuración es obligatoria; en local, solo `NODE_ENV` | En local las versiones falsas reemplazan los servicios. `NODE_ENV` no tiene valor por defecto: suponer «development» saltaría los controles de producción |
| D-31 | El `worker` también abre un puerto HTTP, solo para `/health` | El chequeo de salud es igual para los dos procesos. En local usa el 3001 |
| D-32 | Prisma 7.10, con el generador `prisma-client` y el adaptador de `pg` | La 8 es estable desde el 22 de diciembre de 2026 y cambia el modelo de cliente; `@prisma/client` sigue en la 7 |
| D-33 | El esquema y las migraciones viven en `apps/server/prisma`, no en la raíz | Solo los usa el servidor, y así la imagen compila copiando una carpeta |
| D-34 | El usuario del panel es único entre todos los restaurantes | Al iniciar sesión nada más dice de qué restaurante es. La alternativa, pedir también el restaurante, estorba al encargado |
| D-35 | El modelo aprobado gana estas columnas: usuario, barrios de la zona, orden y turno de los mensajes, id del archivo en Meta, mensaje del hilo en el outbox y huella del resumen. Y el tipo de mensaje «no admitido» | Las piden F-03, F-13, F-19, F-22, F-26, la confirmación ligada al resumen y la respuesta fija a ubicaciones, stickers y documentos |
| D-36 | Las funciones de D-20 que toman trabajo solo bloquean la fila y devuelven identificadores. La reserva la escribe el módulo dueño, en la misma transacción. Reciben la hora como argumento | La función con privilegios no escribe nada, y el reloj sigue siendo inyectable |
| D-37 | Tomar turnos va de a uno, con un candado de Postgres | Sin él, dos workers cuentan los mismos turnos y superan el tope. Dura lo que la reserva, no el turno |
| D-38 | Los registros los escribe un componente propio, sin librería. El mensaje es fijo, los campos salen de una lista cerrada y de un error no se guarda el mensaje | El registro de NestJS no enmascara, y ocultar campos por su nombre, como hacen las librerías, no ve el texto dentro de un mensaje o de un error. Se pierde detalle al depurar; el lugar y el código del error quedan |
| D-39 | Toda llamada externa devuelve un `ExternalResult` con cinco fallos posibles, y recibe cuánto puede tardar | El turno, el respaldo y el outbox deciden con el tipo de fallo, sin conocer al proveedor |
| D-40 | Las versiones falsas viven en `src/`, junto a su interfaz. La Meta falsa por HTTP, en `test/support/` | En local reemplazan a los servicios (D-30). El servidor solo sirve para probar el cliente real |
| D-41 | En producción, un secreto de menos de 8 caracteres no arranca | Uno más corto no se puede ocultar en los registros sin tapar palabras comunes |
| D-42 | `outbox` bloquea la fila de la conversación al encolar y lee el teléfono del cliente al enviar, sin pasar por otro módulo | La alternativa, copiar el teléfono en cada mensaje, pide otra columna y repite un dato personal |
| D-43 | Quien encola un mensaje dice su origen (turno, aviso de pedido o clic del encargado), y de ahí salen el autor y la clave de idempotencia | Así ningún módulo inventa una clave ni choca con la de otro |
| D-44 | `orders` entrega la comanda completa a `kitchen`, aunque el panel solo guarde el pedido | `kitchen` no lee las tablas de `orders`, y un POS necesitará el contenido sin tocar el ciclo de vida (D-06) |
| D-45 | Un módulo sin implementar falla al usarse; no se reemplaza por su versión falsa al arrancar | Un mensaje guardado en memoria se perdería sin que nadie lo supiera |
| D-50 | Con una persona al mando, el webhook guarda el mensaje pero no deja turno pendiente. Quien devuelve la conversación al bot decide si deja uno | El bot calla desde la entrada y no gasta el tope de turnos. La alternativa, marcarlo siempre, obliga al worker a tomar y descartar cada mensaje |
| D-51 | Las reacciones, los mensajes borrados y los avisos de WhatsApp no se guardan. Lo demás que el bot no entiende, también un mensaje editado, entra como «no admitido» | Contestar un 👍 cuesta un mensaje y molesta. Un texto editado sí puede cambiar el pedido: se le pide al cliente que lo escriba de nuevo |
| D-52 | El webhook solo devuelve error por un fallo nuestro que se puede repetir. Un número desconocido o un evento ilegible responde 200 y queda como error en los registros | Meta reenvía hasta por 7 días lo que no recibe un 200, y repetirlo no lo arregla |
| D-55 | La carga del menú deja la base como el archivo, sin tocar lo agotado. Un plato se reconoce por su categoría y su nombre, o solo por su nombre si cambió de categoría y no hay otro igual, y conserva su identificador; una adición, igual con su grupo. El que sale del archivo queda agotado, no se borra | Los pedidos pasados y los carritos apuntan a ese identificador, y lo agotado lo decide el encargado (F-12). Costo: un plato retirado se ve como agotado en el panel, y así lo dice el bot. Distinguirlos pide otra columna |
| D-56 | La carga usa `closy_app` y exige que el archivo nombre a su restaurante | Las políticas de fila impiden tocar otro local, y el nombre evita cargarle a uno el menú de otro. La alternativa, el dueño de la base, se salta las políticas |
| D-57 | En el archivo, un valor en pesos es 0 o va de 500 a 10.000.000, en múltiplos de 50, y se rechaza si está escrito con punto | JSON lee `22.000` como 22 y `500.000` como 500: el pedido se cobraría a ese precio. Una adición de menos de $500 no se puede cargar |
| D-58 | La búsqueda del menú trae, por cada palabra pedida, los platos que más se parecen a la consulta completa. Un agotado también compite | «Hamburguesa doble» no trae todas las hamburguesas, y «hamburguesa con papas» trae las dos cosas. Closy decidía entre uno, varios o ninguno; aquí elige el agente. No corrige errores de ortografía: el modelo ya entiende al cliente |
| D-60 | `kitchen` guarda la comanda y garantiza que sea una sola; el destino solo la entrega, dentro de la misma transacción. Hay un único destino conectado, el panel, que avisa con `PanelAlerts` | Cambiar de destino no repite la idempotencia. Si el destino falla se deshace todo: un pedido no queda confirmado sin su comanda. Un POS tendrá que dejar el envío escrito y hacerlo después, porque no se llama a un servicio externo con la transacción abierta |
| D-61 | Al modificar el pedido, la comanda conserva quién la vio y cuándo. El cambio está sin ver si «actualizada en» es posterior a «vista en» | No se pierde el dato y no hace falta otra columna. La alternativa, borrar la vista, haría pasar un cambio por una comanda nueva. Para C4: marcar como vista debe decir qué versión mostró el panel (su «actualizada en»), porque un cambio que se cruza con la marca puede quedar con una hora anterior |
| D-62 | Quien cambia un pedido escribe primero su fila y después llama a `kitchen` | Así publicar y modificar el mismo pedido van en fila. Sin ese orden, una modificación que se cruza con la publicación no encuentra la comanda y no avisa |
| D-65 | El código de error de Meta decide si un envío se repite; el estado HTTP, solo si el código no está en la lista de `meta-whatsapp-client.ts` | Meta lo recomienda: un límite puede llegar con un 400 y un rechazo con un 500. Un código desconocido con 5xx se reintenta; con 4xx, no |
| D-66 | Tomar un mensaje suma un intento y mueve el próximo 30 s: esa es la reserva. Un envío aceptado cuenta aunque su reserva haya vencido; un fallo, solo si sigue siendo suya. Cinco intentos cortados dejan el mensaje fallido, con alerta | No pide otra columna. La alternativa, un identificador de reserva como el de los turnos, da lo mismo con una migración |
| D-67 | Un estado de entrega desconocido que llega mientras el restaurante tiene un envío en curso se rechaza: el webhook responde 503 y Meta lo repite | El estado puede llegar antes de que guardemos el id del mensaje, y si es un fallo nadie se enteraría. Costo: algún 503 de más, también por mensajes que no son nuestros |
| D-68 | El token de Meta se sella con AES-256-GCM, atado a su restaurante. La clave sale de `CREDENTIALS_ENCRYPTION_KEY`, con cualquier largo. `AccessTokenVault` sella y abre | Mover un token a la fila de otro restaurante no sirve. Cambiar la clave obliga a sellar de nuevo todos los tokens; aceptar dos claves a la vez puede agregarse después |
| D-69 | Fuera de producción, sin toda la configuración de WhatsApp, el `worker` usa la versión falsa del cliente y lo dice al arrancar. Descargar archivos falla hasta que M2.2 lo escriba | En local se puede recorrer el flujo sin Meta (D-30). En producción no puede pasar: sin esas variables el proceso no arranca |
| D-70 | `orders` escribe la respuesta del turno que crea o modifica un pedido, con el origen de ese turno. También cuando el pedido queda por aprobar | Es la confirmación de D-16 en un solo sitio, y la clave del turno impide un segundo mensaje. La alternativa, devolver el texto, deja que quien cierra el turno lo olvide o lo repita |
| D-71 | Quien cambia un pedido bloquea antes su conversación, con `Outbox.lockConversation` | El cierre del turno ya tiene la conversación cuando toca el pedido. En el orden contrario, un turno y un encargado se esperan entre sí y Postgres corta a uno |
| D-72 | Modificar un pedido confirmado reabre el carrito del que salió. Un carrito con pedido es un cambio; sin pedido, uno nuevo | El cambio dura entre turnos con el mismo resumen y la misma confirmación, y no pide columnas. Costo: no se puede modificar un pedido mientras se arma otro |
| D-73 | El bot no modifica un pedido confirmado si el nuevo total supera el tope de aprobación: pasa al encargado. Uno que ya espera aprobación sí puede crecer | Modificar no cambia el estado, así que el pedido grande llegaría a la cocina sin revisión |
| D-74 | Con un comprobante sin revisar, el bot no modifica el pedido (P-10), pero sí lo cancela si el cliente lo pide. Solo un pedido pagado no se cancela | Es lo que dice la tabla aprobada (D-12). Costo: si el dinero sí llegó, el encargado lo descubre por la alerta y lo devuelve |
| D-75 | Escalar o tomar una conversación borra su turno pendiente y la reserva del que esté corriendo. Devolverla deja un turno pendiente y pone en cero los contadores | El turno en curso ya no puede cerrar, y el bot calla desde ese momento (D-18). Con los contadores como estaban, volvería a escalar enseguida |
| D-76 | Solo se confirma un resumen que se envió en un turno anterior | Sin esto, el modelo puede pedir el resumen y confirmarlo en el mismo turno, sin que el cliente vea el total |
| D-77 | Cancelar o rechazar desde el panel exige un motivo, y el cliente lo lee en el aviso | Extiende P-11 al rechazo. Sin motivo, el cliente escribe a preguntar. El panel debe avisar que el texto se envía |
| D-78 | Cada cambio de un pedido da una sola alerta al panel: la de la comanda si la publica o la actualiza, y si no, una de `orders`. Cancelar no retira la comanda | Dos alertas por un cambio suenan dos veces. El panel lee el estado del pedido; un POS necesitará su propio aviso de cancelación en la fase 3 |
| D-79 | Si un pedido exige pago anticipado se decide al crearlo y no cambia después. «Solo transferencia» incluye Nequi, y un cliente es nuevo hasta que se le entrega un pedido | Si se calculara cada vez, entregar otro pedido del mismo cliente dejaría este esperando a una persona aunque ya esté pagado |
| D-80 | Al escalar, el cliente lee un solo texto fijo y neutro, sin importar el motivo: «Te va a atender una persona del restaurante por este mismo chat.» Quien escala puede dar otro | Sirve igual para un reclamo, un tope o un fallo nuestro, y no promete un tiempo de respuesta. Un texto por motivo puede agregarse sin tocar a quien escala |
| D-81 | Si el motivo guardado no es uno conocido, leer quién atiende la conversación falla, pero tomarla y devolverla no | Solo este módulo lo escribe, así que es un error nuestro y no se disfraza de «sin motivo». El cliente no se queda sin quien lo atienda. Costo: un motivo nuevo debe conocerse en `api` y `worker` antes de usarse |
| D-85 | El resumen es un renglón por plato, el domicilio, el medio de pago y el total, sin las columnas de puntos de Closy. Si no cabe en un mensaje, primero se omiten las notas, y se dice que se conservan; después se acortan los nombres. Cada plato conserva siempre su cantidad y su valor | La letra de WhatsApp no es de ancho fijo: los puntos no alinean nada y gastan espacio. La alternativa, partirlo en dos mensajes, rompe la regla de uno por turno. Costo: con unos 200 platos distintos por pedido ya no cabría; el tope por defecto es 50 |
| D-86 | Las notas y la dirección se guardan en un solo renglón, sin signos de control ni marcas que invierten el texto | Con un salto de línea, una nota podría imitar un total dentro del resumen. Además, Postgres rechaza algunos de esos signos y el turno fallaría |
| D-87 | Guardar un carrito cerrado falla, salvo que sea el cambio de un pedido (D-72). También falla si otro turno abre uno en la misma conversación al mismo tiempo | Con un turno a la vez no debería pasar. Si pasa, el turno se deshace y se repite con lo que quedó guardado, en vez de revivir un carrito que ya es un pedido |
| D-90 | El código de un pedido es una letra y tres cifras al azar, como `K382`. Si está ocupado se elige otro, y desde el tercer intento tiene una cifra más | Es corto para decirlo en voz alta y no le cuenta a un cliente cuántos pedidos hay. La alternativa, un consecutivo, sí lo cuenta. Las letras son las que no se confunden al oírlas |
| D-91 | Un pedido se lee con una sola consulta, en `order-rows.ts`: pedido, platos, historial y tope de aprobación | Con una consulta por tabla, un cambio entre dos de ellas mezclaría los platos de un momento con el total de otro. Costo: es SQL escrito a mano, validado con un esquema al leer |
| D-92 | `order_events.detail` guarda `prepaymentDemanded` al crear, `fromTotal` y `toTotal` al modificar, y `reason` al cancelar o rechazar. Si el pedido estaba pagado, también `refundDue`, con el total por devolver (D-23) | El historial dice qué pasó sin copiar la dirección ni las notas, que son datos personales y ahí no se pueden borrar |
| D-93 | Al rechazar o cancelar, el aviso dice qué hacer si el cliente ya pagó, salvo en un pedido en efectivo sin comprobante. El motivo queda en un solo renglón | El cliente pudo transferir sin mandar el comprobante, y el restaurante no lo sabe. El encargado escribe el motivo, así que puede traer saltos de línea |
| D-95 | `order_events.detail` guarda en un cambio de pago `receiptMessageId`, la imagen que entró o salió, o `paidWith`. Si el pedido ya estaba cancelado o rechazado al marcarlo pagado, también `refundDue`, con el total por devolver. Repetir la misma imagen en el mismo pedido no deja otra fila ni otra alerta | Completa D-92. El dinero que aparece después de cancelar también se devuelve (D-23), y el historial es el único sitio que lo dice |
| D-96 | Mientras ningún proceso tenga un `Bucket` conectado, pedir el enlace de un comprobante guardado falla. Sin archivo guardado sigue siendo «no hay enlace» | Sigue D-45: devolver «no hay» escondería un comprobante que sí está. El lote 3 lo conecta para los dos procesos, porque el enlace lo pide el panel, y no hay que tocar `orders` |
| D-97 | El enlace de un comprobante vence en 5 minutos, y el panel pide otro cada vez que lo muestra | Alcanza para abrir la imagen, y un enlace copiado deja de servir pronto. Es un solo valor en `postgres-payments.ts` |

## Propuestas

No hay ninguna sin confirmar. Una nueva se anota aquí con ID, propuesta, motivo y alternativa, y pasa a la tabla de arriba al aceptarse.

**Versiones.** Están en D-26, D-28 y D-32.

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
| P-15 | WhatsApp ya permite nombres de usuario: si el cliente usa uno, Meta puede ocultar su teléfono y mandar solo un identificador. El modelo exige teléfono. ¿Se atiende a esos clientes en la fase 1? | M10 | Su mensaje no entra y queda un error en los registros (`missing_phone`). Recomendado antes del piloto: guardar ese identificador y enviar con él; pide una migración y cambiar el envío |
