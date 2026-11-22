// src/config/logging_setup/logger.ts ~annotator~
import pino from 'pino';
import { env } from '../env_setup/env';

const isTest = env.NODE_ENV === 'test';

const level = isTest || !env.LOG_ENABLED ? 'silent' : env.LOG_LEVEL;

const getTransport = () => {
  if (isTest || !env.LOG_ENABLED || env.LOG_FORMAT === 'json') {
    return undefined;
  }

  if (env.LOG_FORMAT === 'compact') {
    return {
      target: 'pino-pretty',
      options: {
        colorize: true,
        singleLine: true,
        ignore: 'pid,hostname,time,service',
      },
    };
  }

  return {
    target: 'pino-pretty',
    options: {
      colorize: true,
      translateTime: 'HH:MM:ss',
      ignore: 'pid,hostname',
    },
  };
};

export const logger = pino({
  // If it's test or logging is disabled, silence logs completely.
  level,

  // Format according to centralized LOG_FORMAT (compact | pretty | json)
  transport: getTransport(),

  base: {
    service: 'api',
  },
});
