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

Ruta: en línea, sin motivo para delegar la escritura. Riesgo: punto 4 (tope de transcripciones y escritura entre dos turnos), que pide un verificador independiente al final.

- [x] **T1** (S1, S4, S6): descarga de Meta y bucket con su firma. Commit `5676a41`.
- [x] **T2** (S5, S6): transcriptor y su respaldo. Commit `3a42ec4`.
- [x] **T3** (S1 a S4, S6, S7): `InboundMedia` real, con la duración del OGG y el tope de transcripciones. Commits `54275b7` y `38e7809`.
- [x] **T4**: documentos, decisiones y casilla. Commits `728be63` y `161a319`.

## Log

### L1 · La funcionalidad en el plan

| M2.2 | `m2-2-notas-de-voz` | Paralelo | C3 | Sí |

**M2.2 · Notas de voz**

- [ ] Descarga, bucket, transcripción guardada y límite de 60 segundos

**Cubre** F-22. **Pruebas** T-11.

### L2 · 2026-12-27T21:26Z

Carril A toma la funcionalidad.

### L3 · Cómo se construyó

- Primero las pruebas. RED: 8 suites unitarias y la de integración fallan sin el código.
- La firma reproduce los dos ejemplos publicados por AWS (cabecera y enlace). El verificador la comparó además con la de botocore.
- OpenRouter y Groq documentan el mismo formulario `multipart`, así que una sola clase sirve para los dos. Ninguna prueba llama a los proveedores: falta comprobarlo con una clave real, antes del piloto.
- 24 líneas rotas a propósito. La primera pasada mostró cinco huecos y una prueba inestable; corregidos, las 24 se detectan.
- Un formateo lanzado desde `apps/server` cambió las tablas de `docs/`. Se devolvieron a su formato en `161a319`.

### L4 · Verificador independiente, por el punto 4

Sobre `161a319`. Con 8 turnos de 5 notas nunca hubo más de 4 transcripciones a la vez, y ningún turno pasó de 45 s. Midió 150 audios reales de ffmpeg y 60.000 archivos dañados sin un fallo. Encontró dos defectos, corregidos con prueba (RED: 9 pruebas fallan; GREEN: pasan):

- Un OGG armado a mano, con dos grabaciones intercaladas, decía 4 s y traía 599. Ahora no se mide y no se transcribe. Repetido con sus archivos: los dos falsos se rechazan y los reales no cambian.
- Con el token de Meta vencido, el bot pedía «envíamela otra vez» y la nota quedaba como atendida. Ahora el turno falla y llega a una persona (D-119).

De sus observaciones, corregidas: se pagaba una transcripción sin tiempo para terminarla (D-119), el registro no decía de qué mensaje era, y `BUCKET_ENDPOINT` perdía su ruta. Quedan anotadas:

- Para M4.2: si las notas consumen los 45 s del turno, el agente se queda sin tiempo, y por D-106 eso escala en vez de repetir.
- Para quien toque `turn-runner.ts`: si una nota lanza un error de Postgres, el turno se devuelve sin esperar a las otras, y el siguiente las paga de nuevo.
- Un audio que rechazan los dos proveedores gasta los tres intentos y pasa a una persona como `system_failure`.
- Una nota de entre 60,94 y 61 s con paquetes de 60 ms se lee como 61 y se rechaza.
- Un archivo de 16 MB hecho de paquetes vacíos ocupa el proceso 0,9 s.

### L5 · RDD

| Tramo | Riesgo | Revisión | Resultado |
| --- | --- | --- | --- |
| `main` a `171253c` (todos los commits de trabajo) | Medio según gentle-ai; alto por el punto 4 | `review-d35020c9109ec9cd`, las cuatro lentes | Aprobada y confirmada, 10 observaciones sin bloqueo |
| Cierre, solo documentos | Pasivo | No necesita | |

Los commits de trabajo se evaluaron como un solo tramo, no uno por uno, y la revisión los cubre a todos. Quedan anotadas, sin cambio:

- Medir un audio hecho de paquetes vacíos ocupa el proceso (0,9 s con 16 MB). Alguien que envíe varios a la vez puede frenar los turnos de ese `worker`. Conviene ponerle un tope antes del piloto.
- Si el bucket falla, el audio no se vuelve a guardar: es lo que pide el contrato, y queda un aviso en los registros.
- El lector de OGG usa posiciones sin nombre, y no revisa que el último paquete termine ni que estén las dos cabeceras. La nota falsa de las pruebas repite sus constantes.
- La dirección que da Meta se acepta también con `http`.
- Una transcripción en espera no se rinde cuando vence su turno; lo sabe al llegar su lugar. La espera termina a más tardar cuando vencen los turnos que van delante.
- Dos detalles: la regla para anotar un fallo está en dos sitios, y `keepImage` revisa el tipo dos veces.

### L6 · Controles

`pnpm lint`, `typecheck` y `build` pasan. `pnpm test`: 806. `pnpm test:integration`: 706. Riesgo: punto 4 (concurrencia).
