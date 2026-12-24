import Redis from 'ioredis';
import { env } from '../config/env_setup/env';

export const engagementRedis = env.REDIS_URL
  ? new Redis(env.REDIS_URL, { keyPrefix: 'audiosass:' })
  : new Redis({
      host: env.ENGAGEMENT_REDIS_HOST,
      port: env.ENGAGEMENT_REDIS_PORT,
    });
