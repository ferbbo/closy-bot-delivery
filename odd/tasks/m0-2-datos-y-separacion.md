# M0.2 · Datos y separación entre restaurantes

Objetivo: esquema completo, separación entre restaurantes impuesta por la base y semilla de dos restaurantes ficticios.
Rama: `claude/m0-2-datos-y-separacion`. Entrega: `single-pr`. Pruebas: Jest (`pnpm test`, `pnpm test:integration`).

## Log

- **L1** (2026-12-26). Fila del lote 0 en `docs/plan.md`, literal:

  > | ID | Nombre | Modo | Depende de | Integración |
  > | --- | --- | --- | --- | --- |
  > | M0.2 | `m0-2-datos-y-separacion` | Secuencial | M0.1 | Sí |

  Sección, literal:

  > **M0.2 · Datos y separación entre restaurantes**
  >
  > - [ ] Esquema completo y primera migración con todas las restricciones y las claves compuestas
  > - [ ] Contexto de restaurante, políticas de fila y usuario de base de datos sin privilegios de dueño
  > - [ ] Funciones de Postgres para lo que ocurre antes de conocer el restaurante (D-20)
  > - [ ] Semilla con dos restaurantes ficticios, para probar la separación
  > - [ ] Postgres local y base de pruebas de integración
  >
  > **Pruebas** T-33 a T-35.

- **L2.** Carril A toma la funcionalidad, 2026-12-26 21:00 UTC.
