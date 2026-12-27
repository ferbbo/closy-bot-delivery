# M5 · Carrito y checkout

Objetivo: guardar en Postgres el pedido que se está armando, resumirlo por código y confirmarlo solo si el cliente leyó ese resumen.
Rama: `claude/m5-carrito-y-checkout`. Entrega: `single-pr`. Pruebas: Jest (`pnpm test`, `pnpm test:integration`).

## Specs

Contrato interno, copiado literalmente de `docs/plan.md`, `docs/producto.md`, `docs/pruebas.md`, `docs/contratos/lote-2.md` y `docs/decisiones.md`:

- **S1.** «Carrito persistente con variantes, adiciones, notas y topes»
- **S2.** «Dirección, tarifa y medio de pago»
- **S3.** «Resumen armado por código y ligado al carrito»
- **S4.** F-02: «Armar el pedido con varios platos, variantes y adiciones». «El carrito persiste entre mensajes. Un producto agotado no se ofrece ni se agrega»
- **S5.** F-03: «Dar la dirección y recibir la tarifa». «La tarifa es la de la zona configurada. Fuera de cobertura no se crea pedido»
- **S6.** F-04, solo el resumen: «El bot muestra ítems, domicilio y total calculado por código. Solo una afirmación sin condiciones crea el pedido»
- **S7.** T-13: «Un producto agotado no se ofrece ni se agrega, desde la siguiente respuesta»
- **S8.** T-14: «Sin cobertura no se puede crear el pedido»
- **S9.** T-17: «Si el carrito cambia después del resumen, la confirmación no vale»
- **S10.** «Guarda en `carts.items` solo lo elegido, nunca nombres ni precios.»
- **S11.** «Los ítems y las adiciones del resumen van siempre en el mismo orden, o la huella cambia sola.»
- **S12.** «Para dejar abierto un carrito, cierra primero el otro: la base admite uno por conversación.»
- **S13.** «El resumen debe caber en un mensaje aun con el pedido más grande que permiten los topes.»
- **S14.** De `cart.ts`: «Any other outcome than `placed` leaves nothing written»
- **S15.** «La versión falsa ya la pasa; la real la corre contra Postgres, desde `test/integration/<módulo>/`.» Aparte de la serie se prueba «que todo se deshace con la transacción, el texto exacto de los mensajes, los registros y los cruces que solo ocurren con el outbox real».

Archivos: `src/modules/cart/` (sin `cart.ts` ni su versión falsa) y `test/integration/cart/`. Decisiones: D-85 a D-89.

## Tasks

Ruta: en línea, sin motivo para delegar. Riesgo: punto 4 (dos confirmaciones o dos guardados se cruzan sobre la misma fila).

- [x] **T1** (S1 a S15): `PostgresCarts`, conectado al módulo, con su contrato y sus cruces contra Postgres, el resumen y los documentos. RED: las suites sin su módulo. GREEN: 67 pruebas unitarias y 62 de integración del carrito. Commits `b685d88`, `cdfbb9e` y `a27cf0a`.

## Log

- **L1** (2026-12-27). Fila del lote 2 en `docs/plan.md`, literal:

  > | ID | Nombre | Modo | Depende de | Integración |
  > | --- | --- | --- | --- | --- |
  > | M5 | `m5-carrito-y-checkout` | Paralelo | C2 | Sí |

  Sección, literal:

  > ### M5 · Carrito y checkout
  >
  > - [ ] Carrito persistente con variantes, adiciones, notas y topes
  > - [ ] Dirección, tarifa y medio de pago
  > - [ ] Resumen armado por código y ligado al carrito
  >
  > **Cubre** F-02, F-03 y el resumen de F-04. **Pruebas** T-13, T-14, T-17.

