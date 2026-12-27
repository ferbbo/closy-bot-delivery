import type { AppConfig } from '../config/app-config.js';
import type { AppLogger } from '../logging/app-logger.js';
import { AccessTokenVault } from './access-token-vault.js';
import { FakeWhatsAppClient } from './fake-whatsapp-client.js';
import { MetaWhatsAppClient } from './meta-whatsapp-client.js';
import type { WhatsAppClient } from './whatsapp-client.js';

export interface WhatsAppConnection {
  client: WhatsAppClient;
  vault: AccessTokenVault;
}

/** In local development no restaurant has a token of Meta, and nothing needs one. */
class SimulatedVault extends AccessTokenVault {
  override open(): string {
    return 'simulated';
  }
}

/**
 * Meta, or its fake version if a setting is missing. It cannot happen in production: there the
 * process does not start without all of them (D-30).
 */
export function connectWhatsApp(config: AppConfig, logger: AppLogger): WhatsAppConnection {
  const { WHATSAPP_API_URL, WHATSAPP_API_VERSION, CREDENTIALS_ENCRYPTION_KEY } = config;
  if (WHATSAPP_API_URL && WHATSAPP_API_VERSION && CREDENTIALS_ENCRYPTION_KEY) {
    return {
      client: new MetaWhatsAppClient({
        apiUrl: WHATSAPP_API_URL,
        apiVersion: WHATSAPP_API_VERSION,
      }),
      vault: new AccessTokenVault(CREDENTIALS_ENCRYPTION_KEY),
    };
  }
  logger.warn('Falta configurar WhatsApp: los mensajes se simulan y no le llegan a nadie');
  return { client: new FakeWhatsAppClient(), vault: new SimulatedVault('simulated') };
}
