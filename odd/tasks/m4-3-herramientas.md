# M4.3 · Herramientas

Objetivo: que el modelo pueda consultar el menú, armar el carrito y manejar el pedido mediante herramientas que solo preparan cambios, y que el cierre del turno los escriba.
Rama `claude/m4-3-herramientas` · Entrega `single-pr` · Pruebas: `pnpm test` y `pnpm test:integration`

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
