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

Ruta: todas en línea; no hubo motivo para delegar.

- [x] **T1** (S1): espacio de trabajo, TypeScript estricto, lint, formato y comandos. Commit `24e08d7`.
- [x] **T2** (S3): configuración validada al arrancar. RED: los módulos no existían, 3 suites fallidas. GREEN: 35 pruebas. Commit `24e08d7`.
- [x] **T3** (S2): procesos `api` y `worker`, salud y apagado con límite. 8 pruebas de integración con los procesos reales. Commit `24e08d7`.
- [x] **T4** (S2, S4): imagen única, `scripts/check-image.sh` y CI con el control `ci`. Commit `f5ee0c1`.
- [ ] **T5** (S1 a S4): documentos, casillas del plan y pull request, listos. RDD terminó sin aprobar: espera a ferbbo (L9). Commits `b59665b` y `4732ece`.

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
- **L3.** Exploración. NestJS 12 solo publica módulos ES; se probó con Jest 30 en Node 22 y 24 y pasa en los dos. TypeScript 7 queda fuera porque `ts-jest` pide `<7` y `typescript-eslint`, `<6.1`. Decisiones D-26 a D-31.
- **L4.** `.env.example` no se editó: los permisos de la sesión niegan cambiar archivos `.env.*`. Ya estaba al día, y una prueba exige que coincida con las variables que valida el arranque. Por eso `TEST_DATABASE_URL`, que solo usan las pruebas, se documenta en el README. A ferbbo le queda, si quiere, cambiar el comentario «Los nombres se confirman en M0»: ya están confirmados.
- **L5.** `pnpm dev` se probó en una copia temporal con otro nombre de archivo, por la misma razón: levanta `api`, `worker` y panel, recarga al cambiar el código y se apaga limpio con Ctrl+C.
- **L6.** La imagen se compiló en local con la CA del proxy del entorno, en una copia temporal del `Dockerfile`; `check-image.sh` pasó para los dos procesos. El `Dockerfile` del repositorio, sin cambios, lo prueba la CI.
- **L7.** Para las que siguen: `/health` solo dice que el proceso responde; M0.2 decide si también consulta Postgres. La API todavía no sirve el panel y la imagen no lo incluye (M9.1). Los registros usan el logger de NestJS hasta M0.3. Railway debe dar al menos 30 s de margen al apagar (M10.2).
- **L8.** RDD por commit. `24e08d7`: medio, bajo el presupuesto. `f5ee0c1`: alto, requiere revisión. `b59665b`: medio, bajo el presupuesto. `4732ece`: alto, requiere revisión. El candidato completo no cabe en el revisor (`lens_context_budget_exceeded`): `pnpm-lock.yaml` tiene 5.116 líneas. Se revisó por tramos en ramas solo locales, con el mismo árbol final que la rama:

  | Revisión | Contenido | Resultado |
  | --- | --- | --- |
  | `review-5f6a58e5fa17c1a5` | El lockfile, en `b59665b` | Aprobada y confirmada, sin hallazgos |
  | `review-4ddaeb99cc199d01` | Todo menos el lockfile, en `b59665b`, sin el lockfile en la base | Sin aprobar: dos bloqueantes por el lockfile ausente. Tramo mal ordenado por la ronda; quedó abierta |
  | `review-6c90faf98ba6965e` | Todo menos el lockfile, en `4732ece`, con el lockfile en la base | Escalada: los mismos dos bloqueantes, y el validador rechazó la única corrección |

  Nada queda dado por revisado: el límite revisado sigue en `origin/main`.
- **L9.** Los dos bloqueantes (`R3-missing-lockfile-ci` y `R3-missing-lockfile-image`) dicen que `pnpm-lock.yaml` no existe. Sí existe: `git ls-tree` lo muestra en el árbol base y en el candidato de la última revisión, y la CI y la imagen, que no funcionan sin él, pasaron en el pull request. El revisor solo ve el cambio, no el árbol base. La regla pide detenerse cuando la única corrección no se aprueba, así que decide ferbbo.
- **L10.** Observaciones sin bloqueo. Corregidas en `4732ece`: margen de `docker stop`, cierres en las pruebas y lugar de `ProcessName`. Pendientes: el comentario de `run-process.ts` dice que al apagarse se dejan de aceptar solicitudes, pero NestJS corre primero los `onModuleDestroy` y cierra HTTP después; M1 y M2.1 deben tenerlo en cuenta. También quedan fijar las acciones de GitHub por SHA y un tiempo límite por intento en `waitForHealth`.
- **L11.** Siguiente paso, según lo que responda ferbbo en el pull request 2: fusionar con la CI en verde, o repetir RDD con otro corte, con los `package.json` y el lockfile juntos en el primer tramo.
