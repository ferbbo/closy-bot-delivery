# M11 · Administración del servicio

Objetivo: que el proveedor del servicio vea, por negocio y por mes, los pedidos que gestionó el agente y lo que consumió.
Rama: `claude/project-thread-1rzt2e`. Entrega: `single-pr`. Pruebas: `pnpm test:integration` y `pnpm test:panel`.

## Specs

- **S1.** «Necesito agregar un modulo de administración, de parte del proveedor del servicio (yo)». Solo entra el proveedor: un encargado o un dueño de restaurante no ve nada de otro negocio, y el acceso del proveedor no abre el panel de ninguno.
- **S2.** «para calcular por negocios métricas útiles». Por negocio y por mes de Bogotá. Supuesto: además de lo que pide S3 y S4, ventas, ticket promedio, conversaciones atendidas y qué parte de los pedidos necesitó a una persona.
- **S3.** «en especial para calcular consumo por negocios». Supuesto: es lo que le cuesta al proveedor, en unidades y no en dinero: mensajes de WhatsApp enviados, tokens leídos y escritos por el modelo, y tiempo de voz transcrito. Incluye lo que gastó un turno que falló.
- **S4.** «pedidos gestionados por el agente, en especial está métrica ya que me ayudaría para ofrecer diferente modelos de negocio como cobrar por pedido gestionado». Se muestra la cuenta y su desglose por estado. Cuentan los confirmados que no se cancelaron ni rechazaron (L5).
- **S5.** Fuera de alcance: cobrar, facturar o poner tarifas. El repositorio es público: aquí no va ningún precio.

## Tasks

Ruta: en línea. Las entregas dependen una de otra, así que no hay motivo para delegar.

- [x] **T1** (S3): tabla de consumo, escrita al cerrar o devolver un turno y al transcribir. `0c5ee71`.
- [x] **T2** (S1): acceso del proveedor, con su comando. `1d17b7b`.
- [x] **T3** (S2 a S4): las cifras por negocio y mes, y su ruta. `ffef5b5`.
- [x] **T4** (S1 a S4): la página de administración, con sus pruebas en navegador. `0131e27`.
- [x] **T5**: documentos, verificación independiente y cierre.

## Log

- **L1.** Pedido original de ferbbo, 2027-01-01 (Bogotá): «Necesito agregar un modulo de administración, de parte del proveedor del servicio (yo) para calcular por negocios métricas útiles , en especial para calcular consumo por negocios , pedidos gestionados por el agente, en especial está métrica ya que me ayudaría para ofrecer diferente modelos de negocio como cobrar por pedido gestionado.»
- **L2.** Lo que ya había: `orders.taken_by` (F-21), `messages.tokens` con el total de cada respuesta y el estado de envío en `outbox_messages`. Faltaba separar los tokens leídos de los escritos, que no valen lo mismo, lo que gasta un turno que falla y los segundos de voz.
- **L3.** Verificación independiente sobre `0f2a0d6`: S1, S2, S4 y S5 cumplidos; S3, a medias. Comparó la `api` de antes y la nueva con 29 peticiones de sesión idénticas, y midió las dos consultas con 3 millones de mensajes: menos de un segundo. Lo que encontró y se corrigió:
  - Si una herramienta fallaba después de preguntarle al modelo, lo gastado se perdía. Ahora viaja en `AgentFailure` y el turno se repite igual que antes. RED visto en las dos pruebas nuevas.
  - Una respuesta vacía o ilegible del modelo no informa su gasto: se acepta y queda dicho en D-190.
  - La entrada del panel había perdido tres palabras de un aviso: se devolvieron.
- **L4.** No se aplican, por menores: `/admin/` con barra al final da 404, y en local el aviso de `SESSION_SECRET` sale una vez por cada acceso.
- **L5.** Decisión de ferbbo, 2027-01-01 (Bogotá), a «¿Qué pedidos cuentan como "gestionados por el agente"?»: «Confirmados y no cancelados». Es lo que ya estaba hecho.
- **L6.** Revisión autorizada por ferbbo, 2027-01-02: «Si perdón haz la revisión». Gentle AI no la pudo correr: entero, el cambio supera su límite; en cuatro partes empezó, pero sus revisores usan Claude Code y aquí no tiene sesión. No hay recibo. Se revisó el cambio completo con la herramienta de revisión de Claude Code, que encontró un defecto: si el cierre de un turno se guardaba y su confirmación se perdía, el consumo se contaba dos veces. Se reprodujo con una prueba (RED) y lo impide ahora una clave única por turno.
