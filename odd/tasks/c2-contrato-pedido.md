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

Ruta: todas en línea, sin motivo para delegar. Riesgo: ninguno de los seis puntos; solo se agrega.

- [x] **T1** (S1, S4): lo compartido: alertas al panel, `Outbox.lockConversation` y `formatPesos`. RED: 7 pruebas. GREEN: 28 con las del outbox. Commit `8e1ae3b`.
- [x] **T2** (S1, S2, S3): contrato de `escalation`. RED: la suite sin su versión falsa. GREEN: 27 pruebas. Commit `6f46cb7`.
- [x] **T3** (S1, S2, S3, S6): contrato de `orders` y sus pagos. RED: dos suites sin sus versiones falsas. GREEN: 76 pruebas. Commits `43752ec`, `f1ed322` y `3e3784e`.
- [x] **T4** (S1, S2, S3): contrato de `cart`. RED: la suite sin su versión falsa. GREEN: 49 pruebas. Commits `8712fef` y `e97a2af`.
- [x] **T5** (S4, S5): módulos conectados a los procesos (`7339704`) y `docs/contratos/lote-2.md`.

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
- **L3.** Antes de congelarlo se comprobó que el contrato se puede cumplir con el esquema actual: una implementación desechable de los cuatro servicios contra Postgres pasó las cuatro series, con sus cruces en paralelo. La del carrito usó las reglas de la versión falsa sobre lo que guarda la tabla. No quedó en el repositorio.
- **L4.** El reparto cabe en el esquema de M0.2, sin migraciones. Dos datos no tienen columna: el pago anticipado exigido va en el detalle del primer evento del pedido (D-79), y quién devuelve una conversación, en los registros.
- **L5.** T-23, T-24, T-36 y T-39 a T-41 quedan en la serie de pagos, que es de M6.2; así M6.1 puede cerrar sin ellos.
- **L6.** `.env.example` no se leyó ni se editó: los permisos de la sesión lo niegan. No hay variables nuevas.
- **L7.** RDD. Se revisó todo lo que tiene código, en tres tramos; cada commit se evaluó al hacerlo.

  | Tramo | Riesgo | Revisión | Resultado |
  | --- | --- | --- | --- |
  | `main` a `f1ed322` | Alto (ruta de pagos) | `review-2904a04417bfd16a`, legibilidad y fiabilidad | Aprobada y confirmada, 10 observaciones |
  | `3e3784e` a `50f5c83` | Alto (ruta de pagos) | `review-237f0bf91c54e07c`, legibilidad y fiabilidad | Aprobada y confirmada, 7 observaciones |
  | `e97a2af` | Medio | `review-5f639a04392933e8`, fiabilidad | Aprobada y confirmada, 2 observaciones |

  Revisado hasta `e97a2af`. Después solo cambian este documento y una coma de `lote-2.md`.
- **L8.** De las observaciones salió una corrección de diseño: el pago anticipado se decide al crear el pedido (D-79). Las que no llevaron cambio: la versión falsa no imita que la transacción se deshaga si `orders` falla sin aviso, porque ninguna falsa lo hace; la comanda de un pedido cancelado se conserva a propósito (D-78); y quién devuelve una conversación lo prueba M4.1, porque va a los registros.
- **L9.** Riesgo: ninguno de los seis puntos. No hay migraciones y ningún comportamiento anterior cambia: `lockConversation` ya corría dentro de encolar y ahora se puede llamar aparte. Por eso no hubo verificador independiente.