- **L2.** Carril A toma la funcionalidad, 2026-12-27 14:07 UTC.
- **L3.** De Closy (`feat/delivery-agent`) se traen el bloque del resumen y su huella con SHA-256, sin las columnas de puntos (D-85), y colapsar los espacios de las notas (D-86). El resto de `cart.service.ts` y `checkout-draft.store.ts` depende de variantes con existencias, vencimiento y metadatos que aquí no existen.
- **L4.** `cart` no puede usar `outbox`, así que no llama a `lockConversation`. Quien cierra el turno ya tiene la conversación (D-71), y `place` bloquea después el carrito y luego el pedido. Dos confirmaciones del mismo carrito esperan en su fila.
- **L5.** `place` bloquea el carrito solo si está abierto y su huella guardada es la que leyó el cliente, y lo cierra al final. Así un pedido bloqueado por la cocina no deja nada escrito (S14), aunque la transacción se confirme.
- **L6.** El RED solo probó que faltaba el módulo, así que se cambiaron 30 líneas una por una, con un control sin cambios. Las pruebas detectaron 27. Las otras tres eran huecos y ya tienen prueba: las notas al actualizar un plato y, dos veces, el orden de las adiciones (S11).
- **L7.** Verificador independiente sobre `cdfbb9e`, con un `Orders` propio que escribe en Postgres: S1 a S15 pasan, sin bloqueantes. Hizo diez confirmaciones a la vez, con un solo pedido, y 45 segundos de guardados y confirmaciones al azar, algunos deshechos: ningún interbloqueo, ningún pedido duplicado ni resumen sin leer. De sus observaciones se corrigieron seis, con prueba donde hay código:
  - `place` decía `already_placed` si se editaba un pedido y se confirmaba en el mismo turno. Ahora dice lo mismo que `review`.
  - Con unos 200 platos distintos, el recorte de los nombres dejaba de acortar.
  - Las marcas que invierten el texto pasaban a las notas y a la dirección.
  - Ninguna prueba notaba que la huella dejara de incluir el pedido que se cambia.
  - Un comentario y D-87 prometían más de lo que hace el código, y faltaba D-85 a D-87 en la lista de autores.

  Quedan para C3, que cierra el turno:
  - **La reserva se comprueba antes de `save` y `place`.** Sin ella, un turno viejo puede confirmar el resumen que el cliente leyó aunque otro turno haya cambiado el carrito después sin mostrar otro, o reabrir un cambio ya confirmado. El contrato no trae la versión del carrito, y comparar lo guardado impediría «déjalo como estaba y confírmalo».
  - Los topes se revisan al cambiar el carrito, no al confirmar: es lo que dice el contrato.
  - Una confirmación que se deshace mientras otra espera debe dejar pasar a la segunda. Con `FakeOrders` no se puede probar en la serie, porque conserva el pedido; el verificador lo comprobó aparte.
- **L8.** RDD. `b685d88`, `cdfbb9e` y `a27cf0a` se evaluaron altos, por el punto 4. Se revisó junto el tramo completo desde `main`: `review-5b2e0e960cab7408`, con los revisores de riesgo, resiliencia y fiabilidad. Aprobada y confirmada, con 4 observaciones sin bloqueo. Revisado hasta `a27cf0a`. Después solo cambia este documento.
  - Un carrito guardado que no se entiende falla en cada turno. Es un error nuestro, y al tercer intento la conversación pasa a una persona (`arquitectura.md`). Quien cambie la forma de `carts.items` debe seguir leyendo la anterior.
  - Un plato que falta en el catálogo también falla: ningún plato se borra (D-55).
  - Con unos 200 platos distintos el resumen no cabe (D-85). Para M10.3: el alta no debe aceptar un tope por pedido mayor que 150.
  - Cambiar un plato hasta dejarlo igual a otro no los une, y cada uno cuenta aparte para el tope por ítem. El contrato solo une al agregar, y el tope del pedido sí los suma.
- **L9.** Cierre sobre `a27cf0a`, con `main` al día: lint, tipos y compilación pasan; 587 pruebas unitarias y 414 de integración. La CI y la fusión se ven en el pull request.
