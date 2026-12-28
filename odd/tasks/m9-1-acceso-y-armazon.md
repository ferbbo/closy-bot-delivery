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
- [ ] **T5** (S5): pruebas en navegador con `@playwright/test` y su paso en la CI. Espera a D-148.
- [ ] **T6**: documentos y cierre.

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
