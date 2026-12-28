# C4 · Contrato del panel

Objetivo: decidir lo que M9.1, M9.2, M9.3 y M9.4 necesitan saber unas de otras, para que las tres pantallas avancen a la vez después de M9.1.
Rama: `claude/c4-contrato-panel`. Entrega: `single-pr`. Pruebas: Jest (`pnpm test`, `pnpm test:integration`).

## Specs

Contrato interno, copiado literalmente de «El contrato común» en `docs/plan.md` (C4 no cubre `F-xx` ni `T-xx`):

- **S1.** «**Interfaces y tipos** de los servicios que se exportan entre módulos, con los esquemas que validan la frontera. Sin lógica de negocio.»
- **S2.** «**Una versión falsa** de cada servicio, para que nadie espere la implementación de otro.»
- **S3.** «**Pruebas de contrato** que pasan con la versión falsa y que la implementación real también debe pasar.»
- **S4.** «**Los archivos compartidos ya conectados:** registro de módulos, rutas, configuración y dependencias.»
- **S5.** «**`docs/contratos/lote-N.md`,** con el reparto de archivos: qué carpeta es de cada funcionalidad. Dos funcionalidades paralelas nunca editan el mismo archivo.»
- **S6.** «Las tres pantallas necesitan la sesión y las alertas en vivo, por eso M9.1 va sola.»

Casillas que el contrato debe dejar alcanzables: las de M9.1 a M9.4 en `docs/plan.md`. Lo que los lotes anteriores dejaron para C4 está en «Para los lotes siguientes» de `docs/contratos/lote-1.md`, `lote-2.md` y `lote-3.md`, y en D-61.

## Tasks

Ruta: todas en línea, sin motivo para delegar.

- [x] **T1** (S1, S2, S3): comandas vistas (`Kitchen.statesOf`, `Kitchen.markSeen`) y `Orders.listForPanel`. RED: 11 pruebas. GREEN: con la versión falsa y contra Postgres. Commit `1c224db`.
- [x] **T2** (S1, S2, S3, S6): `PanelAccess`, `StaffGuard`, `PanelController`, `ValidPipe` y `LiveAlerts`. Commit `b36b803`.
- [x] **T3** (S1, S2, S3): `Conversations`. Commit `a6829ba`.
- [x] **T4** (S1, S4): `OrderViews`, módulos del panel conectados a `api`, y las piezas compartidas de la web. Commit `f62040c`.
- [x] **T5** (S4, S5): `docs/contratos/lote-4.md`, decisiones D-140 a D-147 y documentos.

## Log

- **L1** (2026-12-28). Fila del lote 4 en `docs/plan.md`, literal:

  > | ID | Nombre | Modo | Depende de | Integración |
  > | --- | --- | --- | --- | --- |
  > | C4 | `c4-contrato-panel` | Secuencial | Lote 3 | No |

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
  > Las tres pantallas necesitan la sesión y las alertas en vivo, por eso M9.1 va sola.

- **L2.** Carril A toma la funcionalidad, 2026-12-28 02:07 UTC.
- **L3.** Antes de congelarlos, `LiveAlerts` y `Conversations` se comprobaron contra Postgres con dos implementaciones desechables, que no quedaron en el repositorio: 18 pruebas en verde.
- **L4.** T1 y `OrderViews` quedan implementados, no solo declarados: los usan dos pantallas o ya eran unas líneas sobre servicios que existen, y dejarlos pendientes haría que M9.2 y M9.4 se esperaran.
- **L5.** Las pruebas en navegador piden una dependencia que no está en `docs/decisiones.md`, y AGENTS.md obliga a preguntar. Queda como propuesta, D-148. C4 no la necesita; el cierre de M9.1 a M9.4, sí.
- **L6.** El Postgres del entorno no traía el usuario de las pruebas: se creó `closy` con los valores del README.
- **L7.** Verificador independiente sobre `5b8a657`, por el punto 2 (seguridad): S1 a S6 cumplidos, sin bloqueos. Probó el guard por HTTP con 8 métodos y 13 rutas sin sesión, 300 peticiones mezcladas de varias personas, y 120 cambios contra 240 marcas de comanda en Postgres. También una `PanelAccess` real desechable. Sus seis observaciones se corrigieron antes de congelar: faltaba `StaffNames`, la serie de `PanelAccess` admitía una versión que revela qué usuarios existen, y cuatro aclaraciones del contrato. Sus dos pruebas quedaron.
