# M0.3 · Plataforma y versiones falsas

Objetivo: reloj inyectable, interfaces y versiones falsas de los servicios externos, y registros con datos enmascarados.
Rama: `claude/m0-3-plataforma-y-falsos`. Entrega: `single-pr`. Pruebas: Jest (`pnpm test`, `pnpm test:integration`).

## Specs

Contrato interno, copiado literalmente de `docs/plan.md` y `docs/pruebas.md` (M0.3 no cubre `F-xx`):

- **S1.** Reloj inyectable
- **S2.** Interfaces y versiones falsas de los servicios externos, que también saben fallar
  - `docs/pruebas.md`: «Meta, el modelo, el transcriptor, el decisor y el bucket tienen una versión falsa que también sabe fallar: tiempo agotado, 429, 5xx y respuesta inválida.»
  - `docs/agente-conversacional.md` nombra las interfaces `LanguageModel`, `Transcriber`, `InjectionGuard` y `Decider`.
  - `docs/portar-de-closy.md`: «Portar en M0: son las versiones falsas de Meta, del modelo y de los medios».
  - `AGENTS.md`: «Toda llamada externa lleva tiempo límite y pasa por una interfaz con una versión falsa para pruebas. Las pruebas no usan la red.»
- **S3.** Registros estructurados con datos enmascarados
  - `AGENTS.md`: «Registros estructurados con `conversation_id`, `order_id` y `turn_id`, sin el texto del cliente.»
- **S4.** T-32: Los registros no contienen texto del cliente, teléfonos completos ni secretos
- **S5.** El lote cierra cuando un clon limpio arranca con las instrucciones del README y la CI está en verde.

Supuesto: los proveedores reales no entran aquí. Los escriben M2.2, M4.2 y M8, contra estas interfaces.

## Tasks

Ruta: todas en línea, sin motivo para delegar. Riesgo: punto 2 en T1 (los registros son una guarda de datos personales y secretos), así que lleva verificador independiente.

- [x] **T1** (S1, S3, S4): reloj, registros y arranque de los procesos. RED: dos suites sin sus módulos. GREEN: 61 pruebas. Commits `74392cb`, `9895925`, `cb416e5` y `de6041d`.
- [x] **T2** (S2): interfaces y versiones falsas de modelo, transcriptor, decisor, guarda de inyección, WhatsApp y bucket. RED: dos suites sin sus módulos. Commits `3c0b6fb` y `de6041d`.
- [x] **T3** (S2): Meta falsa por HTTP y webhooks de ejemplo, portados de Closy. RED: dos suites sin sus módulos. Commit `c05caed`.
- [x] **T4** (S1 a S5): documentos, clon limpio (L4), verificador (L5) y RDD (L7). Commit `c52c45e`. La CI y la fusión se ven en el pull request.

## Log

- **L1** (2026-12-26). Fila del lote 0 en `docs/plan.md`, literal:

  > | ID | Nombre | Modo | Depende de | Integración |
  > | --- | --- | --- | --- | --- |
  > | M0.3 | `m0-3-plataforma-y-falsos` | Secuencial | M0.2 | No |

  Sección, literal:

  > **M0.3 · Plataforma y versiones falsas**
  >
  > - [ ] Reloj inyectable
  > - [ ] Interfaces y versiones falsas de los servicios externos, que también saben fallar
  > - [ ] Registros estructurados con datos enmascarados
  >
  > **Pruebas** T-32.
  >
  > **El lote cierra cuando** un clon limpio arranca con las instrucciones del README y la CI está en verde.

- **L2.** Carril A toma la funcionalidad, 2026-12-26 22:09 UTC.
- **L3.** De Closy se portó lo que usa el bot: enviar texto, descargar archivos, webhooks de mensajes y su firma. Quedaron fuera las plantillas y el alta en Meta; M10.3 agrega el alta a `FakeGraphApi`. Los webhooks de estado de entrega son nuevos: Closy no los tenía.
- **L4.** Clon limpio de `c52c45e`: `pnpm install`, `db:migrate`, `db:seed`, `api`, `worker` y panel arrancan, responden y se apagan con código 0. Se usó el Postgres del contenedor, y las variables se pasaron por el entorno. No se probaron `cp .env.example .env`, `docker compose` ni `pnpm dev`: los permisos de la sesión niegan los archivos `.env`.
- **L5.** Verificador independiente sobre `c52c45e`: S1 y S2 pasan; S3 y S4 no, por un bloqueante. Una plantilla dentro de un ternario pasaba el control de tipos y sacaba texto del cliente. Ningún código lo hacía. Se corrigió en `de6041d`, con su prueba en rojo primero, junto con cinco observaciones: teléfonos con otros separadores, el mensaje de `SafeError`, el nombre del contexto, un error que no se puede leer y el restaurante sin validar en `Bucket`. Atacó además 28 escenarios sobre un proceso real, sin fugas. Volvió a comprobar solo el bloqueante sobre `de6041d`: cerrado.
- **L6.** Para las que siguen:
  - **C1 y los demás contratos:** las interfaces no están conectadas a los módulos. Cada `C` las registra cuando haya quien las use, y en producción nunca con la versión falsa. Un campo nuevo de registro se agrega en `log-fields.ts`.
  - **M4.2 y M4.3:** el nombre de herramienta que devuelve el modelo se compara con las conocidas antes de registrarlo. Un campo admite cualquier palabra suelta.
  - **M8:** Meta avisa algunos límites de envío con un 400 y su propio código. Esos son `rate_limited`, no `rejected`.
  - **Todas:** `process.emitWarning` escribe sin pasar por los registros. Un mensaje del cliente con forma de traza puede verse si una librería cambia el mensaje de su error después de leer la traza.
- **L7.** RDD, dos tramos que cubren todo el código de la rama, con los revisores de riesgo y fiabilidad:

  | Tramo | Riesgo | Revisión | Resultado |
  | --- | --- | --- | --- |
  | `74392cb` y `9895925` | Alto (punto 2) | `review-10695f3275878198` | Aprobada y confirmada, 6 observaciones; 4 atendidas en `cb416e5` |
  | `cb416e5` a `de6041d` | Alto (punto 2) | `review-670b60fcf38bcd30` | Aprobada y confirmada, 7 observaciones |
  | Este documento | Pasivo | `review-aaf8c05dfa78a1da` | Aprobada y confirmada, sin revisor |

  Revisado hasta `de6041d`. Después solo cambia este documento.
- **L8.** Observaciones sin bloqueo que quedan abiertas:
  - **Registros:** ante la duda se oculta de más. Una dirección IP con puerto o una fecha pueden salir como teléfono, los errores que NestJS manda como texto salen como `[oculto]`, y el nombre que se pasa a `for` solo admite letras, números y guion bajo.
  - **M8:** `FakeGraphApi` acepta cualquier versión en la ruta. La prueba del cliente real debe revisar la dirección que arma.
  - **M2.2:** `FakeBucket` guarda el archivo solo con su respuesta habitual, no con una preparada con `answerNext`.
  - **M10.2:** los secretos de producción necesitan 8 caracteres o más (D-41), también el token de verificación del webhook.
