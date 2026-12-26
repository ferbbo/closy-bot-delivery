# Plan de implementación

El repositorio se construye en el orden en que viaja un mensaje. Cada módulo cierra con pruebas que se pueden correr, y se entiende antes de pasar al siguiente. La única diferencia con el orden de la especificación es que el catálogo va antes del agente, porque sus herramientas lo leen.

**Cómo usarlo.** Toma el primer módulo sin terminar. Marca cada casilla en el mismo commit que la completa. Los `F-xx` están en [producto.md](producto.md) y los `T-xx` en [pruebas.md](pruebas.md).

## Fase 1: piloto con una cocina

### M0 · Base del repositorio

Antes de instalar nada: que las decisiones propuestas de [decisiones.md](decisiones.md) estén confirmadas y el modelo de datos, revisado.

- [ ] Espacio de trabajo, TypeScript estricto, lint y formato, con los comandos de `AGENTS.md`
- [ ] Arranques `api` y `worker` desde una sola imagen, con apagado ordenado y chequeo de salud
- [ ] Configuración validada al arrancar; `.env.example` al día
- [ ] Esquema completo y primera migración con todas las restricciones y las claves compuestas
- [ ] Contexto de restaurante, políticas de fila y usuario de base de datos sin privilegios de dueño
- [ ] Semilla con dos restaurantes ficticios, para probar la separación
- [ ] Postgres local, base de pruebas de integración, reloj inyectable y versiones falsas de los servicios externos
- [ ] Registros estructurados con datos enmascarados
- [ ] Integración continua: lint, tipos, pruebas y compilación

**Cierra cuando** un clon limpio arranca con las instrucciones del README, la CI está en verde y pasan T-32 a T-35.

### M1 · Webhook

- [ ] Verificación del webhook de Meta y firma sobre el cuerpo crudo
- [ ] Restaurante a partir del número que recibió el mensaje
- [ ] Guardado único, alta del cliente y marca de turno pendiente, en una transacción
- [ ] Eventos de estado de entrega, que solo avanzan

**Cubre** F-18. **Pruebas** T-01, T-02, T-37.

### M2 · Orquestador

- [ ] Reserva con vencimiento e identificador, topes de paralelismo (total y por restaurante) y vigilante
- [ ] Agrupación de mensajes seguidos
- [ ] Guardas de entrada y aviso de datos
- [ ] Notas de voz: descarga, bucket, transcripción guardada
- [ ] Cierre transaccional; la respuesta queda en `outbox_messages`, aún sin emisor

El agente es un sustituto con respuesta fija.

**Cubre** F-20, F-22, F-26, F-27. **Pruebas** T-03 a T-08, T-10, T-11, T-42.

### M3 · Catálogo y zonas

- [ ] Vista pública del menú con variantes, adiciones y disponibilidad
- [ ] Horario del restaurante, también cuando cruza la medianoche
- [ ] Zonas, tarifa y fuera de cobertura
- [ ] Marcar agotado y reactivar
- [ ] Script de carga del menú y las zonas

**Cubre** la parte de servidor de F-01, F-03 y F-12.

### M4 · Agente y escalamiento

- [ ] Interfaces de modelo, decisor y guarda de inyección, con sus proveedores y el cambio al respaldo
- [ ] Bucle de herramientas con topes, y herramientas de consulta
- [ ] Guarda de salida
- [ ] Escalamiento: motivos, pausa, devolución y `pedir_humano`
- [ ] Serie de conversaciones con los casos de ataque

**Cubre** F-01, F-08, F-27. **Pruebas** T-09, T-12, T-26 (sin carrito).

### M5 · Carrito y checkout

- [ ] Carrito persistente con variantes, adiciones, notas y topes
- [ ] Dirección, tarifa y medio de pago
- [ ] Resumen armado por código y ligado al carrito

**Cubre** F-02, F-03 y el resumen de F-04. **Pruebas** T-13, T-14, T-17, T-26.

### M6 · Ciclo de vida del pedido

- [ ] Función única de transición con su tabla e historial
- [ ] Confirmar, consultar, cancelar y modificar desde el agente
- [ ] Por aprobar: umbral de $300.000 y pago anticipado
- [ ] Estado del pago, comprobante y marca de pagado
- [ ] Registro de quién cerró el pedido

**Cubre** F-04 a F-07, F-21, F-23, F-25, y F-28 en el servidor. **Pruebas** T-15, T-16, T-19 a T-21, T-24, T-29, T-36, T-39, T-41.

### M7 · Comanda

- [ ] Destino de comanda intercambiable, con el panel como único destino
- [ ] Publicación al entrar en confirmado y actualización al modificar

**Cubre** F-09 en el servidor. **Pruebas** T-18, T-22.

### M8 · Emisor del outbox

- [ ] Envío en orden, con reintentos y errores definitivos
- [ ] Estados de entrega y alertas de fallo

**Cubre** F-06, F-19. **Pruebas** T-25, T-27, T-28.

### M9 · Panel operativo

- [ ] Acceso por encargado, creado por script
- [ ] Pedidos con acciones de estado, comanda con alerta sonora y comprobante junto al pedido
- [ ] Conversaciones escaladas y chat: tomar, escribir y devolver
- [ ] Marcar pagado y vista «Por cobrar»
- [ ] Marcar agotados
- [ ] Alertas en vivo que se recuperan al reconectar

**Cubre** F-09 a F-13, F-24, F-28. **Pruebas** T-20, T-23, T-30, T-31, T-38, T-40.

### M10 · Salida al piloto

- [ ] Prueba comparativa de modelos y transcriptores con 30 a 50 conversaciones reales
- [ ] Staging y producción en Railway, con límite de gasto, recuperación probada y las alertas de [arquitectura.md](arquitectura.md)
- [ ] Alta del restaurante en Meta y validación de la coexistencia con su número actual
- [ ] Prueba de carga con la ráfaga de 29 turnos por minuto

**Cierra cuando** un pedido real, en efectivo y por transferencia, recorre el flujo completo en producción hasta quedar entregado y pagado.

### En paralelo, fuera del código

No dependen del agente y pueden retrasar la salida más que el código:

- [ ] Conseguir el restaurante piloto
- [ ] Iniciar la verificación del negocio y las plantillas en Meta al empezar la fase 1

## Fase 2: base mínima

F-14 a F-17: bandeja completa, configuración, accesos y alta desde la interfaz. Se detalla cuando se cumpla la compuerta 1 de [producto.md](producto.md).
