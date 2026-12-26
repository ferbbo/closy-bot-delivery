# Closy Delivery

Un bot de WhatsApp con IA que toma pedidos a domicilio para restaurantes de comidas rápidas, y el panel web donde los encargados los atienden. El cliente pide por texto o nota de voz, el bot arma el pedido con el menú real y la comanda llega a cocina.

**Estado:** en construcción. Está lista la base del repositorio; el bot y el panel llegan por lotes, según [docs/plan.md](docs/plan.md).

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
| Traer código de Closy | [docs/portar-de-closy.md](docs/portar-de-closy.md) |
| Ver qué está decidido y qué falta decidir | [docs/decisiones.md](docs/decisiones.md) |

## Arrancar en local

Necesitas Node 24 (sirve desde la 22.18) y pnpm 10. En Windows, usa WSL.

```bash
corepack enable          # activa la versión de pnpm del proyecto
pnpm install
cp .env.example .env     # los valores que trae alcanzan para arrancar
pnpm dev
```

| Qué | Dónde |
| --- | --- |
| `api` | <http://localhost:3000/health> |
| `worker` | <http://localhost:3001/health> |
| Panel | <http://localhost:5173> |

`pnpm lint`, `pnpm typecheck`, `pnpm test` y `pnpm build` no necesitan nada más. `pnpm test:integration` pide un Postgres 16 o posterior, con una base solo para pruebas:

```bash
export TEST_DATABASE_URL=postgresql://usuario:clave@localhost:5432/closy_test
pnpm test:integration
```

La imagen se compila con `docker build -t closy-delivery .` y sirve para los dos procesos. `scripts/check-image.sh closy-delivery` comprueba que ambos arrancan y se apagan bien.

## Para seguir construyendo

Abre el repositorio con tu agente y pídele: «Lee AGENTS.md y ejecuta la primera funcionalidad disponible de docs/plan.md».
