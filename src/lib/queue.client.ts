// src/lib/queue.client.ts
import { SQSClient, SendMessageCommand } from '@aws-sdk/client-sqs';
import { env } from '../config/env_setup/env';

const sqsClient = new SQSClient({ region: env.AWS_REGION });

export interface TranscodeJobPayload {
  trackId: string;
  rawAudioUrl: string;
  outboxId: string;
}

export const sendTranscodeJob = async (
  payload: TranscodeJobPayload,
): Promise<void> => {
  if (!env.SQS_TRANSCODE_QUEUE_URL) {
    throw new Error(
      'SQS_TRANSCODE_QUEUE_URL is not configured. Run terraform apply in backend/infra/ and set it in env.',
    );
  }

  await sqsClient.send(
    new SendMessageCommand({
      QueueUrl: env.SQS_TRANSCODE_QUEUE_URL,
      MessageBody: JSON.stringify(payload),
    }),
  );
};
