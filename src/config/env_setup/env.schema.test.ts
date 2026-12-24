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
  APP_AWS_REGION: 'ap-south-1',
  APP_S3_BUCKET_NAME: 'bucket',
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

  it('allows APP_SQS_TRANSCODE_QUEUE_URL to be unset or a valid URL', () => {
    expect(
      envSchema.parse(validBaseEnv).APP_SQS_TRANSCODE_QUEUE_URL,
    ).toBeUndefined();
    const url = 'https://sqs.ap-south-1.amazonaws.com/123456789012/test-queue';
    expect(
      envSchema.parse({ ...validBaseEnv, APP_SQS_TRANSCODE_QUEUE_URL: url })
        .APP_SQS_TRANSCODE_QUEUE_URL,
    ).toBe(url);
  });

  it('requires APP_AWS_ACCESS_KEY_ID and APP_AWS_SECRET_ACCESS_KEY to be both set or both omitted', () => {
    const omitted = envSchema.parse(validBaseEnv);
    expect(omitted.APP_AWS_ACCESS_KEY_ID).toBeUndefined();
    expect(omitted.APP_AWS_SECRET_ACCESS_KEY).toBeUndefined();

    const whitespace = envSchema.parse({
      ...validBaseEnv,
      APP_AWS_ACCESS_KEY_ID: '   ',
      APP_AWS_SECRET_ACCESS_KEY: '',
    });
    expect(whitespace.APP_AWS_ACCESS_KEY_ID).toBeUndefined();
    expect(whitespace.APP_AWS_SECRET_ACCESS_KEY).toBeUndefined();

    const both = envSchema.parse({
      ...validBaseEnv,
      APP_AWS_ACCESS_KEY_ID: 'AKIAEXAMPLE',
      APP_AWS_SECRET_ACCESS_KEY: 'secret-example',
    });
    expect(both.APP_AWS_ACCESS_KEY_ID).toBe('AKIAEXAMPLE');
    expect(both.APP_AWS_SECRET_ACCESS_KEY).toBe('secret-example');

    expect(() =>
      envSchema.parse({
        ...validBaseEnv,
        APP_AWS_ACCESS_KEY_ID: 'AKIAEXAMPLE',
      }),
    ).toThrow(/APP_AWS_ACCESS_KEY_ID/);

    expect(() =>
      envSchema.parse({
        ...validBaseEnv,
        APP_AWS_SECRET_ACCESS_KEY: 'secret-example',
      }),
    ).toThrow(/APP_AWS_SECRET_ACCESS_KEY/);
  });

  it('requires APP_AWS_ACCESS_KEY_ID and APP_AWS_SECRET_ACCESS_KEY in production', () => {
    expect(() =>
      envSchema.parse({
        ...validBaseEnv,
        NODE_ENV: 'production',
      }),
    ).toThrow(/required in production/);

    const validProd = envSchema.parse({
      ...validBaseEnv,
      NODE_ENV: 'production',
      APP_AWS_ACCESS_KEY_ID: 'AKIAEXAMPLE',
      APP_AWS_SECRET_ACCESS_KEY: 'secret-example',
    });
    expect(validProd.APP_AWS_ACCESS_KEY_ID).toBe('AKIAEXAMPLE');
  });

  it('rejects mismatched region between APP_AWS_REGION and APP_SQS_TRANSCODE_QUEUE_URL', () => {
    expect(() =>
      envSchema.parse({
        ...validBaseEnv,
        APP_AWS_REGION: 'us-east-1',
        APP_SQS_TRANSCODE_QUEUE_URL:
          'https://sqs.ap-south-1.amazonaws.com/123456789012/test-queue',
      }),
    ).toThrow(/must match APP_AWS_REGION/);
  });

  it('allows REDIS_URL to be unset, empty string, or a valid rediss:// URL', () => {
    expect(envSchema.parse(validBaseEnv).REDIS_URL).toBeUndefined();
    expect(
      envSchema.parse({ ...validBaseEnv, REDIS_URL: '   ' }).REDIS_URL,
    ).toBeUndefined();
    const redisUrl = 'rediss://default:token@example.upstash.io:6379';
    expect(
      envSchema.parse({ ...validBaseEnv, REDIS_URL: redisUrl }).REDIS_URL,
    ).toBe(redisUrl);
  });

  it('allows CRON_SECRET to be unset, empty string, or a valid string', () => {
    expect(envSchema.parse(validBaseEnv).CRON_SECRET).toBeUndefined();
    expect(
      envSchema.parse({ ...validBaseEnv, CRON_SECRET: '  ' }).CRON_SECRET,
    ).toBeUndefined();
    expect(
      envSchema.parse({ ...validBaseEnv, CRON_SECRET: 'my-cron-secret' })
        .CRON_SECRET,
    ).toBe('my-cron-secret');
  });

  it('allows split Redis host/port vars to be omitted when REDIS_URL is set', () => {
    const {
      REDIS_HOST,
      REDIS_PORT,
      ENGAGEMENT_REDIS_HOST,
      ENGAGEMENT_REDIS_PORT,
      RATE_LIMIT_REDIS_HOST,
      RATE_LIMIT_REDIS_PORT,
      CACHE_REDIS_HOST,
      CACHE_REDIS_PORT,
      ...withoutSplitRedis
    } = validBaseEnv;
    const redisUrl = 'rediss://default:token@example.upstash.io:6379';
    const parsed = envSchema.parse({
      ...withoutSplitRedis,
      REDIS_URL: redisUrl,
    });
    expect(parsed.REDIS_URL).toBe(redisUrl);
    expect(parsed.REDIS_HOST).toBeUndefined();
  });
});
