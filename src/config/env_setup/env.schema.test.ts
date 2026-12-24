import { describe, it, expect } from 'vitest';
import { envSchema } from './env.schema';

const validBaseEnv = {
  NODE_ENV: 'test',
  PORT: '3000',
  DATABASE_URL: 'https://db.example.com',
  FGA_API_URL: 'https://fga.example.com',
  FGA_STORE_ID: 'store_1',
  FGA_MODEL_ID: 'model_1',
  FGA_TOKEN_ISSUER: 'issuer',
  FGA_API_AUD: 'aud',
  FGA_CLIENT_ID: 'client_id',
  FGA_CLIENT_SECRET: 'client_secret',
  AUTH0_AUDIENCE: 'https://api.example.com',
  AUTH0_DOMAIN: 'example.auth0.com',
  AUTH0_CLIENT_ID: 'auth0_client_id',
  AUTH0_SECRET: 'auth0_secret',
  AUTH0_TOKEN_SIGNING_ALGO: 'RS256',
  AUTH0_INTERNAL_SYNC_SECRET: 'sync_secret',
  REDIS_HOST: 'localhost',
  REDIS_PORT: '6379',
  ENGAGEMENT_REDIS_HOST: 'localhost',
  ENGAGEMENT_REDIS_PORT: '6380',
  RATE_LIMIT_REDIS_HOST: 'localhost',
  RATE_LIMIT_REDIS_PORT: '6381',
  CACHE_REDIS_HOST: 'localhost',
  CACHE_REDIS_PORT: '6382',
  AWS_REGION: 'us-east-1',
  S3_BUCKET_NAME: 'bucket',
  AUD_WEBHOOK_SECRET: 'webhook_secret',
};

describe('envSchema CACHE_ENABLED', () => {
  it('defaults CACHE_ENABLED to true when unset', () => {
    const parsed = envSchema.parse(validBaseEnv);
    expect(parsed.CACHE_ENABLED).toBe(true);
  });

  it('parses CACHE_ENABLED="true" as true', () => {
    const parsed = envSchema.parse({ ...validBaseEnv, CACHE_ENABLED: 'true' });
    expect(parsed.CACHE_ENABLED).toBe(true);
  });

  it('parses CACHE_ENABLED="false" as false', () => {
    const parsed = envSchema.parse({ ...validBaseEnv, CACHE_ENABLED: 'false' });
    expect(parsed.CACHE_ENABLED).toBe(false);
  });

  it('allows SQS_TRANSCODE_QUEUE_URL to be unset or a valid URL', () => {
    expect(
      envSchema.parse(validBaseEnv).SQS_TRANSCODE_QUEUE_URL,
    ).toBeUndefined();
    const url = 'https://sqs.ap-south-1.amazonaws.com/123456789012/test-queue';
    expect(
      envSchema.parse({ ...validBaseEnv, SQS_TRANSCODE_QUEUE_URL: url })
        .SQS_TRANSCODE_QUEUE_URL,
    ).toBe(url);
  });
});
