import { z } from 'zod';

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

/** Their values never appear in the logs. A new secret goes here, not in the list below. */
const secretVariables = {
  DATABASE_URL: z.url({ protocol: /^postgres(ql)?$/ }),
  WHATSAPP_APP_SECRET: text,
  WHATSAPP_WEBHOOK_VERIFY_TOKEN: text,
  GROQ_API_KEY: text,
  OPENROUTER_API_KEY: text,
  BUCKET_ACCESS_KEY_ID: text,
  BUCKET_SECRET_ACCESS_KEY: text,
  SESSION_SECRET: text,
  CREDENTIALS_ENCRYPTION_KEY: text,
};

/** Required in production; optional elsewhere, where fake versions stand in for them. */
const serviceVariables = {
  ...secretVariables,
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

const productionSchema = z.object({ ...processVariables, ...serviceVariables });
const localSchema = productionSchema.partial(
  Object.fromEntries(Object.keys(serviceVariables).map((name) => [name, true])) as Record<
    keyof typeof serviceVariables,
    true
  >,
);

export type AppConfig = z.infer<typeof localSchema>;

export type AppConfigResult = { ok: true; config: AppConfig } | { ok: false; problems: string[] };

export const APP_CONFIG_VARIABLES = Object.keys(productionSchema.shape);

/** The secret values of a configuration, for the logs to hide. */
export function secretsOf(config: AppConfig): string[] {
  return (Object.keys(secretVariables) as (keyof typeof secretVariables)[]).flatMap(
    (name) => config[name] ?? [],
  );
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
