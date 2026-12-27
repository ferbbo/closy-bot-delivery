# M8 · Emisor del outbox

Objetivo: guardar en el outbox lo que se le escribe al cliente y enviarlo por WhatsApp en orden, con reintentos, estados de entrega y alertas.
Rama: `claude/m8-emisor-outbox`. Entrega: `single-pr`. Pruebas: Jest (`pnpm test`, `pnpm test:integration`).

## Specs

Contrato interno, copiado literalmente de `docs/plan.md`, `docs/producto.md`, `docs/pruebas.md`, `docs/arquitectura.md` y `docs/contratos/lote-1.md`:

- **S1.** «Encolar con clave de idempotencia dentro de la transacción que recibe»
- **S2.** «Envío en orden, con reintentos y errores definitivos»
- **S3.** «Estados de entrega y alertas de fallo»
- **S4.** F-19: «Reintentar los salientes y alertar si fallan». «Reintentos a los 2 s, 10 s, 1 min y 5 min. Un mensaje fallido genera una alerta. Un error definitivo no se reintenta: el panel lo muestra para que el encargado llame»
- **S5.** T-27: «El outbox conserva el orden dentro de cada conversación, aun con reintentos»
- **S6.** T-28: «Los reintentos siguen 2 s, 10 s, 1 min y 5 min; un error definitivo no se reintenta; ambos alertan»
- **S7.** «Envía a Meta, una llamada por mensaje, con límite de 10 segundos.» «Marca enviado y guarda el id que devuelve Meta.» «Tras el quinto intento queda fallido y suena una alerta en el panel.» «Errores definitivos: número inválido o ventana de 24 horas vencida. Fallido de inmediato, sin reintentos.»
- **S8.** Del contrato: «Al encolar, bloquea primero la fila de la conversación; si no, dos escritores pueden cruzar el orden. Un mensaje queda fallido por el emisor o por el webhook, y en los dos casos se alerta una sola vez.» «T-37 se demuestra dos veces: aquí, desde el webhook hasta `FakeOutbox`; en M8, contra Postgres.»
- **S9.** De M0.3: «Meta avisa algunos límites de envío con un 400 y su propio código. Esos son `rate_limited`, no `rejected`.» «La prueba del cliente real debe revisar la dirección que arma.»
- **S10.** `docs/modelo-de-datos.md`: «token de Meta cifrado». El emisor necesita abrirlo; sellarlo lo usará M10.3.

Archivos: `src/modules/outbox/` (sin `outbox.ts` ni `fake-outbox.ts`), `src/platform/whatsapp/` (sin la firma), `src/platform/config/limits.ts`, `test/integration/outbox/`, `test/support/meta/`. Decisiones: D-65 a D-69.

Supuesto: descargar archivos de Meta es de M2.2 («Descarga, bucket, transcripción guardada…»). Aquí falla al usarse, como manda D-45.

## Tasks

Ruta: en línea, sin motivo para delegar. Riesgo: punto 2 (credencial de Meta) y punto 4 (varios emisores a la vez).

- [x] **T1** (S7, S9, S10): cliente real de Meta y sello del token. RED: dos suites sin sus módulos. GREEN: 33 pruebas nuevas. Commit `5c2b565`; un error de tipos de su prueba se corrige en el siguiente.
- [x] **T2** (S1, S3, S8): `PostgresOutbox`, encolar y estados de entrega.
- [x] **T3** (S2 a S7): cola, emisor y despachador en el `worker`. T2 y T3 van en un commit: 51 pruebas de integración. Las pruebas se escribieron antes que el código, pero su primera corrida fue ya con él: en vez de un RED, 11 mutantes en una copia, y las pruebas detectan los 11.
- [x] **T4**: documentos, decisiones y casillas, en el mismo commit, `59da84c`.

## Log

