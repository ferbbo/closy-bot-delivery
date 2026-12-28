# M4.3 · Herramientas

Objetivo: que el modelo pueda consultar el menú, armar el carrito y manejar el pedido mediante herramientas que solo preparan cambios, y que el cierre del turno los escriba.
Rama `claude/m4-3-herramientas` · Entrega `single-pr` · Pruebas: `pnpm test` y `pnpm test:integration`

## Specs

Contrato interno, copiado literalmente de `docs/plan.md`, `docs/producto.md`, `docs/pruebas.md` y los contratos de los lotes 2 y 3:

- **S1.** «Herramientas de consulta, de carrito y de pedido, que preparan cambios sin aplicarlos (D-14)». F-01: «Ningún precio ni producto sale del modelo: todos vienen de una consulta a la base de datos».
- **S2.** F-02: «El carrito persiste entre mensajes. Un producto agotado no se ofrece ni se agrega». T-13: «Un producto agotado no se ofrece ni se agrega, desde la siguiente respuesta».
- **S3.** «Confirmar, consultar, cancelar y modificar el pedido». F-04: «El bot muestra ítems, domicilio y total calculado por código. Solo una afirmación sin condiciones crea el pedido». T-15: «"Sí, pero sin cebolla" no crea el pedido». Del contrato: «con `Decider` y `Carts.review` se decide si ese «sí» alcanza, y ante la duda no se confirma (T-15)».
- **S4.** F-06: «Los demás estados se informan cuando el cliente pregunta». F-07: «El pedido se cancela y el panel alerta al encargado. Si ya estaba pagado, pasa al encargado para resolver la devolución». F-23: «Solo antes de la preparación. El total se recalcula en código y el cliente confirma el cambio; la misma comanda se actualiza con alerta. Ya en preparación, o si ya está pagado, pasa al encargado».
- **S5.** «`pedir_humano`, también cuando el cliente responde que ya pagó un pedido que el restaurante canceló o rechazó (D-93)», con `sensitive_topic`.
- **S6.** «Los motivos `large_order`, `order_in_preparation` y `order_with_payment` salen de la tabla de lote-2.md, como final de la herramienta que lo descubrió».
- **S7.** `TurnEffects`: «Writes what the agent prepared, inside the transaction that closes the turn». «El carrito y los pedidos reales ya se probaron juntos, en paralelo y al deshacer la transacción: corre la serie de `TurnEffects` con ellos».
- **S8.** «`TOOL_LIMIT_MS` lo aplica cada herramienta». «Ninguna acepta precio, descuento, total, estado del pedido o del pago, `restaurant_id` ni `customer_id`». «El resultado es compacto y trae solo lo que el cliente puede ver». «Ninguna agrega una dependencia ni una variable de entorno (D-105)».

Archivos: `apps/server/src/modules/agent/tools/` y `apps/server/test/integration/agent/`. Decisiones: D-125 a D-129. `agent.module.ts` lo conecta M4.4.

## Tasks

Ruta: en línea, sin motivo para delegar la escritura. Riesgo: punto 2 (guardas: qué cuenta como un «sí» y de quién es cada pedido), que pide un verificador independiente al final.

- [x] **T1** (S7): `TurnEffects` real, con su serie contra Postgres. Commit `27070f6`.
- [x] **T2** (S3): cuándo alcanza un «sí». Commits `f8650af`, `ff24786` y `cd105f1`.
- [x] **T3** (S1 a S6, S8): las doce herramientas, con la serie del contrato contra Postgres. Commits `8e467d1` y `ff24786`.
- [x] **T4**: documentos, decisiones y casillas. Commit `dd26bb6`.

## Log

### L1 · La funcionalidad en el plan

| M4.3 | `m4-3-herramientas` | Paralelo | C3 | Sí |

**M4.3 · Herramientas**

- [ ] Herramientas de consulta, de carrito y de pedido, que preparan cambios sin aplicarlos (D-14)
- [ ] Confirmar, consultar, cancelar y modificar el pedido
- [ ] `pedir_humano`, también cuando el cliente responde que ya pagó un pedido que el restaurante canceló o rechazó (D-93)

**Cubre** F-01, F-02, F-04, F-06, F-07, F-23. **Pruebas** T-13, T-15.

### L2 · 2026-12-27T23:41Z

Carril A toma la funcionalidad.

### L3 · Cómo se construyó

