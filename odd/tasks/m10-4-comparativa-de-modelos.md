# M10.4 · Comparativa de modelos

Objetivo: un programa que compara modelos y transcriptores con las mismas conversaciones, probado con conversaciones inventadas y sin llamar a los reales.
Rama: `claude/m10-4-comparativa-de-modelos`. Entrega: `single-pr`. Pruebas: Jest (`pnpm test`, `pnpm test:conversations`).

## Specs

Copiado literalmente de `docs/plan.md`, salvo donde se dice:

- **S1.** «Programa que compara modelos y transcriptores, probado con conversaciones inventadas»
- **S2.** De «Lo que hace una persona»: «Comparativa con 30 a 50 conversaciones reales, que nunca se suben al repositorio». Este programa es el que esa persona corre; la tarea no toma la comparativa.
- **S3.** De `docs/pruebas.md`: «Las conversaciones reales para la prueba comparativa contienen datos personales. Nunca se suben al repositorio; `/datos-privados/` está ignorado para eso.»
- **S4.** De `docs/agente-conversacional.md`: «Son la recomendación del 26 de diciembre de 2026 y se confirman en la prueba comparativa (P-01).» Cada función tiene su interfaz: `LanguageModel` y `Transcriber`.

La fila no nombra `F-xx` ni `T-xx`. Supuestos, no pedidos: cada candidato atiende las mismas conversaciones por el recorrido real del bot, sobre una base temporal; acierta quien deja el pedido esperado; el transcriptor se mide por palabras equivocadas.

## Tasks

Ruta: todas en línea, sin motivo para delegar.

- [ ] **T1** (S1, S3): leer y validar la carpeta de la comparativa, y contar las palabras equivocadas.
- [ ] **T2** (S1, S4): correr los candidatos y escribir el resultado.
- [ ] **T3** (S1, S2, S3): el comando, la guía y el cierre.

## Log

- **L1.** Fila del lote 5 en `docs/plan.md`, literal:

  | ID | Nombre | Modo | Depende de | Integración |
  | --- | --- | --- | --- | --- |
  | M10.4 | `m10-4-comparativa-de-modelos` | Secuencial | M10.3 | No |

  Sección de `docs/plan.md`, literal:

  > **M10.4 · Comparativa de modelos**
  >
  > - [ ] Programa que compara modelos y transcriptores, probado con conversaciones inventadas

- **L2.** Carril A toma el turno, 2026-12-29 02:08 UTC.
