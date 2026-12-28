# M10.1 · Prueba de carga

Objetivo: demostrar que el sistema aguanta la ráfaga de la hora pico, contra versiones falsas de los servicios externos.
Rama: `claude/m10-1-prueba-de-carga`. Entrega: `single-pr`. Pruebas: Jest (`pnpm test:load`, `pnpm test`, `pnpm test:integration`, `pnpm test:conversations`).

## Specs

Copiado literalmente de `docs/plan.md`, `docs/producto.md` y `docs/arquitectura.md`:

- **S1.** «Ráfaga de 29 turnos por minuto contra versiones falsas, con el resultado en el pull request»
- **S2.** «**Carga:** unos 200 pedidos diarios y picos de 600 en unas 5 horas. En la ráfaga, 29 turnos y 58 llamadas al modelo por minuto.»
- **S3.** «**Respuesta:** unos 10 segundos por turno; 95 de cada 100 en menos de 15.»
- **S4.** De «Qué se vigila»: «Turno pendiente más antiguo | Pasa de 30 s por 2 min», «Mensajes fallidos en el outbox | Hay alguno» y «Conexiones a Postgres | Más del 80 % en uso»

La fila no nombra `F-xx` ni `T-xx`. Supuestos, no pedidos: cuánto tarda cada servicio falso, y que la espera del cliente se mide desde su último mensaje hasta que Meta acepta la respuesta.

## Tasks

Ruta: todas en línea, sin motivo para delegar.

- [x] **T1** (S1 a S4): la prueba, con su comando `pnpm test:load`. Commits `6e6fafe` y `fc82acd`.
- [x] **T2** (S1): correrla a 29 turnos por minuto y al doble, y comprobar que falla cuando debe. Está en L4 y L5.
- [x] **T3**: documentos y cierre. Commit `11df2a9`.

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
- **L3.** Las piezas para levantar los dos procesos salieron de `Stage`, sin cambiar lo que hacen: las 51 conversaciones siguen en verde. Que cada servicio tarde es un supuesto (D-173).
- **L4.** Resultado con el código final, 29 turnos por minuto durante 5 minutos: 145 turnos y 58 llamadas al modelo por minuto, sin respuestas perdidas ni repetidas. Espera del cliente: 8,8 s la mitad, 11,4 s el 95 % y 11,8 s la mayor. Hasta 7 turnos a la vez y 6 conexiones de 100; 43 pedidos de 43.
  - Al doble, 58 por minuto durante 5 minutos, con `6e6fafe`: 11,8 s el 95 % y hasta 8 turnos a la vez. Pasa.
  - A cuatro veces, 116 por minuto durante 3 minutos: 31,6 s el 95 %. No pasa, porque se llena el tope de 8 turnos. No se perdió ni se repitió nada: 92 pedidos de 92.
- **L5.** La prueba salió en verde la primera vez, así que se comprobó que falla: con un solo turno a la vez en el restaurante (24 sin respuesta) y con cada respuesta contada dos veces (6 de más). Si se corta a mitad de camino, cierra los procesos y borra su base.
- **L6.** RDD de `main` (`982c6c3`) a `11df2a9`, riesgo medio: legibilidad y fiabilidad, aprobada y confirmada (`review-3967bb19fa2246a8`). Siete observaciones, ninguna bloquea:
  - Corregidas en `fc82acd`: cerrar los procesos si la ráfaga falla, un webhook sin respuesta que tumbaba la prueba, el guion que contaba turnos anteriores y el origen de dos límites. La de este documento, en el cierre.
  - No aplica: una respuesta de más a un turno anterior sí hace fallar la prueba, porque la siguiente queda contada como sobrante.
  - Se deja: el `...{ }` que agrupa propiedades, que ya usa el resto de las pruebas.
- **L7.** RDD de `11df2a9` a `fc82acd`, riesgo medio: fiabilidad, aprobada y confirmada (`review-5f3b06f308802fa1`). Dos observaciones que se dejan: si falla el cierre de un proceso, queda una base de pruebas sin borrar y la prueba en rojo; y una petición al modelo sin mensaje del cliente, que no existe. Después solo cambia este documento.
- **L8.** Lint, tipos y compilación en verde. 1226 pruebas unitarias, 935 de integración y 51 conversaciones.
- **L9.** Riesgo: ninguno de la lista. Solo pruebas, un comando nuevo y documentos; nada de `src/` cambia. Cierre del carril A, 2026-12-28 23:54 UTC.