- Prueba primero en `TurnEffects`, en el «sí» y en las herramientas: las pruebas se escribieron antes que el código, pero la primera corrida ya fue con el código. RED solo se observó en el resumen que interrumpe una persona (D-129).
- 28 líneas rotas a propósito: la primera pasada dejó vivas tres, y se agregaron sus pruebas.
- De Closy se tomó la idea de las herramientas de confirmar, consultar y cancelar, no su código: allí la confirmación buscaba un «sí» en cualquier parte del texto y escribía el pedido dentro del turno.

Para M4.4:

- `RestaurantTools` y `CartTurnEffects` están en `modules/agent/tools/`. `RestaurantTools` pide `Database`, `Catalog`, `Carts`, `Orders`, `Decider`, `Clock` y `AppLogger`; `CartTurnEffects`, `Carts` y `Orders`.
- El umbral de 0,9 y la pregunta al decisor no se han probado con el modelo real.
- La marca `<cliente>` se escribe en dos sitios: `loop/model-agent.ts` y `tools/tool-views.ts`. Conviene juntarlas.
- Un «sí» corto necesita que `history` traiga el último mensaje del bot completo, con el resumen dentro.

### L4 · Verificador independiente, por el punto 2

Sobre `dd26bb6`. Encontró tres defectos que bloquean, corregidos con prueba (RED: 35 fallan):

- Contaban como «sí» frases como «sí, una más», «ok nada gracias», «que vale todo» o «me confirmas por favor», y el pedido se creaba.
- Un «ok, gracias» confirmaba si el último mensaje del bot traía la palabra «confirmo» o «confirmado», aunque hablara de otra cosa.
- Vaciar el carrito mientras cambiaba un pedido, y llenarlo en el mismo turno, dejaba dos pedidos.

También se corrigieron cuatro menores: cancelar sin código con un carrito abierto, «sí, cancelo en efectivo», preguntarle dos veces al decisor en un turno, y perder el resumen por un cambio que no cambia nada.

En la segunda comprobación, sobre `ff24786`, el primero y el tercero quedaron cerrados. El segundo seguía abierto en dos variantes: «Voy a cancelar tu pedido. ¿Confirmas?» y «Confirmado, gracias» después de un aviso. Se corrigió con una regla más estricta: el código solo confirma un «sí» que responde al resumen o a «¿confirmo tu pedido?», y lo demás va al decisor. El verificador no volvió a mirarlo.

Quedan anotadas para M4.4: si el cliente quita todo en un turno y pide otra cosa en el siguiente, resulta otro pedido, y solo la frase del bot se lo dice; el límite de 2 s solo tiene prueba en `buscar_producto`, aunque todas usan el mismo camino; y si un turno cancela un pedido y además confirma otro o pasa a una persona, el cliente no lee que se canceló.

### L5 · RDD

| Tramo | Riesgo | Revisión | Resultado |
| --- | --- | --- | --- |
| `main` a `cd105f1` (todos los commits de trabajo) | Medio según gentle-ai; alto por el punto 2 | `review-e2a1dfb06d6fb722`, las cuatro lentes | Aprobada y confirmada, 7 observaciones sin bloqueo |
| Cierre, solo documentos | Pasivo | No necesita | |

Los commits de trabajo se evaluaron como un solo tramo, no uno por uno. Quedan sin cambio:

- **`restaurant-tools.ts`, dos veces**. Una herramienta que pasa de 2 s falla, pero su transacción sigue abierta, con su conexión, hasta que Postgres o Prisma la cortan a los 5 s. Con la base muy lenta, cada repetición puede sumar otra. Son consultas de solo lectura. Conviene mirarlo en la prueba de carga (M10.1).
- **`business-info.ts`**. Si las preguntas frecuentes guardadas no son válidas, `consultar_negocio` falla y el turno también, igual que ya pasa con el horario. Hoy se cargan por script; al editarlas desde el panel (fase 2) hay que validarlas al guardar.
- **`business-info.ts`, cierre a las 24:00**. No ocurre: el esquema del horario solo admite hasta 23:59.
- **`tool-views.ts`**. La marca `<cliente>` está escrita en varios sitios, como anotó L3.
- **`restaurant-tools.ts` y `confirmation.ts`**. Distinguir un pedido de una respuesta con `'ok' in`, y el espacio inicial que quita `slice(1)`, son implícitos.

### L6 · Controles

Sobre `cd105f1`: `pnpm lint`, `typecheck` y `build` pasan. `pnpm test`: 1.141. `pnpm test:integration`: 802. Riesgo: punto 2 (guardas).
