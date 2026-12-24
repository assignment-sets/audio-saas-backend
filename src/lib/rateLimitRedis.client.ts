import Redis from 'ioredis';
import { env } from '../config/env_setup/env';

export const rateLimitRedis = env.REDIS_URL
  ? new Redis(env.REDIS_URL, { keyPrefix: 'audiosass:' })
  : new Redis({
      host: env.RATE_LIMIT_REDIS_HOST,
      port: env.RATE_LIMIT_REDIS_PORT,
    });
