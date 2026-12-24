import { prisma } from '../../lib/prisma';
import { fgaClient } from '../../lib/fga.client';
import { logger } from '../../config/logging_setup/logger';
import { OutboxIntentTypes } from '../../config/constants/constants';
import { FgaPlatformNames } from '../../config/constants/constants';

// Prisma enum import
import { OutboxStatus, type Outbox } from '@prisma/client';

const SUPPORTED_INTENTS = [
  OutboxIntentTypes.CREATE_ARTIST_PROFILE,
  OutboxIntentTypes.APPOINT_ARTIST_MANAGER,
  OutboxIntentTypes.REVOKE_ARTIST_MANAGER,
];

export const runArtistOutbox = async (outboxId: string): Promise<void> => {
  // 1. Fetch the "Ticket" from Postgres
  const task = await prisma.outbox.findUnique({
    where: { id: outboxId },
  });

  // 2. Guard: Does it exist? Is it already done?
  if (!task || task.status === OutboxStatus.COMPLETED) {
    return;
  }

  // 3. Guard: Can THIS worker handle this intent?
  if (!SUPPORTED_INTENTS.includes(task.type as OutboxIntentTypes)) {
    logger.warn(
      { outboxId, type: task.type },
      'Worker cannot handle this intent type. Skipping.',
    );
    return;
  }

  // 4. NOW we lock it into processing state
  await prisma.outbox.update({
    where: { id: outboxId },
    data: {
      status: OutboxStatus.PROCESSING,
      attempts: { increment: 1 },
    },
  });

  try {
    // 5. Execute the specific logic
    if (task.type === OutboxIntentTypes.CREATE_ARTIST_PROFILE) {
      // Payload is typed as unknown in Prisma Json, so we cast it safely
      const { userId, profileId } = task.payload as {
        userId: string;
        profileId: string;
      };

      await fgaClient.write({
        writes: [
          {
            user: `user:${userId}`,
            relation: 'owner',
            object: `artist_profile:${profileId}`,
          },
          {
            user: `platform:${FgaPlatformNames.MAIN_APP}`,
            relation: 'platform_ref',
            object: `artist_profile:${profileId}`,
          },
        ],
      });
    } else if (task.type === OutboxIntentTypes.APPOINT_ARTIST_MANAGER) {
      const { artistId, userId } = task.payload as {
        artistId: string;
        userId: string;
      };

      await fgaClient.write({
        writes: [
          {
            user: `user:${userId}`,
            relation: 'manager',
            object: `artist_profile:${artistId}`,
          },
        ],
      });
    } else if (task.type === OutboxIntentTypes.REVOKE_ARTIST_MANAGER) {
      const { artistId, userId } = task.payload as {
        artistId: string;
        userId: string;
      };

      await fgaClient.write({
        deletes: [
          {
            user: `user:${userId}`,
            relation: 'manager',
            object: `artist_profile:${artistId}`,
          },
        ],
      });
    }

    // 6. Success - Mark as completed
    await prisma.outbox.update({
      where: { id: outboxId },
      data: { status: OutboxStatus.COMPLETED },
    });

    logger.info(
      { outboxId, type: task.type },
      'Outbox task completed successfully',
    );
  } catch (error: any) {
    logger.error({ err: error.message, outboxId }, 'Outbox task failed');

    // 7. Saga rollback directly on failure
    await handlePermanentFailure(task);

    throw error;
  }
};

/**
 * Cleanup logic if the job fails all retries (The Saga Compensating Transaction)
 */
async function handlePermanentFailure(task: Outbox) {
  const { id: outboxId, type, payload } = task;

  try {
    if (type === OutboxIntentTypes.CREATE_ARTIST_PROFILE) {
      const { profileId } = payload as { profileId: string };

      // Delete the "Ghost" profile because permissions could not be established
      await prisma.artistProfile.delete({
        where: { id: profileId },
      });

      await prisma.outbox.update({
        where: { id: outboxId },
        data: {
          status: OutboxStatus.FAILED_AND_ROLLED_BACK,
          lastError: 'Max retries reached. Profile deleted.',
        },
      });

      logger.warn(
        { profileId },
        'SAGA: Deleted artist profile due to permanent FGA failure',
      );
    } else if (type === OutboxIntentTypes.APPOINT_ARTIST_MANAGER) {
      const { artistId, userId } = payload as {
        artistId: string;
        userId: string;
      };

      // Rollback: delete the manager record since permissions failed
      await prisma.artistManager.delete({
        where: {
          artistId_userId: { artistId, userId },
        },
      });

      await prisma.outbox.update({
        where: { id: outboxId },
        data: {
          status: OutboxStatus.FAILED_AND_ROLLED_BACK,
          lastError: 'Max retries reached. DB manager record rolled back.',
        },
      });

      logger.warn(
        { artistId, userId },
        'SAGA: Removed database manager record due to permanent FGA failure',
      );
    } else if (type === OutboxIntentTypes.REVOKE_ARTIST_MANAGER) {
      const { artistId, userId } = payload as {
        artistId: string;
        userId: string;
      };

      // Rollback: re-insert DB record since FGA deletion failed (active FGA tuple remains)
      await prisma.artistManager.upsert({
        where: {
          artistId_userId: { artistId, userId },
        },
        update: {},
        create: { artistId, userId },
      });

      await prisma.outbox.update({
        where: { id: outboxId },
        data: {
          status: OutboxStatus.FAILED_AND_ROLLED_BACK,
          lastError: 'Max retries reached. Restored DB manager record.',
        },
      });

      logger.warn(
        { artistId, userId },
        'SAGA: Re-created database manager record due to permanent FGA deletion failure',
      );
    }
  } catch (rollbackError: any) {
    logger.error(
      { err: rollbackError.message, outboxId },
      'SAGA: Failed to rollback database record',
    );
  }
}
