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

- [x] **T1** (S1, S4, S8): modelo, decisor y guarda de inyección por HTTP, con su respaldo. Commit `e4604c6`.
- [x] **T2** (S3, S5, S6): guarda de salida. Commits `05d6775` y `3ad82ac`.
- [x] **T3** (S2, S4, S6, S7): bucle del agente e instrucciones. Commit `f182ce3`.
- [x] **T4**: documentos, decisiones y casillas. Commit `2bb3a33`.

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

### L3 · Cómo se construyó

- Prueba primero en la guarda de salida, el bucle y las correcciones: RED con la suite sin el código, y 37 pruebas en rojo antes de corregir lo del verificador. En los proveedores de T1 no hubo RED: el código y sus pruebas se escribieron juntos.
- 32 líneas rotas a propósito: la primera pasada dejó vivas dos, y se agregaron sus pruebas.
- Se leyó la documentación actual de Groq y OpenRouter. Ninguna prueba llama a los proveedores: falta comprobarlo con una clave real, antes del piloto. Lo que más conviene mirar es la respuesta de Llama Prompt Guard, que Groq no documenta (D-122), y que quede algún proveedor en OpenRouter con `data_collection: deny` (D-121).
- La documentación del proveedor muestra que gpt-oss gasta en razonar del mismo tope de tokens. Con los 300 de `MODEL_OUTPUT_TOKENS` podía quedarse sin respuesta: de ahí D-120.

Para quien sigue:

- **M4.3.** Lo que devuelve una herramienta autoriza a decir sus cifras y enlaces, también si vienen de una nota del cliente. Conviene no repetir en `content` más texto suyo que el necesario. `TOOL_LIMIT_MS` lo aplica cada herramienta: el bucle solo revisa, entre una y otra, que al turno le quede tiempo.
- **M4.4.** `ModelAgent` está en `modules/agent/loop/model-agent.ts`, y pide `LanguageModel`, `AgentTools` y `AppLogger`. Una cantidad que solo dijo el cliente («¿quieres 2 hamburguesas?») se corrige antes de salir: si en las conversaciones pasa mucho, se ajustan las instrucciones.
- Si las notas de voz consumen el turno, el agente devuelve `failed` y la conversación pasa a una persona (D-106), como anotó M2.2.

### L4 · Verificador independiente, por el punto 2

Sobre `2bb3a33`. El bucle, el resumen y el respaldo aguantaron 20.000 recorridos al azar y servidores que cuelgan, gotean o responden basura. La guarda de salida no. Encontró cuatro defectos, corregidos en `3ad82ac` con prueba (RED: 37 fallan):

- Pasaban cantidades en palabras («8 mil quinientos», «a las nueve», «treinta min») y dominios como `pagos.me` o `evil.ru`.
- Rechazaba respuestas correctas: «de 12 m. a 10 p. m.», «desde las 12 hasta las 10», un enlace entre comillas o un teléfono con `+57`.
- El reintento al primer proveedor podía gastar el tiempo del respaldo cuando al turno le quedaba menos de un segundo.

En la segunda comprobación los cuatro quedaron cerrados, pero la corrección traía tres regresiones: horas de más de 24, «28 mil y una gaseosa» y «entre las dos». Se corrigieron después con prueba (RED: 12 fallan); el verificador no las volvió a mirar.

Quedan anotadas: la guarda no ve «un par de horas», «son siete» ni un dominio con mayúsculas mezcladas (`Evil.Pe`), y todavía rechaza «de doce a diez» en palabras. Un cliente puede escribir su marca con el signo `＜` de ancho completo, que no se cambia.

### L5 · RDD

| Tramo | Riesgo | Revisión | Resultado |
| --- | --- | --- | --- |
| `e4604c6`, proveedores | Medio | Pendiente en el tramo | La cubre la fila siguiente |
| `main` a `b26c0c6` (todos los commits de trabajo) | Medio según gentle-ai; alto por el punto 2 | `review-9c37efbccbba4259`, las cuatro lentes | Aprobada y confirmada, 11 observaciones sin bloqueo |
| Cierre, solo documentos | Pasivo | No necesita | |

Los demás commits de trabajo se evaluaron como un solo tramo, no uno por uno. gentle-ai entrega de cada observación su nombre y su lugar, no el texto. Quedan sin cambio:

- **`model-backup.ts`**. Un turno al que le queda un segundo puede cortar al primer proveedor antes de tiempo, y ese corte lo pone a descansar 30 s para todos. Cuesta ir primero al respaldo durante ese rato. El nombre `groq` del clasificador está escrito ahí y no en la conexión, y `FIRST_SHARE` sirve para dos cosas.
- **`grounding.ts`**. Una hora sin mitad del día también pasa si coincide con un número suelto, y un grupo de cifras pasa si cada parte está en alguna herramienta. Además, el dominio con mayúsculas mezcladas de L4 y cómo se arma la lista de horas.
- **`http-language-model.ts`**. El corte por la última frase cuando se acaban los tokens, y el nombre de la variable `reasons`.
- **`http-injection-guard.ts`**. Un texto vacío también se envía. No ocurre hoy: el turno no llega ahí sin texto.
- **`model-agent.ts`**. El signo `＜` de ancho completo, ya anotado en L4.

### L6 · Controles

Sobre `b26c0c6`: `pnpm lint`, `typecheck` y `build` pasan. `pnpm test`: 1.044. `pnpm test:integration`: 706. Riesgo: punto 2 (guardas).
