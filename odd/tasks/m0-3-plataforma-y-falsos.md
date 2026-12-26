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

- [ ] **T1** (S1, S3, S4): reloj, registros y arranque de los procesos.
- [ ] **T2** (S2): interfaces y versiones falsas de modelo, transcriptor, decisor, guarda de inyección, WhatsApp y bucket.
- [ ] **T3** (S2): Meta falsa por HTTP y webhooks de ejemplo, portados de Closy.
- [ ] **T4** (S1 a S5): documentos, clon limpio, verificador, RDD y pull request.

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