- **L1** (2026-12-27). Fila del lote 1 en `docs/plan.md`, literal:

  > | ID | Nombre | Modo | Depende de | Integración |
  > | --- | --- | --- | --- | --- |
  > | M8 | `m8-emisor-outbox` | Paralelo | C1 | Sí |

  Sección, literal:

  > ### M8 · Emisor del outbox
  >
  > - [ ] Encolar con clave de idempotencia dentro de la transacción que recibe
  > - [ ] Envío en orden, con reintentos y errores definitivos
  > - [ ] Estados de entrega y alertas de fallo
  >
  > **Cubre** F-19. **Pruebas** T-27, T-28.

- **L2.** Carril A toma la funcionalidad, 2026-12-27 08:07 UTC.
- **L3.** De Closy se trae la forma de la petición a Meta y el formato del token sellado. No se trae: decidir solo por el estado HTTP, aceptar tokens sin cifrar, ni el envío de a uno cada 10 segundos.
- **L4.** Códigos de Meta tomados de su documentación oficial, leída el 2026-12-27. Recomienda decidir por el código y no por el estado HTTP (D-65).
- **L5.** `FakeWhatsAppClient` numeraba sus mensajes desde 1. Al reiniciar el `worker` en local, el mismo identificador chocaría con el guardado: ahora son únicos.
- **L6.** Verificador independiente sobre `59da84c`, con dos `worker` y un `api` reales, `SIGKILL`, `SIGTERM`, conexiones cortadas y 15 emisores a la vez: S1, S2, S4 a S7, S9 y S10 pasan. Un bloqueante en S3 y S8: si el emisor marcaba el mensaje justo entre dos consultas de `recordDeliveryStatus`, un fallo de entrega se daba por repetido y nadie recibía la alerta (1 de 124 en procesos reales). Se corrigió cambiando el orden de las consultas. Su prueba, `crossed-status.test.ts`, falla antes y pasa después; su sonda de carga, repetida dos veces con el arreglo, no perdió ninguno.
- **L7.** De sus observaciones se atendieron dos, con su prueba en rojo primero: el código 131048, que Meta lista entre los límites, se reintenta; y si Postgres falla al marcar un envío aceptado, el emisor insiste, en vez de repetirle el mensaje al cliente. Quedan abiertas:
  - **C2 o segundo restaurante:** los 8 envíos en paralelo son de todos. Con uno cuyos envíos no responden, el mensaje de otro esperó 29,6 s. Hará falta un tope por restaurante, como el de los turnos (D-21).
  - **M10.3:** un token con caracteres que no caben en una cabecera se reintenta cinco veces sin llamar a Meta. El alta debe validarlo antes de sellarlo.
  - **M2.2:** escribe `downloadMedia` en `meta-whatsapp-client.ts`, y abre el token con `connectWhatsApp`.
- **L8.** RDD. `5c2b565`, `59da84c` y `b4c2d7c`: el tramo completo desde `main` se evaluó alto (puntos 2 y 4). Se revisó junto: `review-69197cb28605e0b6`, con los revisores de riesgo, resiliencia y fiabilidad. Aprobada y confirmada, con 4 sugerencias sin bloqueo que quedan abiertas. Revisado hasta `b4c2d7c`. Después solo cambia este documento.
  - Con Postgres muy lento, insistir en marcar un envío puede pasar de los 30 s de la reserva, y el mensaje saldría dos veces. Se puede alargar la reserva o acortar la insistencia.
  - Los 8 envíos compartidos entre restaurantes: ya está en L7.
  - Mientras hay un envío en curso también se rechaza un «entregado» o «leído» desconocido, no solo un fallo. En un restaurante que envía sin parar, Meta podría repetirlo varias veces.
  - Con la configuración de WhatsApp a medias, fuera de producción se simula el envío y solo lo dice un aviso al arrancar. **M10.2:** staging debe usar `NODE_ENV=production`, que exige todo.
- **L9.** Cierre sobre `b4c2d7c`, con `main` al día: lint, tipos y compilación pasan; 400 pruebas unitarias y 307 de integración. La CI y la fusión se ven en el pull request.
