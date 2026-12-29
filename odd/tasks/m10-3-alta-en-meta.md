# M10.3 · Alta en Meta

Objetivo: un script y una guía para dar de alta el restaurante en Meta, probados contra la versión falsa y sin tocar Meta.
Rama: `claude/m10-3-alta-en-meta`. Entrega: `single-pr`. Pruebas: Jest (`pnpm test`, `pnpm test:integration`).

## Specs

Copiado literalmente de `docs/plan.md`:

- **S1.** «Script y guía para dar de alta el restaurante, probados contra la versión falsa de Meta»
- **S2.** De `docs/despliegue.md`: «Entrar al panel y pedir por WhatsApp se comprueba cuando exista el restaurante. Su alta la trae M10.3; después siguen el menú (`catalog:load`) y los accesos (`staff:access`)»
- **S3.** De «Convenciones» y las reglas de `AGENTS.md`: «Toda llamada externa lleva tiempo límite, devuelve un `ExternalResult` y pasa por una interfaz de `platform/` con una versión falsa para pruebas» y «Sin secretos ni datos personales en el repositorio, las pruebas o los registros»

La fila no nombra `F-xx` ni `T-xx`. Escribe en Postgres, así que la integración también se corre. Supuestos, no pedidos: el alta en dos pasos (guardar y conectar), para que el bot no conteste antes de tener menú, y que repetir un paso no haga daño.

## Tasks

Ruta: todas en línea, sin motivo para delegar.

- [ ] **T1** (S1, S3): lo que el alta le pide a Meta, con su versión falsa.
- [ ] **T2** (S1, S2): el comando que guarda el restaurante y lo conecta.
- [ ] **T3** (S1): la guía, los documentos y el cierre.

## Log

- **L1.** Fila del lote 5 en `docs/plan.md`, literal:

  | ID | Nombre | Modo | Depende de | Integración |
  | --- | --- | --- | --- | --- |
  | M10.3 | `m10-3-alta-en-meta` | Secuencial | M10.2 | No |

  Sección de `docs/plan.md`, literal:

  > **M10.3 · Alta en Meta**
  >
  > - [ ] Script y guía para dar de alta el restaurante, probados contra la versión falsa de Meta

- **L2.** Carril A toma el turno, 2026-12-29 01:18 UTC.
