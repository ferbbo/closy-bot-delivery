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

- [x] **T1** (S1, S2, S4): lo compartido: alertas al panel, configuración inyectable, cuerpo crudo en HTTP y límites. RED: dos suites sin sus módulos. GREEN: 4 pruebas. Commit `42c4ef0`.
- [x] **T2** (S1, S2, S3, S6): contrato de `outbox` y `kitchen`. RED: dos suites sin sus módulos. GREEN: 22 pruebas. Commit `3c7c99e`.
- [x] **T3** (S1, S2, S3, S6): contrato de `catalog`. RED: la suite sin su módulo. GREEN: 27 pruebas. Commit `f47d090`.
- [x] **T4** (S4, S5): módulos registrados, comandos y `docs/contratos/lote-1.md`.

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
- **L3.** Decisión de reparto: T-37 está en M1, pero `outbox_messages` es de `outbox`. La regla vive en M8 y M1 la usa por `Outbox.recordDeliveryStatus`; la serie de contrato la prueba en los dos lados.
- **L4.** Antes de congelarlo se comprobó que el contrato se puede cumplir: una implementación desechable de los tres servicios contra Postgres pasó las 48 pruebas de las series. En `Catalog`, las reglas eran las de la versión falsa sobre datos leídos de la base. No quedó en el repositorio.
- **L5.** `.env.example` no se leyó ni se editó: los permisos de la sesión lo niegan. No hay variables nuevas.
- **L6.** RDD. Evaluación acumulada de `42c4ef0` y `3c7c99e`: medio, bajo el presupuesto. La rama hasta `7288ce6`, con `f47d090`: alto, por el nombre `webhook` de una ruta. `3961439`: medio, bajo el presupuesto. Se revisó todo, en dos tramos:

  | Tramo | Riesgo | Revisión | Resultado |
  | --- | --- | --- | --- |
  | `9ccf710` a `7288ce6` | Alto (ruta) | `review-33f602d96344961e`, legibilidad y fiabilidad | Aprobada y confirmada, 6 observaciones, atendidas en `3961439` |
  | `3961439` | Medio | `review-47bde31bc4f68d76`, fiabilidad | Aprobada y confirmada, sin hallazgos |

  Revisado hasta `3961439`. Después solo cambia este documento.
- **L7.** De las seis observaciones, dos se atendieron con una nota en `docs/contratos/lote-1.md` y no con pruebas en la serie: el cálculo del horario (M3) y el contenido que muestra una comanda actualizada (M7).
- **L8.** Riesgo: ninguno de los seis puntos. No se tocan datos, permisos ni un contrato que alguien ya use, y cada comportamiento nuevo tiene prueba. Por eso no hubo verificador independiente.
