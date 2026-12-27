# M4.1 · Escalamiento

Objetivo: guardar en Postgres quién atiende cada conversación: escalar, tomar y devolver.
Rama: `claude/m4-1-escalamiento`. Entrega: `single-pr`. Pruebas: Jest (`pnpm test`, `pnpm test:integration`).

## Specs

Contrato interno, copiado literalmente de `docs/plan.md`, `docs/producto.md`, `docs/contratos/lote-2.md` y `docs/decisiones.md`:

- **S1.** «Motivos, pausa del bot y devolución»
- **S2.** F-08: «Pedir hablar con una persona». «El bot pasa la conversación al encargado y deja de responder»
- **S3.** «El motivo se guarda como texto en `escalation_reason`, y se valida al leerlo.»
- **S4.** «Tomar y escalar cambian la fila con una condición sobre el modo.»
- **S5.** «`release` registra quién lo hizo con `staff_user_id`, porque la conversación no tiene historial.»
- **S6.** D-75: «Escalar o tomar una conversación borra su turno pendiente y la reserva del que esté corriendo. Devolverla deja un turno pendiente y pone en cero los contadores»
- **S7.** «La versión falsa ya la pasa; la real la corre contra Postgres, desde `test/integration/<módulo>/`.» Aparte de la serie se prueba «que todo se deshace con la transacción, el texto exacto de los mensajes, los registros y los cruces que solo ocurren con el outbox real».

Sin `T-xx` propias en el plan. T-08 y T-26 se apoyan en esto y se demuestran en M2.1 y M4.4.

Archivos: `src/modules/escalation/` (sin `escalation.ts` ni su versión falsa) y `test/integration/escalation/`. Decisiones: D-80 a D-84.

## Tasks

Ruta: en línea, sin motivo para delegar. Riesgo: punto 4 (un turno, un mensaje y dos encargados se cruzan sobre la misma fila).

- [x] **T1** (S1 a S7): `PostgresEscalation`, conectado al módulo, con su contrato y sus cruces contra Postgres, y los documentos. RED: la suite sin su módulo. GREEN: 43 pruebas. Commit `d9f48e3`; la prueba 44 llega en el siguiente.

## Log

- **L1** (2026-12-27). Fila del lote 2 en `docs/plan.md`, literal:

  > | ID | Nombre | Modo | Depende de | Integración |
  > | --- | --- | --- | --- | --- |
  > | M4.1 | `m4-1-escalamiento` | Paralelo | C2 | Sí |

  Sección, literal:

  > ### M4 · Agente y escalamiento
  >
  > **M4.1 · Escalamiento**
  >
  > - [ ] Motivos, pausa del bot y devolución
  >
  > **Cubre** F-08 en el servidor.

- **L2.** Carril A toma la funcionalidad, 2026-12-27 12:07 UTC.
- **L3.** De Closy no se trae código: `handoff.service.ts` depende de playbooks y avisa por WhatsApp (`docs/portar-de-closy.md`). Los motivos ya estaban en el contrato.
- **L4.** S4: cada operación bloquea primero la fila abierta. Con una condición sola, un cambio que no toca ninguna fila no sabe si la conversación estaba cerrada, la tenía otro o la acababan de devolver. Es el mismo bloqueo de `Outbox.lockConversation`, así que se mantiene el orden de D-71.
- **L5.** El RED solo probó que faltaba el módulo, así que se cambiaron 17 líneas una por una. Las pruebas detectaron 15. Una de las otras dos era un hueco, que `release` olvidara borrar al encargado, y ya tiene prueba. La otra, quitar el restaurante de la consulta, la cubren las políticas de fila.
- **L6.** El registro se escribe dentro de la transacción que recibe: si esta se deshace, la línea queda aunque el cambio no.
- **L7.** Verificador independiente sobre `d9f48e3`, con el outbox, las alertas y el webhook reales: S1 a S7 pasan, sin bloqueantes. Tres corridas de 200 rondas, con 6 a 16 operaciones a la vez y un 15 % deshechas: ningún estado prohibido, ningún interbloqueo, ningún mensaje perdido y un aviso por escalamiento. De sus observaciones se atendieron dos:
  - Un bloqueo más fuerte causaría interbloqueos y ninguna prueba lo notaba. Ya hay una.
  - `take` decidía solo con el bloqueo. Ahora su `UPDATE` también lleva la condición, como pide S4.

  Quedan para otros lotes:
  - **C3:** si el turno ya tiene respuesta y se escala con `notice`, la conversación pasa a la persona pero el aviso no sale, por la clave del turno. Es lo que pide el contrato: un mensaje por turno.
  - **C4:** el panel valida en su frontera el identificador de la conversación. Aquí uno mal formado da un error de Postgres.
- **L8.** RDD. `d9f48e3` y `ec666c0`: el tramo completo desde `main` se evaluó alto, por el punto 4. Se revisó junto: `review-af7fa6f262cadbce`, con los revisores de riesgo, resiliencia y fiabilidad. Aprobada y confirmada, con 2 observaciones sin bloqueo. Revisado hasta `ec666c0`. Después solo cambia este documento.
  - El registro sale antes de confirmar la transacción: ya está en L6. Escribirlo después pide que quien abre la transacción avise al terminar, y ningún módulo tiene eso. La base y la alerta sí se deshacen: ante la duda, manda la fila.
  - Cualquier encargado puede devolver una conversación que tomó otro. Es lo que dice el contrato («by anyone of the panel»), y el registro guarda quién lo hizo.
- **L9.** Cierre sobre `ec666c0`, con `main` al día: lint, tipos y compilación pasan; 569 pruebas unitarias y 352 de integración. La CI y la fusión se ven en el pull request.
