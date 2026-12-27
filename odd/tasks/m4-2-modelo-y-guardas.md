# M4.2 · Modelo y guardas

Objetivo: que el agente responda un turno con un modelo real, su respaldo, un bucle de herramientas con topes y una guarda de salida que no deja pasar cifras ni enlaces inventados.
Rama `claude/m4-2-modelo-y-guardas` · Entrega `single-pr` · Pruebas: `pnpm test`

## Specs

Contrato interno, copiado literalmente de `docs/plan.md`, `docs/producto.md`, `docs/pruebas.md` y `docs/contratos/lote-3.md`:

- **S1.** «Interfaces de modelo, decisor y guarda de inyección, con sus proveedores y el cambio al respaldo»
- **S2.** «Bucle de herramientas con topes»
- **S3.** «Guarda de salida»
- **S4.** F-27: «Tras tres fallos del turno, o si el proveedor de IA y su respaldo no responden, la conversación pasa al panel y el cliente recibe un único aviso. Si el worker cae, otra instancia retoma en un minuto». T-09: «Si el proveedor de IA falla, entra el respaldo; si también falla, escala»
- **S5.** T-12: «Toda cifra de la respuesta viene de una herramienta»
- **S6.** «Las instrucciones no llevan nada que cambie entre turnos: ni menú, ni precios, ni si está abierto. Sí el nombre del restaurante. La guarda de salida acepta cifras y enlaces de `ToolOutcome.content`, de `ToolSession.cart` y de `summary`, y de nada más: tampoco del historial. `stalled` sigue la regla de D-109.»
- **S7.** «**`reply`.** Si `ToolSession.summary` no es `null`, el texto lo lleva completo, una vez y sin cambios. Si no cabe con el texto del modelo, sale solo el resumen. Vale también cuando la guarda de salida reemplaza la respuesta» y «**`confirm` y `escalate`.** Los pide una herramienta. El bucle se detiene ahí: no corre las llamadas que faltan ni vuelve al modelo.»
- **S8.** «Cada `*-connection.ts` es de quien escribe la real: al hacerlo, cambia la prueba que dice «Until M…».» y «**Ninguna agrega una dependencia ni una variable de entorno** (D-105).»

Archivos: `src/modules/agent/loop/`; en `src/platform/ai/`, lo que no es `transcriber*` ni `ai.module.ts`. Decisiones: D-120 a D-124. `agent.module.ts` lo conecta M4.4.

## Tasks

Ruta: en línea, sin motivo para delegar la escritura. Riesgo: punto 2 (guardas), que pide un verificador independiente al final.

- [ ] **T1** (S1, S4, S8): modelo, decisor y guarda de inyección por HTTP, con su respaldo.
- [ ] **T2** (S3, S5, S6): guarda de salida.
- [ ] **T3** (S2, S4, S6, S7): bucle del agente e instrucciones.
- [ ] **T4**: documentos, decisiones y casillas.

## Log

### L1 · La funcionalidad en el plan

| M4.2 | `m4-2-modelo-y-guardas` | Paralelo | C3 | No |

**M4.2 · Modelo y guardas**

- [ ] Interfaces de modelo, decisor y guarda de inyección, con sus proveedores y el cambio al respaldo
- [ ] Bucle de herramientas con topes
- [ ] Guarda de salida

**Cubre** F-27. **Pruebas** T-09, T-12.

### L2 · 2026-12-27T22:07Z

Carril A toma la funcionalidad.
