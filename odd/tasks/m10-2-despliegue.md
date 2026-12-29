# M10.2 · Despliegue

Objetivo: dejar lista la configuración, la guía y las cabeceras de seguridad para desplegar, sin desplegar.
Rama: `claude/m10-2-despliegue`. Entrega: `single-pr`. Pruebas: Jest (`pnpm test`, `pnpm test:integration`) y Playwright (`pnpm test:panel`).

## Specs

Copiado literalmente de `docs/plan.md` y `docs/arquitectura.md`:

- **S1.** «Configuración de Railway para `api` y `worker`, y las alertas de [arquitectura.md](arquitectura.md), sin desplegar»
- **S2.** De «Qué se vigila», las seis señales: «Turno pendiente más antiguo | Pasa de 30 s por 2 min», «Latencia del turno | El percentil 95 pasa de 15 s», «Errores del modelo o del transcriptor | Más del 10 % en 5 min», «Mensajes fallidos en el outbox | Hay alguno», «Tokens y mensajes por pedido | Suben 30 % en una semana» y «Conexiones a Postgres | Más del 80 % en uso»
- **S3.** «Guía de despliegue, límite de gasto y recuperación»
- **S4.** «Cabeceras de seguridad del navegador en lo que sirve la `api`: HSTS en producción, CSP y la que impide mostrar el panel dentro de otro sitio. La CSP deja ver las imágenes del bucket, y las pruebas en navegador pasan con ella»
- **S5.** De «Procesos y despliegue»: «Un cambio llega a producción así: pruebas, staging con un número de prueba de Meta, migraciones con el comando previo al despliegue, y producción.» y «Al apagarse, el worker deja de tomar conversaciones y termina las que tiene en 30 segundos.»

La fila no nombra `F-xx` ni `T-xx`. Toca SQL, así que la integración también se corre. Supuestos, no pedidos: por dónde llega un aviso, cada cuánto se repite y cuántos datos hacen falta para que un porcentaje signifique algo.

## Tasks

Ruta: todas en línea, sin motivo para delegar.

- [x] **T1** (S4): las cabeceras, y las pruebas en navegador que fallan si algo queda bloqueado. Commit `1912f2c`.
- [ ] **T2** (S5): la imagen puede aplicar las migraciones.
- [ ] **T3** (S2): las señales, medidas en el `worker`, y su aviso.
- [ ] **T4** (S1): la configuración de Railway.
- [ ] **T5** (S3): la guía, los documentos y el cierre.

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
- **L3.** `railway.json` no sirve: Railway lo retira el 1 de enero de 2027 y los servicios nuevos ya no lo admiten ([documentación](https://docs.railway.com/config-as-code)). La configuración va en `.railway/railway.ts`.
- **L4.** La imagen de M0.1 no trae las migraciones: el comando previo al despliegue no podía funcionar. Por eso T2.
- **L5.** T1: las 54 pruebas en navegador pasan con la CSP. Por mutación: sin estilos en línea o sin el audio del bucket fallan 10 de 38. Radix escribe un `<style>` mientras hay un diálogo abierto (D-170), por eso los estilos en línea se permiten; el código, no.
- **L6.** RDD de `main` (`a227aca`) a `1912f2c`, riesgo alto (seguridad): riesgo y fiabilidad, aprobada y confirmada (`review-6d1849383e49aa60`). Tres observaciones, ninguna bloquea y ninguna se aplica: los estilos en línea (L5), que un bucket direccionado por IP comparta origen (solo en pruebas, D-115) y que otro navegador escriba distinto el bloqueo (solo se prueba en Chromium, D-148, y `security.test.ts` falla si deja de detectarse).
