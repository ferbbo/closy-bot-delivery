# M10.1 · Prueba de carga

Objetivo: demostrar que el sistema aguanta la ráfaga de la hora pico, contra versiones falsas de los servicios externos.
Rama: `claude/m10-1-prueba-de-carga`. Entrega: `single-pr`. Pruebas: Jest (`pnpm test`, `pnpm test:integration`).

## Log

- **L1.** Fila del lote 5 en `docs/plan.md`, literal:

  | ID | Nombre | Modo | Depende de | Integración |
  | --- | --- | --- | --- | --- |
  | M10.1 | `m10-1-prueba-de-carga` | Secuencial | Lote 4 | Sí |

  Sección de `docs/plan.md`, literal:

  > **M10.1 · Prueba de carga**
  >
  > - [ ] Ráfaga de 29 turnos por minuto contra versiones falsas, con el resultado en el pull request

- **L2.** Carril A toma el turno, 2026-12-28 23:22 UTC.
