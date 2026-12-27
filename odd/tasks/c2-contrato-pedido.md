# C2 · Contrato del pedido

Objetivo: decidir lo que M4.1, M5, M6.1 y M6.2 necesitan saber unas de otras, para que las tres primeras avancen a la vez.
Rama: `claude/c2-contrato-pedido`. Entrega: `single-pr`. Pruebas: Jest (`pnpm test`, `pnpm test:integration`).

## Specs

Contrato interno, copiado literalmente de «El contrato común» en `docs/plan.md` (C2 no cubre `F-xx` ni `T-xx`):

- **S1.** «**Interfaces y tipos** de los servicios que se exportan entre módulos, con los esquemas que validan la frontera. Sin lógica de negocio.»
- **S2.** «**Una versión falsa** de cada servicio, para que nadie espere la implementación de otro.»
- **S3.** «**Pruebas de contrato** que pasan con la versión falsa y que la implementación real también debe pasar.»
- **S4.** «**Los archivos compartidos ya conectados:** registro de módulos, rutas, configuración y dependencias.»
- **S5.** «**`docs/contratos/lote-N.md`,** con el reparto de archivos: qué carpeta es de cada funcionalidad. Dos funcionalidades paralelas nunca editan el mismo archivo.»
- **S6.** «M4.1, M5 y M6.1 avanzan a la vez. El pago va después del ciclo de vida porque escriben la misma tabla y marcar pagado puede aprobar el pedido.»

Casillas que el contrato debe dejar alcanzables: las de M4.1, M5, M6.1 y M6.2 en `docs/plan.md`.

## Tasks

Por definir al terminar la exploración.

## Log

- **L1** (2026-12-27). Fila del lote 2 en `docs/plan.md`, literal:

  > | ID | Nombre | Modo | Depende de | Integración |
  > | --- | --- | --- | --- | --- |
  > | C2 | `c2-contrato-pedido` | Secuencial | Lote 1 | No |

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
  > M4.1, M5 y M6.1 avanzan a la vez. El pago va después del ciclo de vida porque escriben la misma tabla y marcar pagado puede aprobar el pedido.

- **L2.** Carril A toma la funcionalidad, 2026-12-27 10:07 UTC.
