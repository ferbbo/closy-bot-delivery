# M10.2 · Despliegue

Objetivo: dejar lista la configuración, la guía y las cabeceras de seguridad para desplegar, sin desplegar.
Rama: `claude/m10-2-despliegue`. Entrega: `single-pr`. Pruebas: Jest (`pnpm test`, `pnpm test:integration`) y Playwright (`pnpm test:panel`).

## Log

- **L1.** Fila del lote 5 en `docs/plan.md`, literal:

  | ID | Nombre | Modo | Depende de | Integración |
  | --- | --- | --- | --- | --- |
  | M10.2 | `m10-2-despliegue` | Secuencial | M10.1 | No |

  Sección de `docs/plan.md`, literal:

  > **M10.2 · Despliegue**
  >
  > - [ ] Configuración de Railway para `api` y `worker`, y las alertas de [arquitectura.md](arquitectura.md), sin desplegar
  > - [ ] Guía de despliegue, límite de gasto y recuperación
  > - [ ] Cabeceras de seguridad del navegador en lo que sirve la `api`: HSTS en producción, CSP y la que impide mostrar el panel dentro de otro sitio. La CSP deja ver las imágenes del bucket, y las pruebas en navegador pasan con ella

- **L2.** Carril A toma el turno, 2026-12-29 00:07 UTC.
