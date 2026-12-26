# M0.1 · Espacio de trabajo

Objetivo: dejar el espacio de trabajo, los dos arranques, la configuración validada y la CI sobre los que se apoya todo lo demás.
Rama: `claude/m0-1-espacio-de-trabajo`. Entrega: `single-pr`. Pruebas: Jest (`pnpm test`).

## Specs

Contrato interno, copiado literalmente de `docs/plan.md` (M0.1 no cubre `F-xx` ni `T-xx`):

- **S1.** Espacio de trabajo, TypeScript estricto, lint y formato, con los comandos de `AGENTS.md`
- **S2.** Arranques `api` y `worker` desde una sola imagen, con apagado ordenado y chequeo de salud
- **S3.** Configuración validada al arrancar; `.env.example` al día
- **S4.** Integración continua en cada pull request, con un control final llamado `ci`: lint, tipos, pruebas unitarias, integración con Postgres y compilación

## Tasks

Pendientes de definir tras la exploración.

## Log

- **L1** (2026-12-26). Fila del lote 0 en `docs/plan.md`, literal:

  > | ID | Nombre | Modo | Depende de | Integración |
  > | --- | --- | --- | --- | --- |
  > | M0.1 | `m0-1-espacio-de-trabajo` | Secuencial | Ninguna propuesta sin confirmar en [decisiones.md](decisiones.md) | No |

  Sección, literal:

  > ### M0 · Base del repositorio
  >
  > Ninguna pregunta abierta detiene M0: P-03, P-04, P-05 y P-14 tienen respuesta provisional en [decisiones.md](decisiones.md), en su columna «Mientras tanto».
  >
  > **M0.1 · Espacio de trabajo**
  >
  > - [ ] Espacio de trabajo, TypeScript estricto, lint y formato, con los comandos de `AGENTS.md`
  > - [ ] Arranques `api` y `worker` desde una sola imagen, con apagado ordenado y chequeo de salud
  > - [ ] Configuración validada al arrancar; `.env.example` al día
  > - [ ] Integración continua en cada pull request, con un control final llamado `ci`: lint, tipos, pruebas unitarias, integración con Postgres y compilación

- **L2.** Carril A toma la funcionalidad, 2026-12-26 20:01 UTC.
