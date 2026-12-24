// src/queues/workers/user.worker.ts ~annotator~
import { prisma } from '../../lib/prisma';
import { management } from '../../lib/auth0.client';
import { fgaClient } from '../../lib/fga.client';
import { logger } from '../../config/logging_setup/logger';

/**
 * Idempotent cleanup for user deletion across OpenFGA, Auth0, and Postgres.
 */
export const runUserCleanup = async (userId: string): Promise<void> => {
  logger.info({ userId }, 'UserCleanup: Starting cleanup process');

  // 1. OpenFGA Cleanup
  try {
    const { tuples } = await fgaClient.read({ user: `user:${userId}` });

    // Ensure tuples is an array and has items before mapping
    if (tuples && tuples.length > 0) {
      await fgaClient.write({
        deletes: tuples.map((t) => ({
          user: t.key.user,
          relation: t.key.relation,
          object: t.key.object,
        })),
      });
      logger.info({ userId }, 'UserCleanup: OpenFGA tuples purged');
    } else {
      logger.info({ userId }, 'UserCleanup: No OpenFGA tuples found to purge');
    }
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : String(error);
    logger.error(
      { err: message, userId },
      'UserCleanup: OpenFGA cleanup failed (Non-blocking)',
    );
  }

  // 2. Auth0 Permanent Deletion
  try {
    await management.users.delete(userId);
    logger.info({ userId }, 'UserCleanup: Auth0 record deleted');
  } catch (error: unknown) {
    // Defensive check for Auth0 error structure
    if (error !== null && typeof error === 'object') {
      const err = error as Record<string, unknown>;
      const statusCode = err.statusCode || err.status;

      if (statusCode === 404) {
        logger.info(
          { userId },
          'UserCleanup: Auth0 record already gone (404), skipping...',
        );
      } else {
        logger.error(
          { err: err.message || 'Unknown Auth0 error', userId },
          'UserCleanup: Auth0 deletion failed',
        );
        throw error;
      }
    } else {
      // Fallback for weird error types
      logger.error({ userId }, 'UserCleanup: Critical Auth0 error occurred');
      throw error;
    }
  }

  // 3. Database Hard Delete (Triggers Cascade)
  try {
    // Naturally idempotent: deleteMany doesn't throw if 0 records match
    const result = await prisma.user.deleteMany({
      where: { id: userId },
    });

    if (result.count > 0) {
      logger.info(
        { userId },
        'UserCleanup: Database record and relations purged',
      );
    } else {
      logger.info(
        { userId },
        'UserCleanup: Database record already purged, skipping...',
      );
    }
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : String(error);
    logger.error(
      { err: message, userId },
      'UserCleanup: DB hard delete failed',
    );
    throw error;
  }
};
