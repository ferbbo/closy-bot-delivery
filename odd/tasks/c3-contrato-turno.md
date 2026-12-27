# C3 · Contrato del turno

Objetivo: decidir lo que M2.1, M2.2, M4.2 y M4.3 necesitan saber unas de otras, para que las cuatro avancen a la vez y M4.4 las junte.
Rama: `claude/c3-contrato-turno`. Entrega: `single-pr`. Pruebas: Jest (`pnpm test`, `pnpm test:integration`).

## Specs

Contrato interno, copiado literalmente de «El contrato común» en `docs/plan.md` (C3 no cubre `F-xx` ni `T-xx`):

- **S1.** «**Interfaces y tipos** de los servicios que se exportan entre módulos, con los esquemas que validan la frontera. Sin lógica de negocio.»
- **S2.** «**Una versión falsa** de cada servicio, para que nadie espere la implementación de otro.»
- **S3.** «**Pruebas de contrato** que pasan con la versión falsa y que la implementación real también debe pasar.»
- **S4.** «**Los archivos compartidos ya conectados:** registro de módulos, rutas, configuración y dependencias.»
- **S5.** «**`docs/contratos/lote-N.md`,** con el reparto de archivos: qué carpeta es de cada funcionalidad. Dos funcionalidades paralelas nunca editan el mismo archivo.»
- **S6.** «Las cuatro del medio trabajan contra versiones falsas. M4.4 las junta y demuestra el flujo de punta a punta.»

Casillas que el contrato debe dejar alcanzables: las de M2.1, M2.2, M4.2, M4.3 y M4.4 en `docs/plan.md`. Lo que el lote 2 dejó anotado para C3 está en «Para los lotes siguientes» de `docs/contratos/lote-2.md`.

## Tasks

Ruta: todas en línea, sin motivo para delegar.

- [x] **T1** (S1, S4): lo compartido: `Deadline`, límites del turno, una sola forma de llamar por HTTP y los servicios externos conectados a los procesos. RED: las suites sin sus módulos. GREEN: 33 pruebas nuevas, con las 654 unitarias y las 568 de integración.
- [x] **T2** (S1, S2, S3, S6): contrato del agente, `Agent`, entre M2.1 y M4.2. GREEN: 18 pruebas con la versión falsa.
- [x] **T3** (S1, S2, S3, S6): contratos de las herramientas, `AgentTools`, y de lo que aplica el cierre, `TurnEffects`, entre M4.2, M4.3 y M2.1. GREEN: 39 pruebas con las versiones falsas.
- [x] **T4** (S1, S2, S3, S6): contrato de los archivos que manda el cliente, `InboundMedia`, entre M2.1 y M2.2. GREEN: 11 pruebas con la versión falsa.
- [x] **T5** (S4, S5): módulos conectados y `docs/contratos/lote-3.md`. GREEN: 2 pruebas que arman el orquestador como el proceso.

## Log

- **L1** (2026-12-27). Fila del lote 3 en `docs/plan.md`, literal:

  > | ID | Nombre | Modo | Depende de | Integración |
  > | --- | --- | --- | --- | --- |
  > | C3 | `c3-contrato-turno` | Secuencial | Lote 2 | No |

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
  > Las cuatro del medio trabajan contra versiones falsas. M4.4 las junta y demuestra el flujo de punta a punta.

- **L2.** Carril A toma la funcionalidad, 2026-12-27 18:08 UTC.
- **L3.** Commits: T1 en `7a98bb2`, T2 en `e63b066`, T3 en `f07ceb8`, T4 en `21ecf10` y T5 en el siguiente.
- **L4.** Antes de congelarlo se comprobó que el cierre se puede cumplir con el esquema actual: la serie de `TurnEffects` pasó contra Postgres con el carrito, los pedidos y el catálogo reales (10 pruebas). Esa prueba desechable no quedó en el repositorio: la real es de M4.3.
- **L5.** C2 anotó que un turno responde «solo lo que llegó después del último mensaje enviado». Tomado al pie de la letra pierde un mensaje que llega durante un turno (T-07), así que D-102 lo precisa: después del último mensaje de una persona.
- **L6.** `.env.example` no se leyó ni se editó: los permisos de la sesión lo niegan. No hay variables nuevas.
- **L7.** El Postgres del entorno no traía el usuario de las pruebas: se creó `closy` con los valores del README.
