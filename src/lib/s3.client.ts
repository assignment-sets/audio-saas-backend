import { S3Client } from '@aws-sdk/client-s3';
import { env } from '../config/env_setup/env.js';

const credentials =
  env.APP_AWS_ACCESS_KEY_ID && env.APP_AWS_SECRET_ACCESS_KEY
    ? {
        accessKeyId: env.APP_AWS_ACCESS_KEY_ID,
        secretAccessKey: env.APP_AWS_SECRET_ACCESS_KEY,
      }
    : undefined;

export const s3Client = new S3Client({
  region: env.APP_AWS_REGION,
  // Explicit AWS endpoint bypasses Neon-injected AWS_ENDPOINT_URL_S3 / AWS_ENDPOINT_URL.
  endpoint: `https://s3.${env.APP_AWS_REGION}.amazonaws.com`,
  ...(credentials ? { credentials } : {}),
});

export const BUCKET_NAME = env.APP_S3_BUCKET_NAME;
