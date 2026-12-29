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
- [x] **T2** (S5): la imagen puede aplicar las migraciones. Commits `2c94e1f` y `819b803`.
- [x] **T3** (S2): las señales, medidas en el `worker`, y su aviso. Commits `8ba4e06` y `819b803`.
- [x] **T4** (S1): la configuración de Railway. Commit `ea22147`.
- [x] **T5** (S3): la guía, los documentos y el cierre. Commits `7ac5afe`, `334bc05` y `01e56ff`.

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
- **L7.** T2: la imagen aplica las migraciones sobre un Postgres 16 vacío, y dos a la vez también. `scripts/check-image.sh` lo repite en la CI y arranca los dos procesos sobre esa base. Prisma avisa que no encuentra OpenSSL en la imagen: su motor lo trae adentro, y funciona.
- **L8.** T3: Railway solo avisa por CPU, memoria, red y disco, así que las seis señales las mide el `worker` (D-175) y las manda por un webhook (D-176). Se agregó una que no estaba: Postgres sin responder, porque sin él las demás no se pueden medir.
- **L9.** RDD de `1912f2c` a `8ba4e06` (T2 y T3), riesgo alto (guion de shell); `8ba4e06` solo da medio. Riesgo, resiliencia y fiabilidad, aprobada y confirmada (`review-8a22b1e0318f26f5`). Diez observaciones, ninguna bloquea:
  - Corregidas en `819b803`, con pruebas que fallaban antes: el apagado esperaba todos los avisos, una comparación por semanas fallida se tomaba por Postgres caído, su aviso se repetía a la hora, las lecturas no tenían límite de tiempo, el control de la imagen pasaba sin migraciones, el texto de los mensajes fallidos y una prueba que no demostraba su título.
  - No aplica: que `prisma` llegue a la imagen. Ya llegaba, porque su cliente lo pide.
  - El bucle de señales, sin prueba propia: lo recorre la prueba de carga (L11).
- **L10.** T4: `.railway/railway.ts` se evaluó con el paquete `railway` 3.26.0 fuera del repositorio, para los dos entornos: sin errores del grafo ni de tipos. No se ha comparado con un proyecto real: `railway config plan` necesita una cuenta.
- **L11.** Prueba de carga con las señales encendidas, 29 turnos por minuto durante 5 minutos, con `7ac5afe`: 95 % en 11,7 s, 43 pedidos de 43, sin mensajes fallidos y sin ningún aviso de más.
- **L12.** RDD de `8ba4e06` a `7ac5afe` (`819b803` alto; los otros dos, medio): riesgo, resiliencia, legibilidad y fiabilidad, aprobada y confirmada (`review-d330dcc9866ed2c1`). Ocho observaciones, ninguna bloquea. Se corrigen los comentarios, la condición difícil de leer y el control de la prueba de Railway. Se dejan: la dirección del dueño en los servicios (D-178); un «ya pasó» que se pierde si el `worker` se apaga justo ahí, ahora escrito en el código; y no probar una lectura colgada de punta a punta, porque el límite ya tiene su prueba.
- **L13.** Verificación independiente, por tocar el despliegue y una migración: S1, S2, S4 y S5 cumplidos; S3, a medias. Corregido:
  - Recuperación: renombrar la base dejaba un plan que borraba la que se quería conservar. Ahora se cambia en `.railway/railway.ts`, por entorno, y se evaluó con el paquete. También limpia los turnos pendientes, y ese SQL se corrió en un Postgres.
  - La guía: copia de los secretos, qué se puede comprobar antes del alta en Meta, qué hacer si falla el paso previo y las 120 horas para volver atrás.
  - El control de la imagen sigue el orden de la guía: migrar y después dar la clave al rol.
  - Se deja, anotado en D-175: una falsa alarma de latencia si una persona devuelve sin escribir varias conversaciones viejas.
- **L14.** RDD de `7ac5afe` a `334bc05`, riesgo alto (guion de shell): resiliencia, legibilidad y fiabilidad, aprobada y confirmada (`review-0b6ef9e8cdebb194`). Cuatro observaciones, corregidas en `01e56ff`: los nombres fijos de las bases no servían la segunda vez, un comentario confuso, un commit sin citar y la dirección de la base sin prueba. El verificador repasó sus fallas: las siete corregidas, y señaló el mismo problema de los nombres.
- **L15.** RDD de `334bc05` a `01e56ff`, riesgo medio: legibilidad y fiabilidad, aprobada y confirmada (`review-5cc6f31ad46d908b`). Cuatro observaciones: la frase ambigua del ensayo, dicha dos veces, se aclara en el cierre; que la prueba lee el texto y no la configuración evaluada se deja, porque el paquete no es dependencia (D-177). Después solo cambian documentos.
- **L16.** Lint, tipos y compilación en verde. 1257 pruebas unitarias, 947 de integración, 51 conversaciones, 54 en navegador, la prueba de carga y el control de la imagen.
- **L17.** Riesgo: punto 5 (imagen, dependencia de producción y despliegue) y punto 1 (migración, que solo agrega índices y funciones). `ALERTS_WEBHOOK_URL` es una variable nueva y obligatoria en producción. Cierre del carril A, 2026-12-29 00:40 UTC.
