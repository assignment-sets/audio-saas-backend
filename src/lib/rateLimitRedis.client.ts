import Redis from 'ioredis';
import { env } from '../config/env_setup/env';
import { logger } from '../config/logging_setup/logger';

const sharedOptions = {
  connectTimeout: 10_000,
  maxRetriesPerRequest: 3,
  keepAlive: 10_000,
  retryStrategy: (times: number) => Math.min(times * 200, 2_000),
};

export const rateLimitRedis = env.REDIS_URL
  ? new Redis(env.REDIS_URL, { ...sharedOptions, keyPrefix: 'audiosass:' })
  : new Redis({
      ...sharedOptions,
      host: env.RATE_LIMIT_REDIS_HOST,
      port: env.RATE_LIMIT_REDIS_PORT,
    });

rateLimitRedis.on('error', (err) => {
  logger.warn(
    { client: 'rateLimitRedis', err: err.message },
    'Redis connection error',
  );
});
