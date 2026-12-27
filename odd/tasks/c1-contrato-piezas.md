# C1 · Contrato de las piezas independientes

Objetivo: decidir lo que M1, M3, M7 y M8 necesitan saber unas de otras, para que avancen a la vez.
Rama: `claude/c1-contrato-piezas`. Entrega: `single-pr`. Pruebas: Jest (`pnpm test`, `pnpm test:integration`).

## Specs

Contrato interno, copiado literalmente de «El contrato común» en `docs/plan.md` (C1 no cubre `F-xx` ni `T-xx`):

- **S1.** «**Interfaces y tipos** de los servicios que se exportan entre módulos, con los esquemas que validan la frontera. Sin lógica de negocio.»
- **S2.** «**Una versión falsa** de cada servicio, para que nadie espere la implementación de otro.»
- **S3.** «**Pruebas de contrato** que pasan con la versión falsa y que la implementación real también debe pasar.»
- **S4.** «**Los archivos compartidos ya conectados:** registro de módulos, rutas, configuración y dependencias.»
- **S5.** «**`docs/contratos/lote-N.md`,** con el reparto de archivos: qué carpeta es de cada funcionalidad. Dos funcionalidades paralelas nunca editan el mismo archivo.»
- **S6.** «`catalog`, `kitchen` y `outbox` no usan otros módulos, y `webhook` solo usa los estados de entrega del outbox, que quedan en el contrato.»

Casillas que el contrato debe dejar alcanzables: las de M1, M3, M7 y M8 en `docs/plan.md`.

## Tasks

Ruta: todas en línea, sin motivo para delegar. Riesgo: ninguno; solo se agrega.

- [ ] **T1** (S1, S2, S4): lo compartido: alertas al panel, configuración inyectable, cuerpo crudo en HTTP y límites.
- [ ] **T2** (S1, S2, S3, S6): contrato de `outbox` y `kitchen`.
- [ ] **T3** (S1, S2, S3, S6): contrato de `catalog`.
- [ ] **T4** (S4, S5): módulos registrados, comandos y `docs/contratos/lote-1.md`.

## Log

- **L1** (2026-12-27). Fila del lote 1 en `docs/plan.md`, literal:

  > | ID | Nombre | Modo | Depende de | Integración |
  > | --- | --- | --- | --- | --- |
  > | C1 | `c1-contrato-piezas` | Secuencial | Lote 0 | No |

  Sección, literal:

  > ### El contrato común
  >
  > Lo que las funcionalidades de un lote necesitan saber unas de otras, decidido antes de empezar. Cada `C` entrega:
  >
  > - **Interfaces y tipos** de los servicios que se exportan entre módulos, con los esquemas que validan la frontera. Sin lógica de negocio.
  > - **Una versión falsa** de cada servicio, para que nadie espere la implementación de otro.
  > - **Pruebas de contrato** que pasan con la versión falsa y que la implementación real también debe pasar.
  > - **Los archivos compartidos ya conectados:** registro de módulos, rutas, configuración y dependencias.
  > - **`docs/contratos/lote-N.md`,** con el reparto de archivos: qué carpeta es de cada funcionalidad. Dos funcionalidades paralelas nunca editan el mismo archivo.
  >
  > El contrato queda congelado al fusionarse. Si a una funcionalidad no le alcanza, abre un pull request aparte que solo cambia el contrato, desde la rama `claude/ajuste-<contrato>-<nombre>`, y sigue cuando esté fusionado. Las demás lo reciben al traer `main`.
  >
  > El contrato común es entre funcionalidades. Lo que cada una debe cumplir por dentro lo fija su documento de ODD, en `## Specs`.
  >
  > `catalog`, `kitchen` y `outbox` no usan otros módulos, y `webhook` solo usa los estados de entrega del outbox, que quedan en el contrato.

- **L2.** Carril A toma la funcionalidad, 2026-12-27 00:07 UTC.
