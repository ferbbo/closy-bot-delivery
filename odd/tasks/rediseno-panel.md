# Rediseño del panel

Objetivo: que el panel se vea profesional y se lea de un vistazo, sin cambiar lo que hace.
Rama: `claude/hopeful-allen-j08des`. Entrega: `single-pr`. Pruebas: `pnpm test:integration` y `pnpm test:panel`.

## Specs

- **S1.** «El look and feel me parece aburrido y simplista. Todo entra por los ojos, y está comunidad un software poco profesional o de garaje.»
- **S2.** «Consulta tres mejores Ui para este tipo de software. Escoge la que mejor puntaje tenga alineado con este mvp.» Se eligió Otter Order Manager, con el color por espera de Square KDS y el pago siempre visible de Toast KDS.
- **S3.** La maqueta aprobada con «Dale»: menú lateral, lista con detalle, vista de cocina, minutos de espera y barra de acciones fija. Primero los colores, el menú y Pedidos; después las otras tres pantallas.

## Tasks

Ruta: en línea, sin motivo para delegar.

- [x] **T1** (S3): `waitedMs` en la `api`.
- [x] **T2** (S1 a S3): colores, letra, componentes, entrada y menú lateral.
- [x] **T3** (S3): lista, cocina y detalle del pedido, con sus pruebas en navegador.
- [ ] **T4** (S3): Conversaciones, Por cobrar y Menú con el mismo diseño. Hoy ya toman los colores y los componentes.

## Log

- **L1.** Pedido original de ferbbo, 2026-12-28: S1 y S2, más «Pásame pantallazos de los tres.». Después aprobó la maqueta, y luego llevarla al panel, «empezando por el menú y la pantalla de Pedidos», con «Dale».
- **L2.** `waitedMs`: la prueba falló primero, con `undefined`.
- **L3.** Doce pruebas en navegador buscaban las columnas por estado o los enlaces de antes. Cambió cómo llegan a cada cosa, no lo que comprueban. Una de conversaciones encontró un fallo de verdad: en el teléfono, el aviso flotante tapaba el menú. Se corrigió y tiene su prueba.
- **L4.** Las pruebas nuevas se comprobaron con cuatro roturas a propósito: que el pedido abierto cambie solo, que la espera no crezca, que el aviso tape la barra y que la tableta no recuerde su vista.
- **L5.** Se miró en Chromium a 1280×800, 1024×768, 800×1280 y 390×844.
