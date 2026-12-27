# Plan de implementación

El trabajo se reparte en lotes. Un lote agrupa funcionalidades que se pueden construir juntas, y cada funcionalidad termina en un pull request. Primero van las piezas que no dependen de nadie, después el pedido, la conversación y el panel.

**Cómo usarlo.** La tabla de cada lote dice qué se puede tomar; el detalle de cada funcionalidad está más abajo, en su módulo. Los `F-xx` están en [producto.md](producto.md) y los `T-xx` en [pruebas.md](pruebas.md). El plan está hecho para que lo ejecuten tareas programadas, y sirve igual para trabajar a mano.

## Reglas de ejecución

1. **«Depende de» manda.** Una funcionalidad se puede tomar cuando todo lo que aparece en esa columna está fusionado en `main`. «Lote N» significa todas las funcionalidades de ese lote.
2. **El modo dice con quién convive.** _Paralelo_: puede avanzar a la vez que las otras paralelas de su lote. _Secuencial_: espera a las que nombra en «Depende de», y las que dependen de ella la esperan.
3. **El paralelo parte de un contrato común.** Los lotes 1 a 4 empiezan con una funcionalidad `C`, que se fusiona antes de abrir las paralelas.
4. **El estado no se escribe aquí, se lee de GitHub.** Fusionada: hay un pull request de su rama fusionado en `main`. En curso: su rama existe. Pendiente: ninguna de las dos. Solo cuentan ramas y pull requests de este repositorio, nunca los de un fork.
5. **Una funcionalidad, una rama, un pull request.** La rama es `claude/<nombre>` y su documento de ODD, `odd/tasks/<nombre>.md`, con el nombre de la tabla.
6. **Cada una marca solo sus casillas,** en el mismo pull request que las completa.

### El contrato común

Lo que las funcionalidades de un lote necesitan saber unas de otras, decidido antes de empezar. Cada `C` entrega:

- **Interfaces y tipos** de los servicios que se exportan entre módulos, con los esquemas que validan la frontera. Sin lógica de negocio.
- **Una versión falsa** de cada servicio, para que nadie espere la implementación de otro.
- **Pruebas de contrato** que pasan con la versión falsa y que la implementación real también debe pasar.
- **Los archivos compartidos ya conectados:** registro de módulos, rutas, configuración y dependencias.
- **`docs/contratos/lote-N.md`,** con el reparto de archivos: qué carpeta es de cada funcionalidad. Dos funcionalidades paralelas nunca editan el mismo archivo.

El contrato queda congelado al fusionarse. Si a una funcionalidad no le alcanza, abre un pull request aparte que solo cambia el contrato, desde la rama `claude/ajuste-<contrato>-<nombre>`, y sigue cuando esté fusionado. Las demás lo reciben al traer `main`.

El contrato común es entre funcionalidades. Lo que cada una debe cumplir por dentro lo fija su documento de ODD, en `## Specs`.

### Qué exige un pull request para fusionarse

| Control                                                           | Cuándo aplica                                                                                                 |
| ----------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| Lint, tipos y compilación                                         | Siempre                                                                                                       |
| Pruebas unitarias                                                 | Siempre                                                                                                       |
| Pruebas de integración                                            | Cuando la columna «Integración» dice sí, o si el cambio toca SQL, transacciones, reservas o políticas de fila |
| RDD de gentle-ai                                                  | Siempre: cada commit evaluado, y ninguna revisión pendiente, rechazada o sin confirmar                        |
| CI en verde sobre el último commit, con la rama al día con `main` | Siempre                                                                                                       |

## Fecha límite

**Jueves 31 de diciembre de 2026, 5:00 p. m. (Bogotá).** Para esa hora los lotes 0 a 5 deben estar fusionados. La salida a producción depende también de «Lo que hace una persona».

| Lote | Meta para fusionarlo      |
| ---- | ------------------------- |
| 0    | 27 de diciembre, mediodía |
| 1    | 28 de diciembre, 8 a. m.  |
| 2    | 28 de diciembre, 9 p. m.  |
| 3    | 29 de diciembre, 8 p. m.  |
| 4    | 30 de diciembre, 5 p. m.  |
| 5    | 31 de diciembre, 4 p. m.  |

Las metas suponen tres funcionalidades a la vez y unas cuatro horas para cada una. Si un lote se atrasa, los controles no se aflojan: se recorta el lote 5 en este orden, M10.4, M10.3 y M10.1. Desde las 3 p. m. del 31 no se toma nada nuevo, solo se cierra lo que está en curso.

