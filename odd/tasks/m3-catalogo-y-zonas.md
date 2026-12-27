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

Ruta: todas en línea, sin motivo para delegar. Riesgo: punto 1 (la carga cambia datos guardados y borra variantes) y punto 4 (dos cargas a la vez).

- [x] **T1** (S1 a S4, S6 a S9): `PostgresCatalog` y sus reglas de menú, búsqueda, zonas y horario. RED: cuatro suites sin sus módulos. GREEN: la serie del contrato y pruebas propias contra Postgres. Commit `10bd095`.
- [x] **T2** (S5, S9): formato del archivo, carga y comando. RED: tres suites sin sus módulos. GREEN: 32 pruebas unitarias y 17 contra Postgres, con el comando compilado. Documentos, decisiones y casillas en el mismo commit: `a4d5129`, con un tipo corregido en `e9b21dc`.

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
- **L3.** De Closy se portaron la búsqueda, las zonas y el horario (rama `feat/delivery-agent`, commit `5bae67b`), con sus casos. Diferencias: la búsqueda no decide entre uno, varios o ninguno (D-58), una dirección con barrios de dos zonas pide el barrio en vez de tomar la primera, y una ventana que abre y cierra a la misma hora dura todo el día, como pide el contrato.
- **L4.** El horario no lo carga este script: el plan pide «menú y zonas», y `closy_app` no puede cambiar `restaurants`. Queda para el alta del restaurante (M10.3).
- **L5.** Hallazgo: JSON lee `22.000` como 22, así que un menú escrito con puntos de miles cobraría $22. El archivo lo rechaza (D-57).
- **L6.** Límite conocido: sin una columna para «retirado», un plato que sale del menú se ve como agotado (D-55).
- **L7.** Verificador independiente sobre `e9b21dc`: S2, S3, S4, S7 y S9 pasan; el horario coincide en 120.000 casos con `Intl`, y 60 rondas de cuatro cargas a la vez no dejan duplicados. Encontró cuatro bloqueos, cada uno reproducido como prueba en rojo antes de corregirlo:
  - Un menú leído durante una carga mezclaba precios viejos y nuevos, porque Prisma lee cada tabla en su propia consulta. Ahora es una sola.
  - «postre» no encontraba «Postres», ni «cafés» «Café».
  - Cambiar el nombre de un grupo o la categoría de un plato volvía a poner a la venta lo agotado, sin decirlo.
  - Un archivo en Latin-1 se cargaba con las tildes dañadas.
- **L8.** Del mismo informe se corrigieron tres menores: `500.000` se aceptaba como $500, los fallos de la base mostraban la traza de Prisma y el aviso de agotados culpaba al encargado de lo que retiró la carga. Quedan abiertos dos: `setProductAvailability` con un id que no es UUID lanza un error en vez de `found: false` (quien lo reciba del panel lo valida en la frontera), y «hamburguesa sin cebolla» encuentra la hamburguesa con cebolla (la búsqueda no entiende negaciones; el agente lee la descripción).
- **L9.** Recomprobación sobre `a073ca3`: los cuatro bloqueos y `500.000` quedan corregidos. Encontró un defecto nuevo, de esa misma corrección: si dos categorías con un plato homónimo cambian de nombre a la vez, los platos podían intercambiar identificador. Ahora el nombre solo decide si es único en los dos lados; si no, los platos entran como nuevos y el comando avisa que había uno agotado con ese nombre. Dos pruebas en rojo primero, para platos y para adiciones. El límite de una recomprobación ya se usó: esta corrección la respaldan sus pruebas y la revisión RDD.
- **L10.** RDD. `10bd095`: medio, bajo el presupuesto, quedó pendiente. `a4d5129`, `e9b21dc`, `a073ca3`, `2ac2379` y `a247a86`: el tramo completo desde `main` se evaluó alto (punto 1). Se revisó junto: `review-e47fd65def802d0c`, con los revisores de riesgo, resiliencia y fiabilidad. Aprobada y confirmada, con 2 observaciones sin bloqueo. Revisado hasta `a247a86`. Después solo cambia este documento.
  - El rechazo de `22.000` depende de que `JSON.parse` entregue el texto original, algo que Node trae desde la 21. `package.json` ya exige la 22.18, y las pruebas lo demuestran en la CI.
  - Si cerrar la conexión fallara después de cargar, el comando mostraría un error aunque la carga quedó hecha. Repetirla no cambia nada.
- **L11.** Cierre sobre `a247a86`, con `main` al día: lint, tipos y compilación pasan; 364 pruebas unitarias y 235 de integración. La CI y la fusión se ven en el pull request.
