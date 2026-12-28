# M9.1 · Acceso y armazón

Objetivo: que cada encargado entre al panel con su acceso, y que las alertas en vivo se recuperen al reconectar.
Rama: `claude/m9-1-acceso-y-armazon`. Entrega: `single-pr`. Pruebas: Jest (`pnpm test`, `pnpm test:integration`).

## Specs

Copiado literalmente de `docs/plan.md`, `docs/producto.md` y `docs/pruebas.md`:

- **S1.** «Acceso por encargado, creado por script»
- **S2.** «Alertas en vivo que se recuperan al reconectar»
- **S3.** F-13: «Entrar con un acceso por encargado». Criterio: «Varios trabajan a la vez. Cada cambio registra quién lo hizo, y una transición repetida se rechaza»
- **S4.** T-30: «Una alerta perdida se recupera al reconectar el panel»
- **S5.** «Cada pantalla incluye sus rutas en la API y sus pruebas en navegador.»

- **S6.** De `docs/contratos/lote-4.md`, «Para cada una», M9.1: sesión, claves, origen, accesos, alertas y web. Se cita por referencia: ese documento es la fuente.

## Tasks

Ruta: todas en línea, sin motivo para delegar. Verificador independiente al final, por el punto 2 (seguridad).

- [x] **T1** (S1, S3, S6): `PostgresPanelAccess`, rutas de la sesión y `pnpm staff:access`. Commit `ab65487`.
- [x] **T2** (S2, S4, S6): `PostgresLiveAlerts` y la ruta SSE; prueba que recorre las rutas del panel. Commit `a2bfc36`.
- [x] **T3** (S6): la API sirve la web compilada, y la imagen la incluye. Commit `0e7beb2`.
- [x] **T4** (S1, S2, S4, S6): armazón web: entrar, menú, `PanelContext` y reconexión. Commit «feat(panel): entrada y armazón de la web».
- [x] **T5** (S5): pruebas en navegador con `@playwright/test` y su paso en la CI. Commit «test(panel): el acceso y las alertas, en un navegador».
- [x] **T6**: documentos y cierre.

## Log

- **L1.** Fila del lote 4 en `docs/plan.md`, literal:

  > | ID | Nombre | Modo | Depende de | Integración |
  > | --- | --- | --- | --- | --- |
  > | M9.1 | `m9-1-acceso-y-armazon` | Secuencial | C4 | Sí |

  Sección, literal:

  > ### M9 · Panel operativo
  >
  > Cada pantalla incluye sus rutas en la API y sus pruebas en navegador.
  >
  > **M9.1 · Acceso y armazón**
  >
  > - [ ] Acceso por encargado, creado por script
  > - [ ] Alertas en vivo que se recuperan al reconectar
  >
  > **Cubre** F-13. **Pruebas** T-30.

- **L2.** Carril A toma la funcionalidad, 2026-12-28 04:08 UTC.
- **L3.** D-148 sigue en «Propuestas» en `main`. El PR #24 la pasa a aceptadas y dice que ferbbo respondió, pero lo escribió otra sesión de Claude Code, está sin fusionar y ferbbo no ha comentado en #23 ni en #24. No cuenta como respuesta: T5 espera, lo demás se construye.
- **L4.** Railway: `X-Real-IP` es la cabecera del cliente, y una petición HTTP dura 15 minutos como máximo, así que cada conexión SSE se corta sola y la web debe reconectar.
- **L5.** T1 a T3: las pruebas se escribieron antes que el código, pero no se corrió el RED por separado: sin la implementación no compilaban.
- **L6.** T4 se comprobó en Chromium con dos guiones desechables, manejados con el Playwright del entorno, que no es dependencia del proyecto: clave equivocada; entrar, sin que la página pueda leer la cookie; las otras pantallas siguen montadas; recargar conserva sesión y pantalla; reiniciar la `api` muestra el aviso y se recupera solo; una conexión muda se reemplaza a los 40 s; desactivar el acceso saca a la persona en 17 s; volver a entrar abre la misma pantalla; salir borra la cookie. **T5 debe convertir esos recorridos en pruebas del repositorio.**
- **L7.** La imagen se comprobó sin Docker, que no corre aquí: las mismas carpetas y órdenes del `Dockerfile` en un directorio aparte. La de verdad la prueba el control `image` de la CI.
- **L8.** Verificador independiente sobre `ab65487`, por el punto 2 (seguridad): lo de T1 en S1, S3 y S6 cumplido, con un bloqueo. Unos 1.000 inicios de sesión a la vez, sin cuenta, dejaban al webhook en 503: `scrypt` llenaba los hilos de Node que también buscan la dirección de Postgres. Corregido con dos topes: 2 claves a la vez y 40 inicios de sesión a la vez. RED observado en las cuatro pruebas nuevas unitarias (37 claves terminadas, se esperaban menos de 10; 200 en vez de 415; 401 en vez de 400; y sin tope, la prueba no terminaba), GREEN después.
  - También se atendieron: un formulario de otro sitio podía iniciar sesión (415), un carácter nulo en el usuario daba 500 (400), llegar al tope no dejaba rastro (un aviso, sin el usuario) y el mensaje de un usuario que ya existe.
  - Se dejan como están: agrupar direcciones IPv6 (con claves generadas, probar desde muchos sitios no sirve, D-141), más de 10 entradas correctas a la vez del mismo usuario, y nombres raros en el comando, que solo usa una persona de confianza.