## Lotes

### Lote 0 · Base (secuencial)

| ID   | Nombre                     | Modo       | Depende de                                                        | Integración |
| ---- | -------------------------- | ---------- | ----------------------------------------------------------------- | ----------- |
| M0.1 | `m0-1-espacio-de-trabajo`  | Secuencial | Ninguna propuesta sin confirmar en [decisiones.md](decisiones.md) | No          |
| M0.2 | `m0-2-datos-y-separacion`  | Secuencial | M0.1                                                              | Sí          |
| M0.3 | `m0-3-plataforma-y-falsos` | Secuencial | M0.2                                                              | No          |

Todo lo demás se apoya en esto, y cada paso usa el anterior: no hay nada que paralelizar.

### Lote 1 · Piezas independientes (paralelo)

| ID  | Nombre                | Modo       | Depende de | Integración |
| --- | --------------------- | ---------- | ---------- | ----------- |
| C1  | `c1-contrato-piezas`  | Secuencial | Lote 0     | No          |
| M1  | `m1-webhook`          | Paralelo   | C1         | Sí          |
| M3  | `m3-catalogo-y-zonas` | Paralelo   | C1         | Sí          |
| M7  | `m7-comanda`          | Paralelo   | C1         | Sí          |
| M8  | `m8-emisor-outbox`    | Paralelo   | C1         | Sí          |

`catalog`, `kitchen` y `outbox` no usan otros módulos, y `webhook` solo usa los estados de entrega del outbox, que quedan en el contrato.

### Lote 2 · Pedido (paralelo, con cierre secuencial)

| ID   | Nombre                  | Modo       | Depende de | Integración |
| ---- | ----------------------- | ---------- | ---------- | ----------- |
| C2   | `c2-contrato-pedido`    | Secuencial | Lote 1     | No          |
| M4.1 | `m4-1-escalamiento`     | Paralelo   | C2         | Sí          |
| M5   | `m5-carrito-y-checkout` | Paralelo   | C2         | Sí          |
| M6.1 | `m6-1-ciclo-de-vida`    | Paralelo   | C2         | Sí          |
| M6.2 | `m6-2-pagos`            | Secuencial | M6.1       | Sí          |

M4.1, M5 y M6.1 avanzan a la vez. El pago va después del ciclo de vida porque escriben la misma tabla y marcar pagado puede aprobar el pedido.

### Lote 3 · Conversación (paralelo, con cierre secuencial)

| ID   | Nombre                       | Modo       | Depende de             | Integración |
| ---- | ---------------------------- | ---------- | ---------------------- | ----------- |
| C3   | `c3-contrato-turno`          | Secuencial | Lote 2                 | No          |
| M2.1 | `m2-1-turnos`                | Paralelo   | C3                     | Sí          |
| M2.2 | `m2-2-notas-de-voz`          | Paralelo   | C3                     | Sí          |
| M4.2 | `m4-2-modelo-y-guardas`      | Paralelo   | C3                     | No          |
| M4.3 | `m4-3-herramientas`          | Paralelo   | C3                     | Sí          |
| M4.4 | `m4-4-conversacion-completa` | Secuencial | M2.1, M2.2, M4.2, M4.3 | Sí          |

Las cuatro del medio trabajan contra versiones falsas. M4.4 las junta y demuestra el flujo de punta a punta.

### Lote 4 · Panel (paralelo)

| ID   | Nombre                   | Modo       | Depende de | Integración |
| ---- | ------------------------ | ---------- | ---------- | ----------- |
| C4   | `c4-contrato-panel`      | Secuencial | Lote 3     | No          |
| M9.1 | `m9-1-acceso-y-armazon`  | Secuencial | C4         | Sí          |
| M9.2 | `m9-2-pedidos-y-comanda` | Paralelo   | M9.1       | Sí          |
| M9.3 | `m9-3-conversaciones`    | Paralelo   | M9.1       | Sí          |
| M9.4 | `m9-4-cobros-y-agotados` | Paralelo   | M9.1       | Sí          |

Las tres pantallas necesitan la sesión y las alertas en vivo, por eso M9.1 va sola.

### Lote 5 · Preparar la salida (secuencial)

| ID    | Nombre                         | Modo       | Depende de | Integración |
| ----- | ------------------------------ | ---------- | ---------- | ----------- |
| M10.1 | `m10-1-prueba-de-carga`        | Secuencial | Lote 4     | Sí          |
| M10.2 | `m10-2-despliegue`             | Secuencial | M10.1      | No          |
| M10.3 | `m10-3-alta-en-meta`           | Secuencial | M10.2      | No          |
| M10.4 | `m10-4-comparativa-de-modelos` | Secuencial | M10.3      | No          |

