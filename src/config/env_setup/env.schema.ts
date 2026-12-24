// src/config/env_setup/env.schema.ts ~annotator~
import { z } from 'zod';

const emptyToUndefined = (v: unknown) =>
  typeof v === 'string' && v.trim() === '' ? undefined : v;

export const envSchema = z.object({
  NODE_ENV: z.enum(['production', 'test', 'development']),
  PORT: z.coerce.number().int().positive(),

  // DB postgres
  DATABASE_URL: z.url(),

  // FGA
  FGA_API_URL: z.url(),
  FGA_STORE_ID: z.string(),
  FGA_MODEL_ID: z.string(),
  FGA_TOKEN_ISSUER: z.string(),
  FGA_API_AUD: z.string(),
  FGA_CLIENT_ID: z.string(),
  FGA_CLIENT_SECRET: z.string(),

  // Auth0
  AUTH0_AUDIENCE: z.string(),
  AUTH0_DOMAIN: z.string(),
  AUTH0_CLIENT_ID: z.string(),
  AUTH0_SECRET: z.string(),
  AUTH0_TOKEN_SIGNING_ALGO: z.string(),
  AUTH0_INTERNAL_SYNC_SECRET: z.string(),

  // Redis
  REDIS_URL: z.preprocess(emptyToUndefined, z.string().url().optional()),
  REDIS_HOST: z.preprocess(emptyToUndefined, z.string().optional()),
  REDIS_PORT: z.preprocess(
    emptyToUndefined,
    z.coerce.number().int().positive().optional(),
  ),
  ENGAGEMENT_REDIS_HOST: z.preprocess(emptyToUndefined, z.string().optional()),
  ENGAGEMENT_REDIS_PORT: z.preprocess(
    emptyToUndefined,
    z.coerce.number().int().positive().optional(),
  ),
  RATE_LIMIT_REDIS_HOST: z.preprocess(emptyToUndefined, z.string().optional()),
  RATE_LIMIT_REDIS_PORT: z.preprocess(
    emptyToUndefined,
    z.coerce.number().int().positive().optional(),
  ),
  CACHE_REDIS_HOST: z.preprocess(emptyToUndefined, z.string().optional()),
  CACHE_REDIS_PORT: z.preprocess(
    emptyToUndefined,
    z.coerce.number().int().positive().optional(),
  ),
  CACHE_ENABLED: z
    .string()
    .transform((val) => val.trim().toLowerCase() !== 'false')
    .default(true),

  // AWS / S3 / SQS
  AWS_REGION: z.string(),
  S3_BUCKET_NAME: z.string(),
  SQS_TRANSCODE_QUEUE_URL: z.preprocess(
    (v) => (typeof v === 'string' && v.trim() === '' ? undefined : v),
    z.string().url().optional(),
  ),

  // Webhook secrets
  AUD_WEBHOOK_SECRET: z.string(),

  // Cron secret
  CRON_SECRET: z.preprocess(emptyToUndefined, z.string().optional()),

  // Stripe
  STRIPE_SECRET_KEY: z.string().optional(),
  STRIPE_WEBHOOK_SECRET: z.string().optional(),

  STRIPE_LITE_PRICE_ID: z.string().optional(),
  STRIPE_PRO_PRICE_ID: z.string().optional(),
  STRIPE_API_PRICE_ID: z.string().optional(),

  STRIPE_METER_EVENT_NAME: z.string().optional(),

  STRIPE_PORTAL_CONFIG_ID: z.string().optional(),
  STRIPE_SUCCESS_URL: z.string().url().default('http://localhost:5173/'),
  STRIPE_CANCEL_URL: z.string().url().default('http://localhost:5173/'),

  // Centralized Observability & Logging Controls (observability.env)
  OBS_TELEMETRY_ENABLED: z
    .string()
    .transform((val) => val === 'true')
    .default(false),
  OBS_LOG_SHIPPING_ENABLED: z
    .string()
    .transform((val) => val === 'true')
    .default(false),
  LOG_ENABLED: z
    .string()
    .transform((val) => val !== 'false')
    .default(true),
  LOG_LEVEL: z
    .enum(['silent', 'error', 'warn', 'info', 'debug'])
    .default('info'),
  LOG_FORMAT: z.enum(['compact', 'pretty', 'json']).default('pretty'),

  DD_TRACE_ENABLED: z
    .string()
    .transform((val) => val === 'true')
    .default(false),
  DD_SERVICE: z.string().default('audio-sass-backend'),
  DD_ENV: z.string().default('development'),
  DD_VERSION: z.string().default('1.0.0'),
  DD_AGENT_HOST: z.string().default('127.0.0.1'),
  DD_TRACE_AGENT_PORT: z.string().default('8126'),
});

export type EnvConfig = z.infer<typeof envSchema>;
