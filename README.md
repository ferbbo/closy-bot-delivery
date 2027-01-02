# Closy Delivery

Un bot de WhatsApp con IA que toma pedidos a domicilio para restaurantes de comidas rápidas, y el panel web donde los encargados los atienden. El cliente pide por texto o nota de voz, el bot arma el pedido con el menú real y la comanda llega a cocina.

**Estado:** la primera fase está construida: la base, el menú, los pedidos, los pagos, el panel, el bot y lo necesario para salir. Todavía no se ha probado con los servicios reales: ni con los modelos, ni con Meta, ni desplegada. Falta lo que hace una persona, según [docs/plan.md](docs/plan.md).

## Por dónde empezar

| Si quieres… | Lee |
| --- | --- |
| Trabajar con un agente de código | [AGENTS.md](AGENTS.md); Claude Code lo carga desde [CLAUDE.md](CLAUDE.md) |
| Saber qué hace el producto y cómo se acepta | [docs/producto.md](docs/producto.md) |
| Entender procesos, módulos y colas | [docs/arquitectura.md](docs/arquitectura.md) |
| Ver tablas, estados e invariantes | [docs/modelo-de-datos.md](docs/modelo-de-datos.md) |
| Entender el agente, sus herramientas y sus guardas | [docs/agente-conversacional.md](docs/agente-conversacional.md) |
| Saber qué se construye, en qué lote y en qué orden | [docs/plan.md](docs/plan.md) |
| Saber qué se prueba | [docs/pruebas.md](docs/pruebas.md) |
| Desplegar, o recuperarse de un daño | [docs/despliegue.md](docs/despliegue.md) |
| Dar de alta un restaurante en WhatsApp | [docs/alta-en-meta.md](docs/alta-en-meta.md) |
| Comparar modelos antes de elegirlos | [docs/comparativa-de-modelos.md](docs/comparativa-de-modelos.md) |
| Traer código de Closy | [docs/portar-de-closy.md](docs/portar-de-closy.md) |
| Ver qué está decidido y qué falta decidir | [docs/decisiones.md](docs/decisiones.md) |

## Arrancar en local

Necesitas Node 24 (sirve desde la 22.18), pnpm 10 y Docker, para Postgres. En Windows, usa WSL.

```bash
corepack enable          # activa la versión de pnpm del proyecto
pnpm install
cp .env.example .env     # ya trae las direcciones del Postgres local
docker compose up -d --wait
pnpm db:migrate
pnpm db:seed             # dos restaurantes ficticios
pnpm dev
```

Son dos usuarios a propósito. Las migraciones usan `closy`, el dueño de las tablas; la aplicación usa `closy_app`, que no es dueño de nada y por eso queda sujeto a la separación entre restaurantes. Con el dueño en `DATABASE_URL`, la aplicación no arranca.

| Qué | Dónde |
| --- | --- |
| `api` | <http://localhost:3000/health> |
| `worker` | <http://localhost:3001/health> |
| Panel | <http://localhost:5173> |

`pnpm lint`, `pnpm typecheck`, `pnpm test` y `pnpm build` no necesitan nada más. `pnpm test:integration` usa el mismo Postgres, o cualquier otro desde la versión 16:

```bash
export TEST_DATABASE_URL=postgresql://closy:closy@localhost:5432/closy_test
pnpm test:integration
```

`pnpm test:conversations` corre las conversaciones de prueba del agente contra ese mismo Postgres, con un modelo simulado. `pnpm test:conversations:real` usa los modelos configurados en `.env`, y cuesta.

`pnpm test:load` simula la hora pico contra ese mismo Postgres, durante 5 minutos. Qué mide está en [docs/pruebas.md](docs/pruebas.md).

`pnpm test:panel` prueba el panel en un navegador, contra ese mismo Postgres. La primera vez, descarga Chromium:

```bash
pnpm --filter @closy/panel exec playwright install chromium
pnpm test:panel
```

El usuario debe poder crear bases y roles. Las pruebas no tocan la base indicada: crean al lado una plantilla migrada, `closy_test_template`, y una copia por archivo, que borran al terminar.

### Dar de alta un restaurante

`pnpm restaurant:onboard` lo guarda y conecta su número de WhatsApp. El archivo y los pasos están en [docs/alta-en-meta.md](docs/alta-en-meta.md). En local no hace falta: `pnpm db:seed` deja dos restaurantes, y sin la configuración de Meta los envíos se simulan.

