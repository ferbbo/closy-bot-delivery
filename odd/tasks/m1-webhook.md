# M1 · Webhook

Objetivo: recibir los eventos de WhatsApp, comprobar que son de Meta y guardar cada mensaje una sola vez en el restaurante correcto.
Rama: `claude/m1-webhook`. Entrega: `single-pr`. Pruebas: Jest (`pnpm test`, `pnpm test:integration`).

## Specs

Contrato interno, copiado literalmente de `docs/plan.md`, `docs/producto.md` y `docs/pruebas.md`:

- **S1.** «Verificación del webhook de Meta y firma sobre el cuerpo crudo»
- **S2.** «Restaurante a partir del número que recibió el mensaje»
- **S3.** «Guardado único, alta del cliente y marca de turno pendiente, en una transacción»
- **S4.** «Eventos de estado de entrega, que solo avanzan»
- **S5.** F-18: «Procesar cada mensaje entrante una sola vez». «Un reintento de Meta no genera dos respuestas ni dos pedidos, aunque el worker se caiga a mitad del turno»
- **S6.** T-01: «El mismo webhook entregado dos veces, también en paralelo, deja un mensaje y una respuesta» («el mensaje se guarda una vez; la respuesta única se demuestra en M4.4»)
- **S7.** T-02: «Una firma inválida se rechaza sin guardar nada»
- **S8.** T-37: «Un estado de entrega repetido o atrasado no pisa uno más nuevo»

De `docs/arquitectura.md`: «procesable 3 segundos después del último mensaje y nunca más de 10 después del primero»; «Si Postgres no responde, el webhook devuelve error y Meta reintenta.» De `docs/contratos/lote-1.md`: «Un estado con `unknown_message` responde 200».

Archivos: `src/modules/webhook/`, `src/platform/whatsapp/webhook-signature.ts` y su prueba, `test/integration/webhook/`. Decisiones: D-50 a D-54.

## Tasks

Ruta: todas en línea, sin motivo para delegar. Riesgo: punto 2 (la firma es una guarda de seguridad) y punto 4 (dos entregas en paralelo).

- [x] **T1** (S1, S2): firma y lectura de lo que manda Meta. RED: dos suites sin sus módulos. GREEN: 49 pruebas. Commit `9b78659`.
- [x] **T2** (S1 a S8): controlador, guardado único, marca de turno y estados de entrega. RED: 30 de 31 fallan sin la implementación. GREEN: 31, contra Postgres. Commit `af6df0c`; correcciones en `fc3fc03` y `5b7be90`.
- [x] **T3**: documentos y casillas, en `af6df0c`.

## Log

- **L1** (2026-12-27). Fila del lote 1 en `docs/plan.md`, literal:

  > | ID | Nombre | Modo | Depende de | Integración |
  > | --- | --- | --- | --- | --- |
  > | M1 | `m1-webhook` | Paralelo | C1 | Sí |

  Sección, literal:

  > ### M1 · Webhook
  >
  > - [ ] Verificación del webhook de Meta y firma sobre el cuerpo crudo
  > - [ ] Restaurante a partir del número que recibió el mensaje
  > - [ ] Guardado único, alta del cliente y marca de turno pendiente, en una transacción
  > - [ ] Eventos de estado de entrega, que solo avanzan
  >
  > **Cubre** F-18. **Pruebas** T-01 (el mensaje se guarda una vez; la respuesta única se demuestra en M4.4), T-02, T-37.

- **L2.** Carril A toma la funcionalidad, 2026-12-27 02:08 UTC.
- **L3.** De Closy se portó la firma y el mapeo de mensajes, con sus casos. Diferencias: lo que Closy descartaba sin avisar aquí entra como «no admitido» o queda en los registros, y un cambio que trae estados ya no esconde sus mensajes.
- **L4.** Hallazgo en la documentación de Meta (buscada en la web; `developers.facebook.com` no se puede abrir desde la sesión): un cliente con nombre de usuario puede escribir sin que llegue su teléfono. `customers.phone` es obligatorio y el envío usa el teléfono, así que atenderlo pide una migración y otro contrato. No bloquea M1: queda como P-15.
- **L5.** Riesgo: punto 2 (firma y separación entre restaurantes) y punto 4 (entregas en paralelo). Verificador independiente sobre `af6df0c`, contra el proceso real y una base recién migrada: S1 a S8 pasan, sin bloqueantes. S4 y S8 solo contra `FakeOutbox`; la respuesta única de S5 es de M4.4. Probó 80 entregas en paralelo del mismo mensaje y de 80 distintos, 500 clientes a la vez y 8 segundos contra transacciones que bloquean en el orden contrario: sin duplicados ni bloqueos mutuos.
- **L6.** El verificador reprodujo tres defectos menores, corregidos con sus pruebas: un evento ilegible se descartaba sin registro, un tipo como `constructor` hacía fallar la entrega completa, y un identificador que Postgres no admite se habría repetido por días.
- **L7.** Observaciones que quedan abiertas:
  - Si un reenvío espera el bloqueo justo mientras la conversación se cierra, puede abrir otra vacía, sin mensajes ni turno. El siguiente mensaje la usa con normalidad.
  - Un cuerpo que no es JSON responde 400 antes de revisar la firma. No guarda nada.
  - Hasta que M8 se fusione, un estado de entrega responde 503 en el proceso real (D-45).
- **L8.** RDD. `9b78659`, `af6df0c` y `fc3fc03`: alto los tres, por la ruta `webhook`. Se revisaron juntos porque ninguno sirve sin el otro: `review-14e20b8421b665f1`, con los revisores de riesgo, resiliencia y fiabilidad. Aprobada y confirmada, 5 observaciones sin bloqueo. Dos se atendieron, con su prueba en rojo primero: si falla un mensaje, los siguientes de ese cliente esperan el reenvío para no cruzarse, y el registro del número desconocido cuenta también los estados. Las otras tres quedan anotadas: el registro no dice cuál número es (pide un campo nuevo en `log-fields.ts`, que M1 no puede editar), y los estados de entrega dependen de M8 (L7).
- **L9.** RDD de `5b7be90`: alto. `review-5e30c6c9a10fc9a8`, fiabilidad. Aprobada y confirmada, 3 observaciones sin bloqueo que quedan abiertas: si un mensaje fallara siempre, los siguientes del mismo cliente en ese webhook tampoco entrarían, y el registro no dice cuántos esperan; y faltan pruebas de dos casos menores (la búsqueda del restaurante que falla a mitad del webhook y el conteo de lo omitido). Revisado hasta `5b7be90`. Después solo cambia este documento.
- **L10.** Cierre sobre `5b7be90`, con `main` al día: lint, tipos y compilación pasan; 271 pruebas unitarias y 180 de integración. La CI y la fusión se ven en el pull request.
