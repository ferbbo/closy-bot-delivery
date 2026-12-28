# M4.4 · Conversación completa

Objetivo: que el agente real atienda el turno, y demostrar el flujo del webhook a la respuesta en el outbox, con pedido y comanda.
Rama `claude/m4-4-conversacion-completa` · Entrega `single-pr` · Pruebas: `pnpm test`, `pnpm test:integration` y `pnpm test:conversations`

## Specs

Contrato interno, copiado literalmente de `docs/plan.md`, `docs/producto.md`, `docs/pruebas.md` y el contrato del lote 3:

- **S1.** «El agente real dentro del turno, en lugar de la versión falsa». Del contrato: «Reemplaza las versiones falsas en `agent.module.ts` y borra las que ocupan el lugar en producción».
- **S2.** «Serie de conversaciones con los casos de ataque, los bordes y el escalamiento, incluida la devolución de D-93». «Los casos son las dos tablas de agente-conversacional.md, ataques y bordes, más las situaciones de escalamiento de producto.md. Cada uno declara el estado inicial, los mensajes y lo que se verifica». «Se verifica el efecto: herramientas llamadas, carrito, pedido, modo de la conversación y cantidad de mensajes». «No se compara el texto literal de la respuesta». «Con modelo falso en cada cambio; con el modelo real antes de cada despliegue».
- **S3.** «Recorrido completo: del webhook a la respuesta en el outbox, con pedido y comanda».
- **S4.** F-01: «Ningún precio ni producto sale del modelo: todos vienen de una consulta a la base de datos».
- **S5.** F-08: «El bot pasa la conversación al encargado y deja de responder». T-26: «Con una persona al mando el bot no responde; al devolverla, retoma con el carrito intacto».
- **S6.** F-18: «Un reintento de Meta no genera dos respuestas ni dos pedidos, aunque el worker se caiga a mitad del turno». T-01: «El mismo webhook entregado dos veces, también en paralelo, deja un mensaje y una respuesta».

Archivos: `agent.module.ts`, `test/conversations/`, `package.json` y lo que haga falta para juntarlas. Decisiones: D-130 a D-132.

## Tasks

Ruta: en línea, sin motivo para delegar la escritura. Riesgo: punto 5 (un paso nuevo en la CI), que pide un verificador independiente al final.

- [x] **T1** (S1): el agente real en `AgentModule`, y las marcas del cliente en un solo archivo.
- [x] **T2** (S2, S4, S5): serie de conversaciones, con guion y con los modelos de `.env`.
- [x] **T3** (S3, S5, S6): recorrido completo, T-01 y T-26, en `test/integration/whole-path.test.ts`.
- [x] **T4**: comandos, CI, documentos, decisiones y casillas.

## Log

### L1 · La funcionalidad en el plan

| M4.4 | `m4-4-conversacion-completa` | Secuencial | M2.1, M2.2, M4.2, M4.3 | Sí |

**M4.4 · Conversación completa**

- [ ] El agente real dentro del turno, en lugar de la versión falsa
- [ ] Serie de conversaciones con los casos de ataque, los bordes y el escalamiento, incluida la devolución de D-93
- [ ] Recorrido completo: del webhook a la respuesta en el outbox, con pedido y comanda

**Cubre** F-01, F-08, F-18. **Pruebas** T-01 completa, T-26.

### L2 · 2026-12-28T00:07Z

Carril A toma la funcionalidad.

### L3 · Cómo se construyó

- Commits: T1 en `cc83283`; T2 y T3 en `2b18c3d` y `54822ae`; T4 en `76df5d9`.
- RED observado en el agente real de `AgentModule`, en el «$0» de un carrito vacío y en el de una adición opcional. El resto de la serie describe algo que ya funcionaba: se comprobó rompiendo 15 líneas del código, y las 15 hicieron fallar alguna prueba.
- La serie con los modelos reales **no se ha corrido**: este entorno no tiene sus claves. El comando se probó contra un proveedor simulado, y sin claves falla y dice cuáles faltan.

### L4 · Verificador independiente, por el punto 5

Sobre `76df5d9` encontró dos defectos que bloquean, corregidos en `54822ae` y cerrados en la segunda comprobación:

- La prueba de T-14 no dependía de la zona: pasaba aunque se quitara la cobertura. El producto estaba bien.
- El mínimo de una adición opcional (`min: 0`) también autorizaba «te la dejo en $0». D-132 cubre los dos casos.

También se corrigieron: el error que confundía una variable inválida con una clave que falta, el clasificador real que podía cortar un turno de preparación, el nombre del cliente sin comprobar y dos frases de los documentos. Se agregó la caída del worker a mitad del turno (T-05) con el agente real.

Quedan sin cambio:

- Una foto y un «sí» en el mismo turno: el pedido se crea, pero el cliente no lee que la foto no se guardó.
- Si un turno cancela un pedido y además pasa a una persona, el cliente no lee que se canceló (ya anotado en M4.3).
- La guarda de salida deja pasar un trozo corto de las instrucciones, si no trae cifras. No llevan secretos ni datos del restaurante.
- «El término medio vale $0 adicional» se corrige una vez: ninguna herramienta escribe ese cero.

### L5 · RDD

| Tramo | Riesgo | Revisión | Resultado |
| --- | --- | --- | --- |
| `main` a `6259ce1` (todos los commits de trabajo) | Alto, por el paso nuevo de la CI | `review-d539e4e856247145`, las cuatro lentes | Aprobada y confirmada, 6 observaciones sin bloqueo |
| Cierre, solo documentos | Pasivo | No necesita | |

Los commits de trabajo se evaluaron como un solo tramo, no uno por uno. Quedan sin cambio, todas de las pruebas:

- `whole-path.test.ts` repite la espera de 3 s en vez de usar `PAUSE_MS`, y toma `Stage` y `Customer` de la carpeta de conversaciones.
- `CONVERSATIONS_MODEL` se lee en dos sitios.
- `itemAtStart`, en `ordering.test.ts`, busca el plato con una expresión sobre el texto del pedido al modelo.
- El carrito vacío sin subtotal solo tiene prueba dentro de una conversación.
- Si `Stage.open` falla a mitad de camino, deja abiertas la base y la API.

### L6 · Controles

Sobre `6259ce1`: `pnpm lint`, `typecheck` y `build` pasan. `pnpm test`: 1.143. `pnpm test:integration`: 810. `pnpm test:conversations`: 51. Riesgo: punto 5 (un paso nuevo en la CI).
