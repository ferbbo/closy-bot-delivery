# M0.2 · Datos y separación entre restaurantes

Objetivo: esquema completo, separación entre restaurantes impuesta por la base y semilla de dos restaurantes ficticios.
Rama: `claude/m0-2-datos-y-separacion`. Entrega: `single-pr`. Pruebas: Jest (`pnpm test`, `pnpm test:integration`).

## Specs

Contrato interno, copiado literalmente de `docs/plan.md` y `docs/pruebas.md` (M0.2 no cubre `F-xx`):

- **S1.** Esquema completo y primera migración con todas las restricciones y las claves compuestas
- **S2.** Contexto de restaurante, políticas de fila y usuario de base de datos sin privilegios de dueño
- **S3.** Funciones de Postgres para lo que ocurre antes de conocer el restaurante (D-20)
- **S4.** Semilla con dos restaurantes ficticios, para probar la separación
- **S5.** Postgres local y base de pruebas de integración
- **S6.** T-33: Una consulta sin restaurante falla en el código, y en Postgres no ve ninguna fila
- **S7.** T-34: Con el contexto de un restaurante no se leen ni cambian filas de otro, y la base rechaza una referencia cruzada
- **S8.** T-35: El mismo teléfono en dos restaurantes son dos clientes, sin historial ni carrito compartidos

## Tasks

Ruta: todas en línea; las piezas dependen unas de otras. Riesgo: puntos 1 y 2 (migración, y guarda de separación entre restaurantes), así que lleva verificador independiente.

- [x] **T1** (S1): dependencias de Prisma, esquema y migración. `migrate diff` sin diferencias. Commits `2e0e1f6`, `c60fe2c` y `e055974`.
- [x] **T2** (S2, S3, S6 a S8): `Database`, arranque que exige `closy_app` y pruebas. RED: 5 suites fallidas por módulos ausentes. GREEN: 139 pruebas, 144 al cierre. Commits `c60fe2c`, `588f206` y `e055974`.
- [x] **T3** (S4, S5): semilla, `compose.yaml` y plantilla de pruebas por archivo. Commits `c60fe2c` y `ab75a3e`.
- [x] **T4** (S1 a S8): documentos, verificador (L8) y RDD (L9). La CI y la fusión se ven en el pull request 3.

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
- **L3.** Prisma: en npm la 8.0.1 salió el 22 de diciembre y `@prisma/client` sigue en 7.10.1. prisma.io no está permitido en la red de esta sesión, así que la 8 no se pudo confirmar en su documentación: se usa la 7, como pide `docs/decisiones.md` (D-32). La API se comprobó contra los tipos instalados y ejecutándola.
- **L4.** Mutaciones a mano para probar las pruebas: quitar el candado de turnos, el orden del outbox, la política de `carts`, el `SKIP LOCKED` del outbox o el alcance local del contexto. Las dos últimas sobrevivían; se agregaron sus pruebas y ahora las cinco hacen fallar la suite.
- **L5.** Comprobado aparte: `compose.yaml` en otro puerto (migra, arranca con `closy_app` y se niega con el dueño) y la imagen con `check-image.sh`, con la CA del proxy en una copia temporal del `Dockerfile`.
- **L6.** `.env.example` no se leyó ni se editó: los permisos de la sesión lo niegan. No hay variables nuevas. El README dice qué poner en `DATABASE_URL` y `DATABASE_MIGRATION_URL`; si el ejemplo trae otros valores, ferbbo puede igualarlos.
- **L7.** Para las que siguen. M2.1: `claimPendingTurn` cuenta como en curso las reservas vencidas hasta que el vigilante las suelta con `claimExpiredTurn`; cerrar conversaciones inactivas (P-07) necesitará su propia función. M8: `claimOutboxMessage` no marca nada, y mover `next_attempt_at` sirve de reserva. M9.1: los accesos se crean como dueño, y la semilla deja una credencial que ninguna clave cumple. M10.2: la imagen ya trae el CLI de Prisma (lo arrastra `@prisma/client`), pero no `prisma/` ni `prisma.config.ts`, que necesita el comando previo al despliegue; y hay que poner la clave de `closy_app`.
- **L8.** Verificador independiente sobre `588f206`: S1 a S8 pasan, sin bloqueantes. Probó también 12 workers sobre 120 conversaciones y 12 emisores sobre 150 mensajes, sin exceder topes, duplicar ni desordenar. Se corrigieron cuatro observaciones, con su prueba en rojo primero salvo la tercera: un worker caído al tomar trabajo dejaba a los demás esperando sin límite y agotaba las conexiones (ahora Postgres corta); el permiso sobre el esquema era solo el que tiene todo el mundo; la migración exigía permiso para crear roles aunque `closy_app` ya existiera; y la aplicación podía cambiar su fila de `restaurants`. Queda anotado para el futuro: la revisión de arranque solo mira tablas, así que una vista que se salte las políticas no la detiene.
- **L9.** RDD por commit. `2e0e1f6`: medio, bajo el presupuesto. `c60fe2c`: alto, requiere revisión. La rama entera hasta `e055974`: alto, no cabe en el revisor (`lens_context_budget_exceeded`). Se revisó en cuatro tramos de ramas solo locales, en orden de dependencia y con el mismo árbol final que `e055974`:

  | Revisión | Contenido | Resultado |
  | --- | --- | --- |
  | `review-877725d065a4aea1` | Dependencias y lockfile | Aprobada y confirmada, sin hallazgos |
  | `review-284dc914bfd5a214` | Esquema, migración y su documento | Aprobada y confirmada, 7 observaciones |
  | `review-720d70fcdc45d722` | `Database`, arranque y pruebas | Aprobada y confirmada, 7 observaciones |
  | `review-61a1791867addd28` | Semilla, Postgres local y documentos | Aprobada y confirmada, 7 observaciones |
  | `review-c658c21cc2bc8339` | `c60fe2c`, por error de la ronda al elegir el commit | Aprobada y confirmada, sin hallazgos |

  Revisado hasta `e055974`. Después solo cambia este documento.
- **L10.** Observaciones sin bloqueo que quedan abiertas:
  - **M8:** el orden del outbox sale de una secuencia que se asigna al insertar, no al confirmar. Quien encola debe bloquear antes la fila de la conversación; si no, dos escritores a la vez pueden cruzar el orden.
  - **M2.1:** `claimPendingTurn` cuenta bien solo con el aislamiento por defecto, `READ COMMITTED`, que es el que usa `Database`. Un vigilante caído deja ocupado el tope con reservas vencidas: conviene alertarlo. Medir en M10.1 la toma de turnos con un restaurante saturado.
  - **M10.2:** `closy_app` es del servidor, no de la base: staging y producción deben estar en servidores distintos. Con Postgres caído al arrancar, el proceso sale con error y depende del reinicio de Railway.
  - **Pruebas:** dos corridas a la vez contra el mismo servidor se pisan la plantilla; usa otra base en `TEST_DATABASE_URL`. Faltan `try/finally` en tres `ROLLBACK` y comprobar en `pg_stat_activity` que las conexiones se cierran.
  - **Semilla:** los identificadores salen del orden de los datos. Si se cambia la lista, hay que recrear la base local.
