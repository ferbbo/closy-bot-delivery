# Closy Delivery

Un bot de WhatsApp con IA que toma pedidos a domicilio para restaurantes de comidas rápidas, y el panel web donde los encargados los atienden. El cliente pide por texto o nota de voz, el bot arma el pedido con el menú real y la comanda llega a cocina.

**Estado:** solo documentación. Aún no hay código ni dependencias; lo siguiente es el lote 0 de [docs/plan.md](docs/plan.md).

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

## Para empezar a construir

Abre el repositorio con tu agente y pídele: «Lee AGENTS.md y ejecuta M0.1 de docs/plan.md». Antes conviene confirmar las propuestas de [docs/decisiones.md](docs/decisiones.md), porque M0 instala dependencias a partir de ellas.
