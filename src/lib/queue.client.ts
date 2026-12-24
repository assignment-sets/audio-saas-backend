// src/lib/queue.client.ts
import { SQSClient, SendMessageCommand } from '@aws-sdk/client-sqs';
import { env } from '../config/env_setup/env';

const credentials =
  env.APP_AWS_ACCESS_KEY_ID && env.APP_AWS_SECRET_ACCESS_KEY
    ? {
        accessKeyId: env.APP_AWS_ACCESS_KEY_ID,
        secretAccessKey: env.APP_AWS_SECRET_ACCESS_KEY,
      }
    : undefined;

const sqsClient = new SQSClient({
  region: env.APP_AWS_REGION,
  // Explicit AWS endpoint bypasses Neon-injected AWS_ENDPOINT_URL.
  endpoint: `https://sqs.${env.APP_AWS_REGION}.amazonaws.com`,
  ...(credentials ? { credentials } : {}),
});

export interface TranscodeJobPayload {
  trackId: string;
  rawAudioUrl: string;
  outboxId: string;
}

export const sendTranscodeJob = async (
  payload: TranscodeJobPayload,
): Promise<void> => {
  if (!env.APP_SQS_TRANSCODE_QUEUE_URL) {
    throw new Error(
      'APP_SQS_TRANSCODE_QUEUE_URL is not configured. Run terraform apply in backend/infra/ and set it in env.',
    );
  }

  await sqsClient.send(
    new SendMessageCommand({
      QueueUrl: env.APP_SQS_TRANSCODE_QUEUE_URL,
      MessageBody: JSON.stringify(payload),
    }),
  );
};
