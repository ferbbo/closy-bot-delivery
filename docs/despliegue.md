# Despliegue

Cómo poner el sistema en Railway, cómo publicar cada cambio, cuánto puede gastar y cómo recuperarse. Lo hace una persona: ninguna tarea programada despliega. Los pasos siguen la [documentación de Railway](https://docs.railway.com) del 29 de diciembre de 2026 y **todavía no se han corrido contra un proyecto real**: corrígelos aquí la primera vez que los uses.

## Qué hay y dónde

| Pieza | Dónde se define |
| --- | --- |
| Proyecto `closy-delivery`: `api`, `worker`, `postgres` y el bucket `files` | `.railway/railway.ts` |
| La imagen, la misma para los dos procesos | `Dockerfile` |
| Las variables que exige cada proceso | `.env.example` y `platform/config/app-config.ts` |
| Los secretos | Railway, como variables compartidas de cada entorno. Nunca en el repositorio |

| Entorno | Qué sigue | Cuándo se despliega |
| --- | --- | --- |
| `staging` | La rama `main` | Solo, cuando su CI pasa |
| `production` | La rama `production` | Cuando una persona la mueve a un commit que ya funcionó en `staging` |

Cada entorno tiene su base, su bucket, sus secretos y su número de WhatsApp. Un dato real nunca se copia a `staging`.

## Antes de empezar

- [ ] Plan **Hobby** de Railway, para las pruebas y el piloto con un restaurante (D-187). Qué cambia frente a Pro y cuándo subir está en «El plan de Railway».
- [ ] La CLI de Railway y `psql` en tu equipo.
- [ ] El paquete que lee la configuración, **sin** guardarlo en el proyecto (D-177): `pnpm add -w -D railway@3.26.0` antes de usarla y `git checkout package.json pnpm-lock.yaml` al terminar.
- [ ] Un chat para los avisos de operación, con un webhook entrante de Slack. El de Discord también sirve, con `/slack` al final de la dirección.

## El plan de Railway

Se empieza en Hobby y se sube a Pro cuando haga falta. El bot corre igual en los dos.

| | Hobby | Pro |
| --- | --- | --- |
| Mínimo al mes, que se descuenta del consumo | 5 USD | 20 USD |
| Estimado con `staging` y `production` | 10 a 12 USD | 20 USD |
| Disco de cada base | Hasta 5 GB | Hasta 1 TB |
| Registros | 7 días | 30 días |
| Imagen anterior, para volver atrás | 72 horas | 120 horas |
| Monitores de CPU, memoria y disco | No | Sí |

El estimado sale de medir los procesos en un equipo local, sin tráfico: unos 400 MB por entorno. Lo confirma la primera factura.

**Sube a Pro** cuando pase la primera de estas cosas:

- El primer restaurante empieza a pagar. Railway ofrece Hobby para proyectos personales y Pro para producción.
- El disco de una base llega a 3,5 GB.
- El consumo se acerca a 20 USD al mes: ahí los dos planes cuestan lo mismo.

Al subir, cambia el plan en Railway, agrega los monitores de «Avisos» y revisa los valores de «Límite de gasto». El disco se agranda desde la configuración del volumen, sin detener la base.

## La primera vez, en cada entorno

Empieza por `staging`. Repite todo para `production` cuando `staging` funcione.

1. **Crea el proyecto y el entorno** en Railway, y conéctalos: `railway login` y `railway link`. El entorno se llama exactamente `staging` o `production`.
2. **Crea la rama `production`,** solo para ese entorno: `git push origin <commit>:refs/heads/production`.
3. **Escribe las variables compartidas** en *Project Settings → Shared Variables*, y guarda una copia de todas en tu gestor de claves: unas se vuelven a pedir en otros pasos, y una variable sellada no se puede volver a ver.

   | Variable | De dónde sale |
   | --- | --- |
   | `CLOSY_APP_PASSWORD`, `SESSION_SECRET`, `CREDENTIALS_ENCRYPTION_KEY` | `openssl rand -hex 32`, una distinta para cada una |
   | `WHATSAPP_APP_SECRET`, `WHATSAPP_API_VERSION` | La app en Meta |
   | `WHATSAPP_WEBHOOK_VERIFY_TOKEN` | `openssl rand -hex 32`. Es la que se escribe en Meta al dar de alta el webhook |
   | `GROQ_API_KEY`, `OPENROUTER_API_KEY` | Cada proveedor |
   | `AGENT_MODEL`, `AGENT_FALLBACK_MODEL`, `TRANSCRIBER_MODEL`, `INJECTION_GUARD_MODEL`, `DECIDER_MODEL` | Los de [agente-conversacional.md](agente-conversacional.md), con el nombre que les da cada proveedor |
   | `ALERTS_WEBHOOK_URL` | El chat de los avisos |

   Sin `CREDENTIALS_ENCRYPTION_KEY` no se abren los tokens de Meta (D-68): perderla obliga a cargarlos otra vez.
4. **Revisa y aplica:** `railway config plan`, y si solo agrega lo de la primera tabla, `railway config apply`.
5. **Dale su clave al rol de la aplicación.** El primer despliegue crea las tablas y el rol `closy_app`, pero falla al arrancar porque el rol aún no puede entrar. Es lo esperado. Si las tablas no están, la base no alcanzó a arrancar: *Redeploy* en `api` primero. Con `railway connect postgres`:

   ```sql
   \password closy_app
   ALTER ROLE closy_app LOGIN;
   ```

   La clave es la de `CLOSY_APP_PASSWORD`. Después, *Redeploy* en `api` y en `worker`.
6. **Dale un dominio a `api`** en *Settings → Networking*. El `worker` y `postgres` no llevan dominio público.
7. **Activa la recuperación:** `railway postgres pitr enable --service postgres`. Solo cubre desde ese momento. Comprueba también que la pestaña *Backups* de `postgres` tenga las copias diarias y semanales: en Hobby, Railway no las pone por su cuenta, solo las pide `.railway/railway.ts`.
8. **Pon el límite de gasto** y los **avisos de Railway**, que están más abajo.
9. **Comprueba** que `/health` responde, que los dos servicios están activos y que el panel muestra la entrada.

Entrar al panel y pedir por WhatsApp se comprueba cuando exista el restaurante. Su alta, con el menú y los accesos, está en [alta-en-meta.md](alta-en-meta.md).

## Publicar un cambio

1. El pull request se fusiona en `main` y `staging` se actualiza solo.
2. Prueba un pedido completo en `staging`, con el número de prueba de Meta. Si cambió un prompt, una herramienta o un modelo, corre antes `pnpm test:conversations:real`; si cambiaron turnos, colas o límites, `pnpm test:load`.
3. Lleva ese mismo commit a producción, fuera de la hora pico: `git push origin <commit>:production`. Si git lo rechaza porque no es un avance directo, detente: alguien publicó otra cosa.
4. Si cambió `.railway/railway.ts`, corre `railway config plan` y `apply` en el entorno. Railway no lee ese archivo al desplegar. **Si el plan propone borrar algo que no esperas, no lo apliques:** lo que existe en Railway y no está en el archivo se borra, también una base.

En cada despliegue, antes de arrancar, Railway aplica las migraciones desde la imagen nueva. Si fallan, el despliegue se detiene y sigue la versión anterior. Los dos servicios corren ese paso y el segundo no encuentra nada que hacer. Railway no lo reintenta:

| El paso previo falla con | Qué hacer |
| --- | --- |
| `Timed out trying to acquire a postgres advisory lock` | El otro servicio tardó más de 10 s migrando. Cuando termine, *Redeploy* en este |
| Una migración que falló | Ninguna otra se aplica hasta resolverla. Corrige la causa y sigue la guía de Prisma, con [`migrate resolve`](https://www.prisma.io/docs/orm/prisma-migrate/workflows/patching-and-hotfixing) |

Mientras se despliega conviven la versión vieja y la nueva: por eso toda migración es compatible con el código anterior.

### Después de cada despliegue

- [ ] `https://<dominio>/health` responde `{"status":"ok","process":"api"}` y los dos servicios están activos.
- [ ] El panel abre, deja entrar y dice que está conectado.
- [ ] Un mensaje de prueba recibe respuesta.
- [ ] Los registros no repiten ningún error.

### Volver atrás

En el servicio, *Deployments → ⋮ → Rollback*, en `api` y en `worker`. Railway guarda la imagen anterior 72 horas en Hobby y 120 en Pro; después hay que volver a compilarla. Vuelven la imagen y las variables, **no la base**: una migración no se deshace, y no hace falta porque es compatible con el código anterior. Mueve después la rama `production` con un commit que revierta el cambio, o el siguiente despliegue lo traerá otra vez.

## Límite de gasto

Está en la página [*Usage* del espacio de trabajo](https://railway.com/workspace/usage) y vale para **todo** el espacio, no por proyecto.

| Límite | Qué hace | Valor inicial |
| --- | --- | --- |
| *Custom email alert* | Avisa por correo. No apaga nada | 15 USD |
| *Hard limit* | **Apaga todo, también la base**, hasta subirlo o empezar otro mes | 35 USD |

Los dos valores son una suposición: ajústalos con la primera factura, y deja el segundo en unas tres veces lo que gastes. Railway avisa además al 75 % y al 90 % del límite. Con el sistema apagado, Meta guarda los mensajes y los reintenta hasta por 7 días.

El gasto en modelos y en mensajes va aparte: pon también un tope en Groq y en OpenRouter. Meta cobra cada mensaje del bot.

## Avisos

Dos caminos, para que uno cubra al otro:

| Quién avisa | De qué | Por dónde |
| --- | --- | --- |
| El `worker` | Las señales de «Qué se vigila», en [arquitectura.md](arquitectura.md), y Postgres sin responder | `ALERTS_WEBHOOK_URL` |
| Railway | Un despliegue que falla y un proceso caído. En Pro, también los recursos | *Project Settings → Webhooks* y, en Pro, los monitores |

El `worker` no puede avisar de su propia caída: **sin los de Railway, un `worker` muerto pasa en silencio.** En *Project Settings → Webhooks* pon la dirección del chat, la de Discord esta vez sin `/slack`, y elige los eventos de despliegue fallido y proceso caído.

**En Hobby nadie avisa que se acaba la memoria o el disco.** Una vez por semana, abre las métricas de `api`, `worker` y `postgres`, y el uso del volumen de `postgres`, en los dos entornos. Si una base llena sus 5 GB, deja de recibir pedidos. En Pro, agrega en *Observability* monitores de memoria al 80 % y de disco de `postgres` al 80 %.

| Aviso | Qué mirar primero |
| --- | --- |
| Un cliente lleva mucho esperando turno | Si el `worker` está activo. Después, los modelos y el tope de turnos: `UPDATE system_settings SET max_concurrent_turns = …` |
| Las respuestas tardan | El registro «Un modelo no respondió» y su proveedor |
| Falla el modelo o el transcriptor | La página de estado de Groq y de OpenRouter, el saldo y los topes. El respaldo ya está atendiendo |
| Mensajes que no le llegaron al cliente | El panel, que dice a quién llamar. En los registros, el código de Meta |
| Tokens o mensajes por pedido | Qué cambió esa semana en los prompts o en los modelos |
| Conexiones a Postgres | Cuántas réplicas hay de cada servicio |
| Postgres no responde | El servicio `postgres`: disco, memoria y si se reinició |

## Recuperación

El objetivo es volver a cualquier momento de las últimas cuatro semanas. Lo da la recuperación de Railway a un punto en el tiempo, que guarda unas 4 semanas. Las copias diarias y semanales del volumen quedan como respaldo. **El bucket no tiene copias:** un archivo borrado no vuelve.

### Si la base se daña o se borra algo

Los ejemplos son de la primera vez: la base en uso es `postgres` y la nueva, `postgres2`. Mira cuál está en uso ahora en `inUse`, en `.railway/railway.ts`, y dale a la nueva un nombre que no exista.

1. **Detén `api` y `worker`** (*Deployments → ⋮ → Remove*). Meta reintenta lo que llegue mientras tanto.
2. **Restaura en una base nueva,** a un momento justo anterior al daño. La original no se toca:

   ```bash
   railway postgres pitr restore --service postgres --new-service-name postgres2 --at 2026-12-31T17:55:00Z
   ```

3. **Revisa los datos** con `railway connect postgres2`: los últimos pedidos y que `closy_app` exista.
4. **No repitas respuestas.** La base vuelve a un momento con mensajes por enviar y turnos por atender, que quizá ya salieron. En `postgres2`, antes de encender nada:

   ```sql
   BEGIN;
   UPDATE outbox_messages SET status = 'failed', last_error = 'restored' WHERE status = 'pending';
   UPDATE conversations SET turn_pending_since = NULL, turn_ready_at = NULL,
     turn_lease_id = NULL, turn_lease_expires_at = NULL, turn_attempts = 0
   WHERE turn_pending_since IS NOT NULL OR turn_lease_id IS NOT NULL;
   COMMIT;
   ```

   Lo que quedó fallido aparece en el panel, para llamar a ese cliente. El bot no responde los turnos borrados hasta que el cliente escriba otra vez.
5. **Cambia una por otra** en `.railway/railway.ts`, sin renombrar nada en Railway:

   ```ts
   production: { inUse: 'postgres2', kept: ['postgres'] },
   ```

   Corre `railway config plan`. Debe cambiar la dirección de la base en `api` y `worker`, y **no borrar ninguna**: si propone hacerlo, no lo apliques. Después, `railway config apply`.
6. **Despliega** `api` y `worker`, y haz la lista de «Después de cada despliegue». Guarda el cambio del archivo en un pull request, o el siguiente `apply` lo deshará.
7. **Activa otra vez la recuperación** en `postgres2`: no la hereda. Quita `postgres` de `kept` solo cuando ya no la necesites: eso la borra en el siguiente `apply`.
8. **Llama a los clientes** con pedidos posteriores al momento elegido: esos pedidos y sus mensajes ya no están, y Meta no los reenvía porque los dio por entregados.

### Ensayo

Una recuperación que nadie ha probado no cuenta. Antes de abrir producción, y después cada tres meses, haz los pasos 2 a 4 en `staging`, sin detener nada, y anota cuánto tardó. El SQL del paso 4 va solo en la base que acabas de restaurar. Al terminar, y antes del siguiente `apply`, borra en Railway el servicio de esa base, nunca el de `inUse`.

| Fecha | Entorno | Cuánto tardó | Quién |
| --- | --- | --- | --- |
| | | | |

### Si se filtra un secreto

Cámbialo en su origen, escríbelo en las variables compartidas y despliega de nuevo los dos servicios. `SESSION_SECRET` cierra todas las sesiones. `CREDENTIALS_ENCRYPTION_KEY` obliga a sellar otra vez el token de cada restaurante (D-68). `CLOSY_APP_PASSWORD` se cambia también en la base, con `\password closy_app`.
