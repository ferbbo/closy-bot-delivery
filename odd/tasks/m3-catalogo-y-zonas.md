# M3 · Catálogo y zonas

Objetivo: servir el menú, el horario, las zonas y los agotados desde Postgres, y cargar el menú y las zonas de un restaurante por script.
Rama: `claude/m3-catalogo-y-zonas`. Entrega: `single-pr`. Pruebas: Jest (`pnpm test`, `pnpm test:integration`).

## Specs

Contrato interno, copiado literalmente de `docs/plan.md`, `docs/producto.md` y `docs/contratos/lote-1.md`:

- **S1.** «Vista pública del menú con variantes, adiciones y disponibilidad»
- **S2.** «Horario del restaurante, también cuando cruza la medianoche»
- **S3.** «Zonas, tarifa y fuera de cobertura»
- **S4.** «Marcar agotado y reactivar»
- **S5.** «Script de carga del menú y las zonas»
- **S6.** F-01: «Consultar menú, precios, horario y cobertura». «Ningún precio ni producto sale del modelo: todos vienen de una consulta a la base de datos»
- **S7.** F-03: «Dar la dirección y recibir la tarifa». «La tarifa es la de la zona configurada. Fuera de cobertura no se crea pedido»
- **S8.** F-12: «Marcar un producto como agotado y reactivarlo». «Se refleja en la siguiente respuesta del bot»
- **S9.** Del contrato: «La serie solo prueba el horario abierto siempre y sin horario. El cruce de medianoche, la hora de Bogotá y `opensAt` los demuestra M3 con sus pruebas. Dos zonas que comparten un barrio dejan al cliente sin respuesta posible: el script de carga debe rechazarlas.»

Del plan: «**Cubre** la parte de servidor de F-01, F-03 y F-12.»

Archivos: `src/modules/catalog/`, `src/main.load-catalog.ts`, `test/integration/catalog/`. De la raíz: `package.json` (el comando `catalog:load`), `AGENTS.md` y `README.md`. Decisiones: D-55 a D-59.

## Tasks

Pendiente de detallar.

## Log

- **L1** (2026-12-27). Fila del lote 1 en `docs/plan.md`, literal:

  > | ID | Nombre | Modo | Depende de | Integración |
  > | --- | --- | --- | --- | --- |
  > | M3 | `m3-catalogo-y-zonas` | Paralelo | C1 | Sí |

  Sección, literal:

  > ### M3 · Catálogo y zonas
  >
  > - [ ] Vista pública del menú con variantes, adiciones y disponibilidad
  > - [ ] Horario del restaurante, también cuando cruza la medianoche
  > - [ ] Zonas, tarifa y fuera de cobertura
  > - [ ] Marcar agotado y reactivar
  > - [ ] Script de carga del menú y las zonas
  >
  > **Cubre** la parte de servidor de F-01, F-03 y F-12.

- **L2.** Carril A toma la funcionalidad, 2026-12-27 04:08 UTC.
