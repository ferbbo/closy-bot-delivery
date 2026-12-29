// The project in Railway: `railway config plan` compares it with what exists and `apply` changes it.
// Nothing here deploys by itself. How to use it, step by step, is in docs/despliegue.md.
//
// `railway` is not a dependency of the repository: whoever runs the plan installs it (D-177).
import { bucket, database, defineRailway, github, project, service } from 'railway/iac';

/** Virginia: of the regions of Railway, the closest one to Bogotá. The bucket is next to it. */
const REGION = 'us-east4-eqdc4a';
const BUCKET_REGION = 'iad';

/**
 * `inUse` is the database that the api and the worker connect to; after a recovery, the restored
 * one (docs/despliegue.md). `kept` lists the databases that nobody uses but must not be lost.
 * The next `apply` DELETES any database that exists in Railway and is in neither of them.
 */
const DATABASES: Record<'staging' | 'production', { inUse: string; kept: string[] }> = {
  staging: { inUse: 'postgres', kept: [] },
  production: { inUse: 'postgres', kept: [] },
};

export default defineRailway((ctx) => {
  const isProduction = ctx.isEnvironment('production');
  const { inUse, kept } = DATABASES[isProduction ? 'production' : 'staging'];

  // The version of compose.yaml and of the CI. Without a minor version: point-in-time recovery needs
  // the image to keep moving.
  const databaseOf = (name: string) =>
    database(name, 'postgres', {
      image: 'ghcr.io/railwayapp-templates/postgres-ssl:16',
      region: REGION,
      volume: { region: REGION, backupSchedules: ['DAILY', 'WEEKLY'] },
    });
  const postgres = databaseOf(inUse);

  const files = bucket('files', {
    region: BUCKET_REGION,
    // Receipts and voice notes are personal data (docs/producto.md).
    expiryRules: [{ prefix: 'restaurantes/', days: 30 }],
  });

  // Both processes demand all of them to start in production (platform/config/app-config.ts).
  // The shared ones are written by a person, once per environment.
  const settings = {
    NODE_ENV: 'production',
    LOG_LEVEL: 'info',
    DATABASE_URL: `postgresql://closy_app:\${{shared.CLOSY_APP_PASSWORD}}@\${{${inUse}.PGHOST}}:\${{${inUse}.PGPORT}}/\${{${inUse}.PGDATABASE}}`,
    WHATSAPP_API_URL: 'https://graph.facebook.com',
    WHATSAPP_API_VERSION: ctx.shared.WHATSAPP_API_VERSION,
    WHATSAPP_APP_SECRET: ctx.shared.WHATSAPP_APP_SECRET,
    WHATSAPP_WEBHOOK_VERIFY_TOKEN: ctx.shared.WHATSAPP_WEBHOOK_VERIFY_TOKEN,
    GROQ_API_KEY: ctx.shared.GROQ_API_KEY,
    OPENROUTER_API_KEY: ctx.shared.OPENROUTER_API_KEY,
    AGENT_MODEL: ctx.shared.AGENT_MODEL,
    AGENT_FALLBACK_MODEL: ctx.shared.AGENT_FALLBACK_MODEL,
    TRANSCRIBER_MODEL: ctx.shared.TRANSCRIBER_MODEL,
    INJECTION_GUARD_MODEL: ctx.shared.INJECTION_GUARD_MODEL,
    DECIDER_MODEL: ctx.shared.DECIDER_MODEL,
    BUCKET_ENDPOINT: '${{files.ENDPOINT}}',
    BUCKET_REGION: '${{files.REGION}}',
    BUCKET_NAME: '${{files.BUCKET}}',
    BUCKET_ACCESS_KEY_ID: '${{files.ACCESS_KEY_ID}}',
    BUCKET_SECRET_ACCESS_KEY: '${{files.SECRET_ACCESS_KEY}}',
    SESSION_SECRET: ctx.shared.SESSION_SECRET,
    CREDENTIALS_ENCRYPTION_KEY: ctx.shared.CREDENTIALS_ENCRYPTION_KEY,
    ALERTS_WEBHOOK_URL: ctx.shared.ALERTS_WEBHOOK_URL,
    // Only for the command before the deployment. The processes do not read it.
    DATABASE_MIGRATION_URL: postgres.env.DATABASE_URL,
  };

  const processOf = (name: 'api' | 'worker') =>
    service(name, {
      // Staging follows `main`, once its CI passes. Production follows a branch that a person moves
      // to a commit that already worked in staging.
      source: github('ferbbo/closy-bot-delivery', {
        branch: isProduction ? 'production' : 'main',
        checkSuites: !isProduction,
      }),
      build: {
        builder: 'DOCKERFILE',
        dockerfilePath: 'Dockerfile',
        watchPatterns: [
          '/apps/**',
          '/Dockerfile',
          '/package.json',
          '/pnpm-*.yaml',
          '/tsconfig.base.json',
        ],
      },
      start: `node dist/main.${name}.js`,
      env: settings,
      // One of each: wrong passwords are counted in the memory of the api, and two workers would
      // send each notice of the signals twice. Turns are safe with more (D-18).
      replicas: { [REGION]: 1 },
      deploy: {
        // Both services do it, because each one deploys on its own: whoever comes second waits up to
        // 10 s and finds nothing to apply. If it fails, the version that was running goes on.
        preDeployCommand: ['node node_modules/prisma/build/index.js migrate deploy'],
        preDeployTimeoutSeconds: 300,
        healthcheckPath: '/health',
        healthcheckTimeout: 60,
        // Without Postgres they do not start: they have to try until it comes back.
        restartPolicyType: 'ALWAYS',
        // More than the 30 s that a process takes at most to end what it is doing.
        drainingSeconds: 40,
        sleepApplication: false,
      },
    });

  return project('closy-delivery', {
    // Railway writes its own in the database, also the ones of point-in-time recovery.
    variables: {
      ignore: ['RAILWAY_*', ...[inUse, ...kept].map((name) => `${name}/*`)],
    },
    resources: [postgres, ...kept.map(databaseOf), files, processOf('api'), processOf('worker')],
  });
});