Estas dejan listo el código, la configuración y las guías. Lo que toca servicios reales está en «Lo que hace una persona» y ninguna tarea programada lo toma.

## Detalle de la fase 1

### M0 · Base del repositorio

Ninguna pregunta abierta detiene M0: P-03, P-04, P-05 y P-14 tienen respuesta provisional en [decisiones.md](decisiones.md), en su columna «Mientras tanto».

**M0.1 · Espacio de trabajo**

- [x] Espacio de trabajo, TypeScript estricto, lint y formato, con los comandos de `AGENTS.md`
- [x] Arranques `api` y `worker` desde una sola imagen, con apagado ordenado y chequeo de salud
- [x] Configuración validada al arrancar; `.env.example` al día
- [x] Integración continua en cada pull request, con un control final llamado `ci`: lint, tipos, pruebas unitarias, integración con Postgres y compilación

**M0.2 · Datos y separación entre restaurantes**

- [x] Esquema completo y primera migración con todas las restricciones y las claves compuestas
- [x] Contexto de restaurante, políticas de fila y usuario de base de datos sin privilegios de dueño
- [x] Funciones de Postgres para lo que ocurre antes de conocer el restaurante (D-20)
- [x] Semilla con dos restaurantes ficticios, para probar la separación
- [x] Postgres local y base de pruebas de integración

**Pruebas** T-33 a T-35.

**M0.3 · Plataforma y versiones falsas**

- [x] Reloj inyectable
- [x] Interfaces y versiones falsas de los servicios externos, que también saben fallar
- [x] Registros estructurados con datos enmascarados

**Pruebas** T-32.

**El lote cierra cuando** un clon limpio arranca con las instrucciones del README y la CI está en verde.

### M1 · Webhook

- [x] Verificación del webhook de Meta y firma sobre el cuerpo crudo
- [x] Restaurante a partir del número que recibió el mensaje
- [x] Guardado único, alta del cliente y marca de turno pendiente, en una transacción
- [x] Eventos de estado de entrega, que solo avanzan

**Cubre** F-18. **Pruebas** T-01 (el mensaje se guarda una vez; la respuesta única se demuestra en M4.4), T-02, T-37.

### M2 · Orquestador

**M2.1 · Turnos**

- [x] Reserva con vencimiento e identificador, topes de paralelismo (total y por restaurante) y vigilante
- [x] Agrupación de mensajes seguidos
- [x] Guardas de entrada y aviso de datos
- [x] Cierre transaccional; la respuesta queda en `outbox_messages`

El agente es la versión falsa del contrato, con respuesta fija.

**Cubre** F-18, F-20, F-26, F-27. **Pruebas** T-03 a T-08, T-10, T-42.

**M2.2 · Notas de voz**

- [x] Descarga, bucket, transcripción guardada y límite de 60 segundos

**Cubre** F-22. **Pruebas** T-11.

### M3 · Catálogo y zonas

- [x] Vista pública del menú con variantes, adiciones y disponibilidad
- [x] Horario del restaurante, también cuando cruza la medianoche
- [x] Zonas, tarifa y fuera de cobertura
- [x] Marcar agotado y reactivar
- [x] Script de carga del menú y las zonas

**Cubre** la parte de servidor de F-01, F-03 y F-12.

### M4 · Agente y escalamiento

**M4.1 · Escalamiento**

- [x] Motivos, pausa del bot y devolución

**Cubre** F-08 en el servidor.

**M4.2 · Modelo y guardas**

- [ ] Interfaces de modelo, decisor y guarda de inyección, con sus proveedores y el cambio al respaldo
- [ ] Bucle de herramientas con topes
- [ ] Guarda de salida

**Cubre** F-27. **Pruebas** T-09, T-12.

**M4.3 · Herramientas**

- [ ] Herramientas de consulta, de carrito y de pedido, que preparan cambios sin aplicarlos (D-14)
- [ ] Confirmar, consultar, cancelar y modificar el pedido
- [ ] `pedir_humano`, también cuando el cliente responde que ya pagó un pedido que el restaurante canceló o rechazó (D-93)

**Cubre** F-01, F-02, F-04, F-06, F-07, F-23. **Pruebas** T-13, T-15.

**M4.4 · Conversación completa**