- **L9.** Comprobación del bloqueo sobre `7d8e57d`: cerrado. Con 1.000 y 2.000 inicios de sesión a la vez, el webhook responde 200 en 13 a 30 ms, una sesión abierta sigue funcionando y se puede entrar enseguida. Queda un aviso: unas 8.500 peticiones por segundo sin pausa, a cualquier ruta, sí lo afectan; eso se limita en el proxy, para M10.2.
- **L10.** RDD. Se revisó todo el pull request de una vez y no commit por commit, porque la corrección de L8 cambia lo del primero.

  | Tramo | Riesgo | Resultado |
  | --- | --- | --- |
  | `main` (`825e94b`) a `8e0fb94` | Alto (inicio de sesión; procesos e imagen) | Riesgo, resiliencia y fiabilidad, aprobada y confirmada (`review-bdf772e6e35cdc44`). 8 observaciones, ninguna bloquea |
  | `8e0fb94` a `4e1a832` | Alto (script de la imagen) | Fiabilidad, aprobada y confirmada (`review-6ae1450547e1aca3`). 2 sugerencias |

  Atendidas después: los avisos culpaban siempre al internet de la tableta, dos aserciones con carrera y el diagnóstico de `check-image.sh`. La espera de 15 minutos sí está probada, en la serie de contrato. Para T5: probar en navegador la reconexión y `App.tsx`. Se dejan: vaciar la cuenta de intentos con 10.000 usuarios distintos, que con claves de 79 bits no sirve de nada, y dos pruebas de claves que miden tiempo.
- **L11.** Fin de la ronda del carril A, 2026-12-28. Todo está construido menos T5: falta la respuesta de ferbbo a D-148. Se continúa cuando el PR #24 esté en `main` o ferbbo responda en el #25. Revisado hasta `4e1a832`; el siguiente tramo empieza ahí.

  **Siguiente paso, T5:** traer `main`; agregar `@playwright/test` en la raíz; crear la base de las pruebas en `apps/panel/` (una `api` compilada con la web, una base propia y encargados creados con `StaffAccounts`), con un archivo por pantalla; convertir en pruebas los recorridos de L6, incluida T-30 en el navegador; agregar el paso a la CI y el comando a `AGENTS.md`, `README.md` y `docs/pruebas.md`. Después T6: marcar las casillas del plan, actualizar «Estado del repositorio» en `AGENTS.md` y cerrar.
- **L12.** Carril A continúa, 2026-12-28 11:33 UTC. ferbbo respondió «si» a D-148 en el PR #25, el 2026-12-28 a las 11:32 UTC: `@playwright/test` queda aceptado y T5 se desbloquea.
- **L13.** T5, con la base en `apps/panel/e2e/support/`. Diez pruebas: los recorridos de L6, `App.tsx` y T-30 en el navegador. Las pantallas aún no escuchan, así que T-30 escucha con el mismo `live.ts`, dentro de la página y contra la `api`.
  - El código ya existía, así que el RED se observó rompiéndolo a propósito, en una copia. Las seis roturas hicieron fallar su prueba: no repartir el `resync`, no reemplazar la conexión muda, no avisar, no reintentar al abrir, montar solo la pantalla que se ve y no notar el fin de la sesión.
  - Playwright queda fijo en la 1.63.0, la del Chromium de este entorno.
  - El cambio de D-148 es el mismo commit del PR #24, que queda sin nada propio.
- **L14.** Riesgo de T5: punto 5 (CI y una dependencia). La CI pasó en una máquina limpia sobre `a639506`. Verificador independiente sobre el mismo commit: sin bloqueos. Quitó `HttpOnly`, el tope de intentos y el `resync` de la `api`, y las pruebas fallaron; tres corridas y una con la máquina cargada pasaron. Atendidas: una espera justa, `/health` sin tiempo límite, y dos avisos para las pantallas en `docs/pruebas.md` (los servicios con `@Inject` y el bucket falso).
- **L15.** RDD de `4e1a832` a `362b13c`, riesgo alto (CI): fiabilidad, aprobada y confirmada (`review-b86c6e2c9fe0ead1`). Dos observaciones que no bloquean. Los intentos de clave se cuentan por usuario y origen, y cada prueba usa un usuario propio, así que no se estorban. Otro proceso podría tomar el puerto de la `api` entre que se elige y se usa: la prueba fallaría con un mensaje claro. Se dejan como están. Las casillas del plan: riesgo pasivo, aprobada y confirmada (`review-8a76ce47fce9d7fc`). Revisado hasta `362b13c`; después solo cambian documentos.
- **L16.** Cierre del carril A. Lint, tipos, compilación, 1226 pruebas unitarias, 869 de integración, 51 conversaciones y 10 en navegador, en verde.
