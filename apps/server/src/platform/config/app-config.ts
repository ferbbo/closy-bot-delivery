import { z } from 'zod';

import { MINIMUM_SECRET_LENGTH } from '../logging/redact.js';

/**
 * Startup contract of the api and worker processes. A new variable is added here and in
 * `.env.example`, in the same commit; a test keeps both lists equal.
 */
const processVariables = {
  // Without a default: assuming "development" would skip the production checks.
  NODE_ENV: z.enum(['development', 'test', 'production']),
  PORT: z.coerce.number().int().min(1).max(65_535).default(3000),
  LOG_LEVEL: z.enum(['debug', 'info', 'warn', 'error']).default('info'),
};

const text = z.string();
const httpUrl = z.url({ protocol: /^https?$/ });

/** Their values never appear in the logs. A new secret goes here, not in `serviceVariables`. */
const secretVariables = (secret: z.ZodString) => ({
  DATABASE_URL: z.url({ protocol: /^postgres(ql)?$/ }),
  WHATSAPP_APP_SECRET: secret,
  WHATSAPP_WEBHOOK_VERIFY_TOKEN: secret,
  GROQ_API_KEY: secret,
  OPENROUTER_API_KEY: secret,
  BUCKET_ACCESS_KEY_ID: secret,
  BUCKET_SECRET_ACCESS_KEY: secret,
  SESSION_SECRET: secret,
  CREDENTIALS_ENCRYPTION_KEY: secret,
  // Whoever has this address can write in the chat.
  ALERTS_WEBHOOK_URL: httpUrl,
});

const serviceVariables = {
  WHATSAPP_API_URL: httpUrl,
  WHATSAPP_API_VERSION: text,
  AGENT_MODEL: text,
  AGENT_FALLBACK_MODEL: text,
  TRANSCRIBER_MODEL: text,
  INJECTION_GUARD_MODEL: text,
  DECIDER_MODEL: text,
  BUCKET_ENDPOINT: httpUrl,
  BUCKET_REGION: text,
  BUCKET_NAME: text,
};

/** Services are required in production; elsewhere they are optional, because fakes replace them. */
const productionSchema = z.object({
  ...processVariables,
  ...secretVariables(text.min(MINIMUM_SECRET_LENGTH)),
  ...serviceVariables,
});
const localSchema = z.object({
  ...processVariables,
  ...z.object({ ...secretVariables(text), ...serviceVariables }).partial().shape,
});

export type AppConfig = z.infer<typeof localSchema>;

/** Injection token of the validated configuration. Nobody else reads `process.env`. */
export const APP_CONFIG = Symbol('APP_CONFIG');

export type AppConfigResult = { ok: true; config: AppConfig } | { ok: false; problems: string[] };

export const APP_CONFIG_VARIABLES = Object.keys(productionSchema.shape);

/** The secret values of a configuration, for the logs to hide. */
export function secretsOf(config: AppConfig): string[] {
  const names = Object.keys(secretVariables(text)) as (keyof ReturnType<typeof secretVariables>)[];
  return names.flatMap((name) => config[name] ?? []);
}

export function parseAppConfig(env: Record<string, string | undefined>): AppConfigResult {
  // An empty value in `.env` means "not configured".
  const configured = Object.fromEntries(
    Object.entries(env).filter(([, value]) => value !== undefined && value !== ''),
  );
  const schema = configured.NODE_ENV === 'production' ? productionSchema : localSchema;
  const result = schema.safeParse(configured);
  if (result.success) {
    return { ok: true, config: result.data };
  }
  // Only the name and the rule: the received value may be a secret.
  return {
    ok: false,
    problems: result.error.issues.map((issue) => {
      const name = issue.path.join('.');
      return `${name}: ${name in configured ? issue.message : 'falta'}`;
    }),
  };
}
