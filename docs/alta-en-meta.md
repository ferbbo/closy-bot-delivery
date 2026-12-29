# Alta de un restaurante en Meta

Cómo pasar de un restaurante sin nada a uno que recibe pedidos por WhatsApp. Lo hace una persona. Los pasos siguen la [documentación de Meta](https://developers.facebook.com/documentation/business-messaging/whatsapp/overview) del 29 de diciembre de 2026; el comando está probado contra una Meta falsa y **todavía no se ha corrido contra la real**: hazlo primero en `staging`, y corrige aquí lo que no coincida.

## Antes de empezar

### ¿De quién es el número?

Decide esto primero, porque puede costar semanas:

| Caso | Qué exige Meta |
| --- | --- |
| **Número nuevo, en una cuenta del negocio dueño de la app.** Recomendado para el piloto | Nada más que lo de esta guía |
| Número nuevo, en la cuenta de otro negocio | Acceso avanzado a los dos permisos: negocio verificado y [revisión de la app](https://developers.facebook.com/documentation/business-messaging/whatsapp/solution-providers/get-started-for-tech-providers) |
| El número que el restaurante ya usa en la app WhatsApp Business (**coexistencia**) | Lo anterior, ser Tech Provider y conectarlo con [Embedded Signup](https://developers.facebook.com/documentation/business-messaging/whatsapp/embedded-signup/onboarding-business-app-users), que este proyecto no tiene |

Con coexistencia, además, el bot no se entera de lo que el encargado escribe desde el celular y puede contestar encima (P-16). El comando rechaza un número que está en la app sin coexistencia: registrarlo podría sacarlo de ella.

### Una vez por entorno

`staging` y `production` tienen cada uno su app de Meta, porque el webhook y la clave que lo firma son de la app.

- [ ] **La app,** en el [panel de Meta](https://developers.facebook.com/apps), con el caso de uso «Connect with customers through WhatsApp». Su clave secreta es `WHATSAPP_APP_SECRET`.
- [ ] **La `api` desplegada,** con su dominio ([despliegue.md](despliegue.md)).
- [ ] **El webhook,** en *WhatsApp → Configuration*: la dirección `https://<dominio de la api>/webhooks/whatsapp`, el valor de `WHATSAPP_WEBHOOK_VERIFY_TOKEN`, y suscrito al campo **`messages`**.
- [ ] En `production`, **la app en modo Live:** en desarrollo, Meta no manda todos los webhooks.

### Por cada restaurante

- [ ] **La cuenta de mensajería** (antes, WABA) y su identificador.
- [ ] **El número,** agregado y verificado en WhatsApp Manager. No puede estar en uso en WhatsApp. En `staging` sirve el número de prueba que da Meta.
- [ ] **Un medio de pago** en la cuenta: Meta cobra cada mensaje del bot.
- [ ] **Un token** de un usuario del sistema con acceso a la app y a la cuenta, con los permisos `whatsapp_business_messaging` y `whatsapp_business_management`. El que muestra *API Setup* dura horas y no sirve. Elige el vencimiento más largo: cuando vence, el bot deja de contestar.
- [ ] **Un PIN** de seis cifras, inventado por ti, o el que ya tenga el número. Guárdalo en tu gestor de claves: sin él no se puede mover ni borrar el número.

## El archivo del restaurante

```json
{
  "name": "Hamburguesas La Prueba",
  "whatsappNumber": "573001234567",
  "appId": "1234567890",
  "messagingAccountId": "9876543210",
  "openingHours": [
    { "days": ["martes", "miércoles", "jueves"], "open": "11:00", "close": "22:00" },
    { "days": ["viernes", "sábado"], "open": "11:00", "close": "01:00" }
  ],
  "paymentMethods": ["cash", "nequi", "transfer"],
  "prepayment": "never",
  "policies": "No hacemos devoluciones de bebidas.",
  "faqs": [{ "question": "¿Tienen parqueadero?", "answer": "Sí, frente al local." }]
}
```

- **Ningún secreto va en el archivo.** El token y el PIN son variables, y solo para ese comando.
- **`name`** es el mismo que lleva el archivo del menú, letra por letra.
- **`openingHours`:** un `close` igual o anterior a `open` es del día siguiente. Un día que no aparece está cerrado.
- **`prepayment`:** `never`, `transfer_only` o `new_customers`. Si falta, `never`.
- **`policies` y `faqs`** pueden faltar. Es lo que el bot sabe del local, además del menú.
- Los topes y el monto que pide aprobación no van aquí: `save` no los toca.

## Los pasos

Los comandos corren **dentro del servicio `api`**, que ya tiene la base y la clave con que se cifra el token. Con otra `CREDENTIALS_ENCRYPTION_KEY`, el `worker` no podría abrirlo.

1. **Entra al servicio:** `railway ssh --service api --environment staging`, y después `bash`. Comprueba dónde estás: `printenv RAILWAY_ENVIRONMENT_NAME` debe decir el entorno que querías. Si no dice nada, esa sesión no tiene las variables del servicio: detente. Después, `cd /app/server`.
2. **Escribe los archivos** en `/tmp`, que se borra con el siguiente despliegue: `cat > /tmp/restaurante.json`, pega y termina con `Ctrl+D`. Igual con `/tmp/menu.json`.
3. **Guarda el restaurante.** Solo lee de Meta: revisa el token, sus permisos y que la cuenta tenga ese número. `read` evita que el token quede en el historial.

   ```bash
   read -rs WHATSAPP_ACCESS_TOKEN && export WHATSAPP_ACCESS_TOKEN
   node dist/main.onboard-restaurant.js save /tmp/restaurante.json
   ```

   Anota el identificador del número que muestra: lo piden los dos comandos siguientes. **Si dice que el bot ya contesta,** la cuenta ya mandaba sus mensajes a esta app, por ejemplo porque tiene otro restaurante: haz el paso 4 enseguida.
4. **Carga el menú y crea los accesos.** El formato está en el [README](../README.md).

   ```bash
   node dist/main.load-catalog.js <identificador> /tmp/menu.json
   node dist/main.staff-access.js create <identificador> ana.perez "Ana Pérez"
   ```

5. **Entra al panel** y revisa el menú. Si `save` dijo que el bot todavía no contesta, ningún cliente ha recibido nada.
6. **Conecta.** Registra el número y suscribe la app a sus mensajes. **Desde ese momento el bot contesta a quien escriba.**

   ```bash
   read -rs WHATSAPP_PIN && export WHATSAPP_PIN
   node dist/main.onboard-restaurant.js connect /tmp/restaurante.json
   ```

   Revisa que la dirección del webhook que muestra sea la de este entorno. No conecta si el archivo cambió desde `save`, o si falta un plato a la venta, una zona activa, un acceso al panel o el webhook de la app.
7. **Haz un pedido completo** desde otro teléfono, hasta marcarlo entregado y pagado en el panel.
8. **Borra los archivos y sal:** `rm /tmp/restaurante.json /tmp/menu.json` y `exit`.

En local es igual, con `pnpm restaurant:onboard save <archivo>` y las variables en `.env`.

## Después

| Para… | Haz |
| --- | --- |
| Cambiar el horario, los medios de pago o las políticas | Corrige el archivo y repite `save`. Necesita otra vez el token. Lo que quites del archivo se quita del restaurante |
| Cambiar un token que vence o que se filtró | `save` con el nuevo, y revoca el anterior en Meta. El `worker` usa el nuevo desde el siguiente mensaje |
| Seguir después de cambiar `CREDENTIALS_ENCRYPTION_KEY` | `save` de cada restaurante, con su token |
| Pasar el número a otra cuenta de Meta | Cambia `messagingAccountId`, `save` y `connect`. El identificador cambia; los pedidos y los clientes se conservan |
| Cambiar el número de WhatsApp | En la base, el `whatsapp_number` de ese restaurante; en el archivo, el mismo; y después `save` y `connect`. Sin lo primero, `save` lo rechaza, para no crear otro restaurante |
| Cambiar el nombre del restaurante | En la base, y después en los dos archivos. `save` lo rechaza, para no escribir un restaurante sobre otro |
| Que el bot deje de contestar | Quita el campo `messages` del webhook de la app. Detiene a todos los restaurantes de ese entorno |

## Si algo falla

Los dos pasos se pueden repetir: lo que ya quedó hecho no se repite. El comando dice qué revisar y muestra el [código de Meta](https://developers.facebook.com/documentation/business-messaging/whatsapp/support/error-codes).

| Código | Qué pasa |
| --- | --- |
| `133005` | El PIN no es el que ya tenía el número. Se cambia en WhatsApp Manager |
| `133016` | Más de 10 registros en 72 horas. Toca esperar otras 72 |
| `100` o `190` al revisar el token | El token, `appId` y `WHATSAPP_APP_SECRET` no son de la misma app |

| Quedó conectado, pero… | Mira |
| --- | --- |
| No llega nada a la `api` | La dirección del webhook, el campo `messages` y que la app esté en modo Live |
| «Webhook rechazado: la firma no es de Meta» | `WHATSAPP_APP_SECRET` |
| El bot no contesta | Los registros del `worker` y los mensajes fallidos en el panel |
