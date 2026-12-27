# M2.2 · Notas de voz

Objetivo: que una nota de voz llegue al turno como texto, con su audio guardado en el bucket, y que las imágenes se guarden igual.
Rama `claude/m2-2-notas-de-voz` · Entrega `single-pr` · Pruebas: `pnpm test` y `pnpm test:integration`

## Specs

Contrato interno, copiado literalmente de `docs/plan.md`, `docs/producto.md`, `docs/pruebas.md` y `docs/contratos/lote-3.md`:

- **S1.** «Descarga, bucket, transcripción guardada y límite de 60 segundos»
- **S2.** F-22: «Se transcribe y se responde igual que a un texto. La transcripción queda guardada y visible en el panel. Si no se entiende, el bot pide repetir o escribir. Más de 60 segundos no se transcribe: pide uno más corto o texto»
- **S3.** T-11: «Un reintento del turno no vuelve a transcribir el audio»
- **S4.** «El webhook no trae la duración: sale del archivo OGG. Va en la misma escritura la transcripción y la `media_key` del audio; si solo falla el bucket, la transcripción se guarda igual. Un archivo que pasa de `MEDIA_SIZE_LIMIT_BYTES` es `too_long` si es audio y `missing` si es imagen. La firma del bucket se escribe con `node:crypto` y se prueba con los ejemplos publicados de la versión 4. El token del restaurante se abre con `AccessTokenVault`.»
- **S5.** «**Ninguna agrega una dependencia ni una variable de entorno** (D-105). El respaldo del transcriptor es una constante de M2.2.»
- **S6.** «Cada `*-connection.ts` es de quien escribe la real: al hacerlo, cambia la prueba que dice «Until M…».» y «`MediaModule` lo completa M2.2.»
- **S7.** De M2.1: «`PARALLEL_TRANSCRIPTIONS` lo tiene que aplicar `InboundMedia`. Un turno pide hasta 5 a la vez.»

Archivos: `src/modules/orchestrator/media/`; `src/platform/storage/`; `src/platform/whatsapp/`; `transcriber*` en `src/platform/ai/`; `test/support/meta/`; `test/integration/media/`. Decisiones: D-115 a D-119.

## Tasks

Ruta: en línea, sin motivo para delegar la escritura.

- [ ] **T1** (S1, S4, S6): descarga de Meta y bucket con su firma.
- [ ] **T2** (S5, S6): transcriptor y su respaldo.
- [ ] **T3** (S1 a S4, S6, S7): `InboundMedia` real, con la duración del OGG y el tope de transcripciones.
- [ ] **T4**: documentos, decisiones y casilla.

## Log

### L1 · La funcionalidad en el plan

| M2.2 | `m2-2-notas-de-voz` | Paralelo | C3 | Sí |

**M2.2 · Notas de voz**

- [ ] Descarga, bucket, transcripción guardada y límite de 60 segundos

**Cubre** F-22. **Pruebas** T-11.

### L2 · 2026-12-27T21:26Z

Carril A toma la funcionalidad.
