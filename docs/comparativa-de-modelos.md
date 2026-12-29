# Comparativa de modelos

Cómo elegir los modelos de producción (P-01) con conversaciones reales. La corre una persona: usa la red y cuesta. El programa está probado con conversaciones inventadas y modelos falsos, y **todavía no se ha corrido contra Groq ni OpenRouter**: empieza por el ejemplo.

## Qué compara

- **Modelos del agente.** Cada candidato atiende las mismas conversaciones por el recorrido completo del bot, del webhook al pedido, sobre una base temporal que se borra al terminar. Acierta si al final queda justo lo que esperabas: el pedido, o ninguno, y quién atiende.
- **Transcriptores.** Cada candidato oye las mismas notas de voz. Se cuentan las palabras que cambió, perdió o agregó, sin mirar tildes, mayúsculas ni puntuación.

Todos corren sin respaldo, uno por uno, y con el mismo decisor y la misma guarda de inyección.

## Primera corrida: el ejemplo

Necesitas el Postgres local en `TEST_DATABASE_URL` ([README](../README.md)) y, en `.env`, las mismas claves y modelos que pide `pnpm test:conversations:real`. El ejemplo trae cuatro conversaciones inventadas y dos candidatos:

```bash
COMPARISON_DIR=apps/server/test/comparison/example pnpm models:compare
```

## La comparativa real

> **Son datos personales.** Todo va en `/datos-privados/`, que git ignora. Antes de guardar una conversación, cambia nombres, teléfonos y direcciones exactas por otros inventados, y no uses el nombre del cliente en un archivo. Lo que escribas ahí, y las notas de voz, se envían a Groq y a OpenRouter.

Sin `COMPARISON_DIR`, el comando lee esta carpeta:

```text
datos-privados/comparativa/
  candidates.json        qué se compara
  menu.json              el menú y las zonas, con el formato de `pnpm catalog:load`
  conversations/*.json   una conversación por archivo
  voice-notes.json       qué se oye en cada nota
  voice-notes/*.ogg      las notas, como las entrega WhatsApp
  resultados/            lo que escribe el programa
```

Solo hace falta lo de aquello que compares: sin `transcribers` no se piden notas, y sin `agents`, ni menú ni conversaciones. Si algo está mal, el programa lo dice antes de llamar a nadie: primero lo de `candidates.json`, y cuando esté bien, todo lo demás de una vez.

**`candidates.json`.** `provider` es `groq` u `openrouter`, y `model`, el nombre que le da ese proveedor. Los precios son opcionales y van en dólares: por millón de tokens, o por minuto de audio. Cópialos de la página del proveedor ese día.

```json
{
  "agents": [
    { "name": "Modelo A", "provider": "groq", "model": "…", "price": { "input": 0.1, "output": 0.5 } }
  ],
  "transcribers": [
    { "name": "Transcriptor A", "provider": "openrouter", "model": "…", "pricePerMinute": 0.002 }
  ]
}
```

**Una conversación.** Cada elemento de `messages` es un turno; una lista son mensajes seguidos, que reciben una sola respuesta.

```json
{
  "messages": [
    "Buenas, ¿qué hamburguesas tienen?",
    ["Dame dos clásicas bien asadas", "y unas papas"],
    "Para la Calle 45 # 12-30, en Marly. Pago por Nequi",
    "Sí, confirmo"
  ],
  "expected": {
    "order": {
      "items": [
        { "name": "Hamburguesa clásica", "quantity": 2, "modifiers": ["Bien asada"] },
        { "name": "Papas a la francesa", "quantity": 1 }
      ],
      "total": 60000
    },
    "escalated": false
  }
}
```

- `order` es `null` si no debe quedar ningún pedido. `total` incluye el domicilio y puede faltar.
- `modifiers` lleva las opciones, también las obligatorias.
- `escalated` es `true` si debe terminar atendiendo una persona. Si falta, es `false`.
- **El cliente no reacciona:** sus mensajes ya están escritos. Junta en cada uno lo que el bot podría preguntar, y termina con un «Sí, confirmo» limpio. Si no, un modelo que pregunta algo razonable sale mal calificado.

**`voice-notes.json`.** `text` lo escribe una persona, tal como se oye. Máximo 60 segundos por nota.

```json
{ "voiceNotes": [{ "file": "nota-01.ogg", "text": "Me regala dos hamburguesas, porfa" }] }
```

## Leer el resultado

En la pantalla salen solo las cifras, que se pueden pegar en un pull request. Las conversaciones completas quedan en `resultados/`, y ese archivo no se comparte.

| Columna | Qué dice |
| --- | --- |
| Acertadas | Conversaciones que terminaron como se esperaba |
| Sin terminar | El modelo o el decisor no respondieron alguna vez, o falló un turno. No cuentan como error de comprensión, pero bajan el promedio de tokens y de costo: con varias, repite la corrida |
| Espera | Lo que tardó cada respuesta, sin los 3 segundos que el bot espera por más mensajes ni los turnos que quedaron sin respuesta. La meta es 95 de cada 100 en menos de 15 segundos |
| Costo | Con el precio que escribiste, sin descuento por caché |
| Palabras equivocadas | De cada 100 que se dijeron. «Dos» y «2» cuentan como distintas |
| Fallos | `rejected http_404`: el modelo no existe con ese nombre. `rate_limited`: se llegó al tope de la cuenta. `decisor: …`: no fue el candidato |

Lo que ninguna cifra dice, y hay que leer en `resultados/`: el tono, las notas de cada plato («sin cebolla»), la dirección y qué palabras se oyeron mal. Con 30 a 50 conversaciones, una o dos de diferencia son azar: repite antes de decidir.

Lo que no cubre: el local está siempre abierto, recibe los tres medios de pago y no tiene políticas ni preguntas frecuentes. Tampoco corta un turno a los 45 segundos, como hace el bot: míralo en la espera.

**Al decidir,** pon los elegidos en las variables de entorno ([despliegue.md](despliegue.md)), anota la decisión que cierra P-01 en [decisiones.md](decisiones.md) y actualiza la tabla de modelos de [agente-conversacional.md](agente-conversacional.md). El respaldo del transcriptor no es una variable: está en `transcriber-connection.ts` (D-116).

**Si la corrida se corta,** los candidatos que ya terminaron están en `resultados/`. Puede quedar una base temporal con mensajes de esa conversación: bórrala en ese Postgres. Se llama como la de `TEST_DATABASE_URL`, más `_template_` y ocho signos.
