# M7 · Comanda

Objetivo: publicar y actualizar la comanda del pedido en Postgres, dentro de la transacción de quien cambia el pedido.
Rama: `claude/m7-comanda`. Entrega: `single-pr`. Pruebas: Jest (`pnpm test`, `pnpm test:integration`).

## Specs

Contrato interno, copiado literalmente de `docs/plan.md`, `docs/producto.md`, `AGENTS.md` y `docs/contratos/lote-1.md`:

- **S1.** «Destino de comanda intercambiable, con el panel como único destino»
- **S2.** «Servicio para publicar y actualizar la comanda dentro de la transacción que recibe»
- **S3.** «Una segunda publicación del mismo pedido y destino no crea otra comanda. M6.1 la llama y completa T-18 y T-22.»
- **S4.** F-09: «Recibir la comanda». «Aparece en vivo con alerta sonora al confirmarse el pedido, una sola vez, con ítems, notas, dirección, total y medio de pago. Una modificación actualiza esa misma comanda, con alerta». Aquí, solo la parte del servidor.
- **S5.** Del contrato: «El contrato pide un pedido sin ella. El panel lee el contenido del pedido: al actualizar, lo que cambia en la comanda es su fecha, y esa prueba es de M7.»

M7 no tiene `T-xx` propias: T-18 y T-22 se completan en M6.1.

Archivos: `src/modules/kitchen/` y `test/integration/kitchen/`, sin tocar `kitchen.ts` ni `fake-kitchen.ts`. Decisiones: D-60 a D-64.

## Tasks

Ruta: en línea, sin motivo para delegar. Riesgo: punto 4 (dos publicaciones a la vez).

- [x] **T1** (S1 a S5): `PostgresKitchen`, el destino y su conexión en `KitchenModule`. RED: la suite sin sus módulos. GREEN: las 5 pruebas del contrato y 11 propias contra Postgres. Documentos, decisiones y casillas en el mismo commit.

## Log

- **L1** (2026-12-27). Fila del lote 1 en `docs/plan.md`, literal:

  > | ID | Nombre | Modo | Depende de | Integración |
  > | --- | --- | --- | --- | --- |
  > | M7 | `m7-comanda` | Paralelo | C1 | Sí |

  Sección, literal:

  > ### M7 · Comanda
  >
  > - [ ] Destino de comanda intercambiable, con el panel como único destino
  > - [ ] Servicio para publicar y actualizar la comanda dentro de la transacción que recibe
  >
  > **Cubre** F-09 en el servidor. Una segunda publicación del mismo pedido y destino no crea otra comanda. M6.1 la llama y completa T-18 y T-22.

- **L2.** Carril A toma la funcionalidad, 2026-12-27 06:07 UTC.
- **L3.** De Closy (rama `feat/delivery-agent`) se trae la idea del puerto: un destino que recibe la comanda completa. No se trae el formato de texto, porque era para WhatsApp y el panel arma su propia vista. Tampoco que un destino que falla se ignore: allí la comanda ya había salido por otro lado; aquí es la única, así que el fallo deshace la transición (D-60).
- **L4.** El ejemplo del contrato escribe `new PostgresKitchen(alerts)`. La implementación recibe el destino y el reloj: `new PostgresKitchen(new PanelDestination(alerts), clock)`. Los contratos y sus series no cambian.
- **L5.** Verificador independiente sobre `3d20897`: S1 a S5 pasan, sin bloqueos. Con 40 rondas de 16 publicaciones a la vez y deshechos al azar, siempre queda una comanda y un aviso. Encontró un hueco en las pruebas: una versión que atrapara la violación de la clave desharía en silencio el cambio del pedido, y las 16 pruebas pasaban igual. Se agregó la que faltaba. Sus dos advertencias son para lotes siguientes: marcar como vista (C4, en D-61) y el orden de escritura (C2 y M6.1, en D-62).