### Cargar el menú de un restaurante

El menú y las zonas viven en un archivo JSON. El identificador es el que Meta le da al número de WhatsApp; el de la hamburguesería de ejemplo es `demo-00000001`.

```bash
pnpm catalog:load demo-00000001 menu.json
```

```json
{
  "restaurant": "Hamburguesas La Prueba",
  "products": [
    {
      "name": "Hamburguesa clásica",
      "description": "Carne de res, queso, lechuga y tomate",
      "category": "Hamburguesas",
      "price": 22000,
      "modifierGroups": [
        {
          "name": "Término",
          "minChoices": 1,
          "maxChoices": 1,
          "modifiers": [{ "name": "Término medio" }, { "name": "Bien asada" }]
        },
        {
          "name": "Adiciones",
          "maxChoices": 3,
          "modifiers": [{ "name": "Tocineta", "additionalPrice": 4000 }]
        }
      ]
    }
  ],
  "zones": [{ "name": "Centro", "neighborhoods": ["La Candelaria", "Las Nieves"], "fee": 5000 }]
}
```

- **El archivo manda.** Se carga completo o no se carga nada, y se puede repetir. Un plato, una adición o una zona se reconocen por su nombre: cambiarlo es retirar uno y crear otro. Cambiar un plato de categoría, o una adición de grupo, no lo es.
- **Lo que sale del archivo no se borra:** el plato queda agotado y la zona, inactiva.
- **Lo agotado sigue agotado.** Eso lo decide el encargado, no el archivo. El comando dice qué quedó así, también un plato que había salido del archivo y vuelve.
- **Los precios van en pesos y sin puntos de miles:** `22000`. Un `22.000` se rechaza, porque JSON lo lee como 22. Lo mismo un archivo que no esté en UTF-8, porque dañaría las tildes.
- **`restaurant` es el nombre guardado del restaurante.** Si no coincide con el del número, no se carga nada.
- **Un barrio va en una sola zona.** Si estuviera en dos, el bot no sabría qué tarifa cobrar. Escribe también sus nombres cortos: «Candelaria» no se reconoce si solo está «La Candelaria».

El comando usa `DATABASE_URL`. El horario no va en el archivo.

### Dar acceso al panel

Cada encargado entra con su propio usuario: así queda quién hizo cada cambio. El usuario es único entre todos los restaurantes.

```bash
pnpm staff:access create demo-00000001 ana.perez "Ana Pérez"
pnpm staff:access password demo-00000001 ana.perez     # otra clave: termina sus sesiones
pnpm staff:access deactivate demo-00000001 ana.perez   # deja de entrar enseguida
```

La clave la genera el comando y solo la muestra esa vez. `password` también vuelve a dejar entrar a quien estaba desactivado. Los restaurantes de ejemplo ya traen un usuario sin clave: `encargado.hamburguesas` en `demo-00000001` y `encargado.pizzeria` en `demo-00000002`; dásela con `password`.

El comando usa `DATABASE_MIGRATION_URL`, porque la aplicación no puede escribir los accesos. En producción, `SESSION_SECRET` firma las sesiones: usa uno largo y al azar, como el de `openssl rand -base64 32`. Cambiarlo cierra todas.

### Dar acceso a la administración

La administración, en `/admin`, muestra los pedidos gestionados por el agente y el consumo de cada negocio (F-29). Es de quien opera el servicio: un encargado no entra, y este acceso no abre ningún panel.

```bash
pnpm admin:access create tu.usuario "Tu Nombre"
pnpm admin:access password tu.usuario     # otra clave: termina sus sesiones
pnpm admin:access deactivate tu.usuario   # deja de entrar enseguida
```

Funciona como `staff:access`, también con `DATABASE_MIGRATION_URL`. En local la página está en `http://localhost:5173/admin.html`.

La imagen se compila con `docker build -t closy-delivery .` y sirve para los dos procesos. `scripts/check-image.sh closy-delivery` comprueba que aplica las migraciones y que ambos arrancan y se apagan bien.

## Para seguir construyendo

Abre el repositorio con tu agente y pídele: «Lee AGENTS.md y ejecuta la primera funcionalidad disponible de docs/plan.md».
