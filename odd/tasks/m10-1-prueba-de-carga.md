# M10.1 · Prueba de carga

Objetivo: demostrar que el sistema aguanta la ráfaga de la hora pico, contra versiones falsas de los servicios externos.
Rama: `claude/m10-1-prueba-de-carga`. Entrega: `single-pr`. Pruebas: Jest (`pnpm test`, `pnpm test:integration`).

## Specs

Copiado literalmente de `docs/plan.md`, `docs/producto.md` y `docs/arquitectura.md`:

- **S1.** «Ráfaga de 29 turnos por minuto contra versiones falsas, con el resultado en el pull request»
- **S2.** «**Carga:** unos 200 pedidos diarios y picos de 600 en unas 5 horas. En la ráfaga, 29 turnos y 58 llamadas al modelo por minuto.»
- **S3.** «**Respuesta:** unos 10 segundos por turno; 95 de cada 100 en menos de 15.»
- **S4.** De «Qué se vigila»: «Turno pendiente más antiguo | Pasa de 30 s por 2 min», «Mensajes fallidos en el outbox | Hay alguno» y «Conexiones a Postgres | Más del 80 % en uso»

La fila no nombra `F-xx` ni `T-xx`. Supuestos, no pedidos: cuánto tarda cada servicio falso, y que la espera del cliente se mide desde su último mensaje hasta que Meta acepta la respuesta.

## Tasks

Ruta: todas en línea, sin motivo para delegar.

- [ ] **T1** (S1 a S4): la prueba, con su comando `pnpm test:load`.
- [ ] **T2** (S1): correrla a 29 turnos por minuto y al doble, y comprobar que falla cuando debe.
- [ ] **T3**: documentos y cierre.

## Log

- **L1.** Fila del lote 5 en `docs/plan.md`, literal:

  | ID | Nombre | Modo | Depende de | Integración |
  | --- | --- | --- | --- | --- |
  | M10.1 | `m10-1-prueba-de-carga` | Secuencial | Lote 4 | Sí |

  Sección de `docs/plan.md`, literal:

  > **M10.1 · Prueba de carga**
  >
  > - [ ] Ráfaga de 29 turnos por minuto contra versiones falsas, con el resultado en el pull request

- **L2.** Carril A toma el turno, 2026-12-28 23:22 UTC.