- [ ] El agente real dentro del turno, en lugar de la versión falsa
- [ ] Serie de conversaciones con los casos de ataque, los bordes y el escalamiento, incluida la devolución de D-93
- [ ] Recorrido completo: del webhook a la respuesta en el outbox, con pedido y comanda

**Cubre** F-01, F-08, F-18. **Pruebas** T-01 completa, T-26.

### M5 · Carrito y checkout

- [x] Carrito persistente con variantes, adiciones, notas y topes
- [x] Dirección, tarifa y medio de pago
- [x] Resumen armado por código y ligado al carrito

**Cubre** F-02, F-03 y el resumen de F-04. **Pruebas** T-13, T-14, T-17.

### M6 · Ciclo de vida del pedido

**M6.1 · Ciclo de vida**

- [x] Función única de transición con su tabla e historial
- [x] Crear, consultar, cancelar y modificar, como servicio del módulo `orders`
- [x] Por aprobar cuando supera $300.000
- [x] Al entrar en confirmado, una sola comanda y una sola confirmación
- [x] Registro de quién cerró el pedido

**Cubre** F-04 a F-07, F-21, F-23. **Pruebas** T-16, T-18 a T-22, T-25, T-29.

**M6.2 · Pagos**

- [x] Estado del pago, comprobante y marca de pagado
- [x] Pago anticipado, que retiene el pedido y lo aprueba al pagarse (D-22)

**Cubre** F-25, y F-28 en el servidor. **Pruebas** T-24, T-36, T-39, T-41.

### M7 · Comanda

- [x] Destino de comanda intercambiable, con el panel como único destino
- [x] Servicio para publicar y actualizar la comanda dentro de la transacción que recibe

**Cubre** F-09 en el servidor. Una segunda publicación del mismo pedido y destino no crea otra comanda. M6.1 la llama y completa T-18 y T-22.

### M8 · Emisor del outbox

- [x] Encolar con clave de idempotencia dentro de la transacción que recibe
- [x] Envío en orden, con reintentos y errores definitivos
- [x] Estados de entrega y alertas de fallo

**Cubre** F-19. **Pruebas** T-27, T-28.

### M9 · Panel operativo

Cada pantalla incluye sus rutas en la API y sus pruebas en navegador.

**M9.1 · Acceso y armazón**

- [ ] Acceso por encargado, creado por script
- [ ] Alertas en vivo que se recuperan al reconectar

**Cubre** F-13. **Pruebas** T-30.

**M9.2 · Pedidos y comanda**

- [ ] Pedidos con acciones de estado, comanda con alerta sonora y comprobante junto al pedido

**Cubre** F-07, F-09, F-10, F-13. **Pruebas** T-20 en el panel, T-23.

**M9.3 · Conversaciones**

- [ ] Conversaciones escaladas y chat: tomar, escribir y devolver

**Cubre** F-11, F-24. **Pruebas** T-31, T-38.

**M9.4 · Cobros y agotados**

- [ ] Marcar pagado y vista «Por cobrar»
- [ ] Marcar agotados

**Cubre** F-12, F-28. **Pruebas** T-40.

### M10 · Salida al piloto

**M10.1 · Prueba de carga**

- [ ] Ráfaga de 29 turnos por minuto contra versiones falsas, con el resultado en el pull request

**M10.2 · Despliegue**

- [ ] Configuración de Railway para `api` y `worker`, y las alertas de [arquitectura.md](arquitectura.md), sin desplegar
- [ ] Guía de despliegue, límite de gasto y recuperación

**M10.3 · Alta en Meta**

- [ ] Script y guía para dar de alta el restaurante, probados contra la versión falsa de Meta

**M10.4 · Comparativa de modelos**

- [ ] Programa que compara modelos y transcriptores, probado con conversaciones inventadas

### Lo que hace una persona

Ninguna tarea programada toma esto:

- [ ] Conseguir el restaurante piloto
- [ ] Iniciar la verificación del negocio y las plantillas en Meta. Puede retrasar la salida más que el código: conviene empezar con el lote 0
- [ ] Staging y producción en Railway, con el límite de gasto activo y la recuperación probada
- [ ] Alta del restaurante en Meta y validación de la coexistencia con su número actual
- [ ] Comparativa con 30 a 50 conversaciones reales, que nunca se suben al repositorio

**La fase 1 cierra cuando** un pedido real, en efectivo y por transferencia, recorre el flujo completo en producción hasta quedar entregado y pagado.

## Fase 2: base mínima

F-14 a F-17: bandeja completa, configuración, accesos y alta desde la interfaz. Se detalla cuando se cumpla la compuerta 1 de [producto.md](producto.md).
