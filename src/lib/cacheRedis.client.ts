import Redis from 'ioredis';
import { env } from '../config/env_setup/env';
import { logger } from '../config/logging_setup/logger';

const sharedOptions = {
  connectTimeout: 10_000,
  maxRetriesPerRequest: 3,
  keepAlive: 10_000,
  retryStrategy: (times: number) => Math.min(times * 200, 2_000),
};

export const cacheRedis = env.REDIS_URL
  ? new Redis(env.REDIS_URL, { ...sharedOptions, keyPrefix: 'audiosass:' })
  : new Redis({
      ...sharedOptions,
      host: env.CACHE_REDIS_HOST,
      port: env.CACHE_REDIS_PORT,
    });

cacheRedis.on('error', (err) => {
  logger.warn(
    { client: 'cacheRedis', err: err.message },
    'Redis connection error',
  );
});
