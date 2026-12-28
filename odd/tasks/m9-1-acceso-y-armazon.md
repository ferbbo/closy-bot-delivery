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

## Tasks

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
