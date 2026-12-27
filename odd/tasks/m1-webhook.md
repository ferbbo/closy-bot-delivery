# M1 · Webhook

Objetivo: recibir los eventos de WhatsApp, comprobar que son de Meta y guardar cada mensaje una sola vez en el restaurante correcto.
Rama: `claude/m1-webhook`. Entrega: `single-pr`. Pruebas: Jest (`pnpm test`, `pnpm test:integration`).

## Specs

Pendiente de copiar.

## Tasks

Pendiente.

## Log

- **L1** (2026-12-27). Fila del lote 1 en `docs/plan.md`, literal:

  > | ID | Nombre | Modo | Depende de | Integración |
  > | --- | --- | --- | --- | --- |
  > | M1 | `m1-webhook` | Paralelo | C1 | Sí |

  Sección, literal:

  > ### M1 · Webhook
  >
  > - [ ] Verificación del webhook de Meta y firma sobre el cuerpo crudo
  > - [ ] Restaurante a partir del número que recibió el mensaje
  > - [ ] Guardado único, alta del cliente y marca de turno pendiente, en una transacción
  > - [ ] Eventos de estado de entrega, que solo avanzan
  >
  > **Cubre** F-18. **Pruebas** T-01 (el mensaje se guarda una vez; la respuesta única se demuestra en M4.4), T-02, T-37.

- **L2.** Carril A toma la funcionalidad, 2026-12-27 02:08 UTC.
