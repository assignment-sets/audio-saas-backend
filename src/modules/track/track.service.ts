import { prisma } from '../../lib/prisma';
import type {
  CreateTrackInput,
  UpdateTrackInput,
  TrackWithRelations,
  TrackWithEngagement,
} from './track.schema';
import { NotFoundError, ForbiddenError } from '../../lib/errors';
import { fgaClient } from '../../lib/fga.client';
import { OutboxStatus, Prisma, type Track } from '@prisma/client';
import { OutboxIntentTypes } from '../../config/constants/constants';
import { runTrackOutbox } from '../../queues/workers/track.worker';
import { PutObjectCommand } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import crypto from 'crypto';
import { logger } from '../../config/logging_setup/logger';
import { s3Client, BUCKET_NAME } from '../../lib/s3.client';
import { engagementRedis } from '../../lib/engagementRedis.client';
import { cacheRedis } from '../../lib/cacheRedis.client';
import { env } from '../../config/env_setup/env';

const mapTrackWithMetadata = (
  track: any,
  allowDraftAlbum: boolean,
): TrackWithEngagement => {
  const { likes, artist, album, ...rest } = track;
  const isVisibleAlbum =
    album &&
    album.deletedAt === null &&
    (allowDraftAlbum || album.status === 'PUBLISHED');
  return {
    ...rest,
    artistName: artist?.artistName ?? '',
    albumTitle: isVisibleAlbum ? (album.title ?? null) : null,
    coverArtUrl: isVisibleAlbum ? (album.coverArtUrl ?? null) : null,
    isLiked: likes ? likes.length > 0 : false,
  };
};

export const getTracksByArtist = async (
  artistId: string,
  userId: string | null,
  limit: number,
  cursor?: string,
): Promise<{
  tracks: TrackWithEngagement[];
  nextCursor: string | null;
  hasMore: boolean;
}> => {
  const take = limit + 1;
  const tracksRaw = await prisma.track.findMany({
    take,
    skip: cursor ? 1 : undefined,
    cursor: cursor ? { id: cursor } : undefined,
    where: {
      artistId,
      state: 'ready', // Don't leak processing or failed tracks
    },
    include: {
      artist: { select: { artistName: true } },
      album: {
        select: {
          title: true,
          coverArtUrl: true,
          status: true,
          deletedAt: true,
        },
      },
      likes: userId
        ? {
            where: { userId },
            select: { userId: true },
          }
        : undefined,
    },
    orderBy: { id: 'asc' },
  });

  const hasMore = tracksRaw.length > limit;
  const data = hasMore ? tracksRaw.slice(0, limit) : tracksRaw;
  const nextCursor =
    hasMore && data.length > 0 ? data[data.length - 1]!.id : null;

  const tracks = data.map((track) => mapTrackWithMetadata(track, false));

  return {
    tracks,
    nextCursor,
    hasMore,
  };
};

export const getTrackById = async (
  userId: string,
  id: string,
): Promise<TrackWithRelations> => {
  // FGA Check: Only those who can edit/manage the track can view its internal details
  const { allowed } = await fgaClient.check({
    user: `user:${userId}`,
    relation: 'can_edit',
    object: `track:${id}`,
  });

  if (!allowed)
    throw new ForbiddenError('Not authorized to view internal track details');

  const cacheKey = `track:metadata:${id}`;
  let rawTrack: any = null;

  if (env.CACHE_ENABLED) {
    try {
      const cached = await cacheRedis.get(cacheKey);
      if (cached) {
        rawTrack = JSON.parse(cached);
      }
    } catch (error) {
      // Fail silently on cache read error
    }
  }

  if (!rawTrack) {
    const track = await prisma.track.findUnique({
      where: { id },
      include: {
        artist: { select: { artistName: true, id: true } },
        album: { select: { title: true, id: true } },
      },
    });

    if (!track || track.state === 'deleted')
      throw new NotFoundError('Track not found');

    rawTrack = track;

    if (env.CACHE_ENABLED) {
      try {
        await cacheRedis.set(cacheKey, JSON.stringify(rawTrack), 'EX', 86400); // 24h TTL
      } catch (error) {
        // Fail silently on cache write error
      }
    }
  }

  // Hydrate likes dynamically at request time
  const likeRecord = await prisma.trackLike.findUnique({
    where: {
      userId_trackId: {
        userId,
        trackId: id,
      },
    },
    select: { userId: true },
  });

  return {
    ...rawTrack,
    isLiked: !!likeRecord,
  };
};

export const createTrack = async (
  userId: string,
  data: CreateTrackInput,
): Promise<Track> => {
  // 1. FGA Check
  const { allowed } = await fgaClient.check({
    user: `user:${userId}`,
    relation: 'can_manage',
    object: `artist_profile:${data.artistId}`,
  });

  if (!allowed)
    throw new ForbiddenError('Not authorized to add tracks for this artist');

  // 2. Transaction: State & Outbox Persistence
  const { track, outboxTask } = await prisma.$transaction(async (tx) => {
    const newTrack = await tx.track.create({
      data: {
        artistId: data.artistId,
        albumId: data.albumId,
        title: data.title,
        trackNumber: data.trackNumber,
        durationSeconds: data.durationSeconds,
        audioUrl: data.audioUrl,
        state: 'processing',
      },
    });

    const task = await tx.outbox.create({
      data: {
        type: OutboxIntentTypes.CREATE_TRACK,
        payload: { trackId: newTrack.id, artistId: data.artistId },
        status: OutboxStatus.PENDING,
      },
    });

    return { track: newTrack, outboxTask: task };
  });

  try {
    await runTrackOutbox(outboxTask.id);
  } catch (queueError: unknown) {
    // We don't throw here because the DB is already updated.
    // The reconciliation/sweeper will pick up the PENDING outbox row later.
    const msg =
      queueError instanceof Error ? queueError.message : String(queueError);
    logger.error(
      { err: msg, trackId: track.id, outboxId: outboxTask.id },
      'Failed to push to transcode queue. Outbox will handle fallback.',
    );
  }

  // Invalidate artist profile cache
  await invalidateArtistProfileCache(data.artistId);

  return track;
};

export const processTranscodeWebhook = async (
  trackId: string,
  outboxId: string,
  status: 'success' | 'failed',
  audioUrl?: string, // 👈 Captured parameter
  error?: string,
): Promise<void> => {
  if (status === 'success') {
    if (!audioUrl)
      throw new Error(
        'Missing audioUrl payload from successful transcode event',
      );

    await prisma.$transaction([
      // 1. Swap raw upload path with the absolute streaming HLS master playlist URL
      prisma.track.update({
        where: { id: trackId },
        data: {
          state: 'ready',
          audioUrl: audioUrl, // 👈 Saves streaming source to db
        },
      }),
      // 2. Clear out the transactional outbox task
      prisma.outbox.update({
        where: { id: outboxId },
        data: { status: OutboxStatus.COMPLETED },
      }),
    ]);
  } else {
    await prisma.$transaction([
      // 1. Move the track status to failed so UI can notify the artist
      prisma.track.update({
        where: { id: trackId },
        data: { state: 'failed' },
      }),
      // 2. Mark the outbox record as failed along with its trace logs
      prisma.outbox.update({
        where: { id: outboxId },
        data: {
          status: OutboxStatus.FAILED,
          lastError: error || 'Unknown transcode error',
        },
      }),
    ]);
  }
};

export const updateTrack = async (
  userId: string,
  trackId: string,
  data: UpdateTrackInput,
): Promise<Track> => {
  // 1. User must be able to edit the specific track
  const { allowed } = await fgaClient.check({
    user: `user:${userId}`,
    relation: 'can_edit',
    object: `track:${trackId}`,
  });

  if (!allowed) throw new ForbiddenError('Not authorized to edit this track');

  const updatedTrack = await prisma.track.update({
    where: { id: trackId },
    data,
  });

  try {
    await cacheRedis.del(`track:metadata:${trackId}`);
    await invalidateArtistProfileCache(updatedTrack.artistId);
  } catch (error) {
    // Fail silently on cache eviction error
  }

  return updatedTrack;
};

export const deleteTrack = async (
  userId: string,
  trackId: string,
): Promise<void> => {
  const { allowed } = await fgaClient.check({
    user: `user:${userId}`,
    relation: 'can_delete',
    object: `track:${trackId}`,
  });

  if (!allowed) throw new ForbiddenError('Not authorized to delete this track');

  // 1. Transaction: Create Outbox Intent & Update State
  const { outboxTask, track } = await prisma.$transaction(async (tx) => {
    // Hide it from UI immediately
    const updated = await tx.track.update({
      where: { id: trackId },
      data: { state: 'deleted' },
    });

    const task = await tx.outbox.create({
      data: {
        type: OutboxIntentTypes.DELETE_TRACK,
        payload: { trackId },
        status: OutboxStatus.PENDING,
      },
    });

    return { outboxTask: task, track: updated };
  });

  try {
    await cacheRedis.del(`track:metadata:${trackId}`);
    await invalidateArtistProfileCache(track.artistId);
  } catch (error) {
    // Fail silently on cache eviction error
  }

  // 2. Run outbox cleanup directly
  try {
    await runTrackOutbox(outboxTask.id);
  } catch (error: unknown) {
    logger.error(
      { err: error, trackId, outboxId: outboxTask.id },
      'Failed to queue delete job immediately, outbox will catch it later',
    );
  }
};

// ==========================================
// LISTENER ACTIONS (High Volume)
// ==========================================

export const recordPlay = async (
  userId: string | null,
  trackId: string,
  durationPlayedSeconds: string | number,
): Promise<void> => {
  const payload = JSON.stringify({
    userId,
    trackId,
    durationPlayedSeconds: Number(durationPlayedSeconds),
    playedAt: new Date().toISOString(),
  });

  await engagementRedis.rpush('engagement:track-plays', payload);
};

export const likeTrack = async (
  userId: string,
  trackId: string,
): Promise<void> => {
  // Same warning as recordPlay. Batching is safer at scale.
  // Using upsert ensures idempotency (clicking like twice doesn't crash).
  await prisma.trackLike.upsert({
    where: {
      userId_trackId: { userId, trackId },
    },
    update: {}, // Do nothing if it exists
    create: {
      userId,
      trackId,
    },
  });
};

export const unlikeTrack = async (
  userId: string,
  trackId: string,
): Promise<void> => {
  try {
    await prisma.trackLike.delete({
      where: {
        userId_trackId: { userId, trackId },
      },
    });
  } catch (error: unknown) {
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === 'P2025'
    ) {
      return; // Ignore if it doesn't exist
    }
    throw error;
  }
};

export const generateAudioUploadUrl = async (
  userId: string,
  artistId: string,
  fileName: string,
  contentType: string,
  fileSize: number, // Checked via Zod, passed here for potential future use/logging
): Promise<{ url: string; key: string }> => {
  // 1. FGA Check: Can this user edit/manage this artist?
  const { allowed } = await fgaClient.check({
    user: `user:${userId}`,
    relation: 'can_manage',
    object: `artist_profile:${artistId}`,
  });

  if (!allowed) {
    throw new ForbiddenError('Not authorized to upload audio for this artist');
  }

  // 2. Key Generation: Never trust user filenames. Extract extension and generate a UUID.
  const fileExtension = fileName.split('.').pop()?.toLowerCase() || 'bin';
  // Use crypto.randomUUID() natively available in Node
  const key = `raw-tracks/${artistId}/${crypto.randomUUID()}.${fileExtension}`;

  // 3. S3 Command Preparation
  const command = new PutObjectCommand({
    Bucket: BUCKET_NAME,
    Key: key,
    ContentType: contentType,
    // Optional: add metadata to track who uploaded it
    Metadata: {
      userId,
      originalFileName: fileName,
    },
  });

  // 4. Generate the URL (Expires in 5 minutes)
  try {
    const url = await getSignedUrl(s3Client, command, { expiresIn: 300 });
    return { url, key };
  } catch (error: unknown) {
    // Log internally, keep the user-facing error clean
    console.error('S3 Presign Error:', error);
    throw new Error('Failed to generate upload URL');
  }
};

type PlayEvent = {
  userId?: string | null;
  trackId: string;
  durationPlayedSeconds: number;
  playedAt?: string;
};

export const processBatchPlays = async (plays: PlayEvent[]): Promise<void> => {
  if (plays.length === 0) return;

  const uniqueTrackIds = Array.from(new Set(plays.map((p) => p.trackId)));
  const uniqueUserIds = Array.from(
    new Set(plays.map((p) => p.userId).filter((id): id is string => !!id)),
  );

  // Parallel lookup of existing tracks and users to satisfy foreign key constraints
  const [existingTracks, existingUsers] = await Promise.all([
    prisma.track.findMany({
      where: { id: { in: uniqueTrackIds } },
      select: { id: true },
    }),
    prisma.user.findMany({
      where: { id: { in: uniqueUserIds } },
      select: { id: true },
    }),
  ]);

  const existingTrackIdsSet = new Set(existingTracks.map((t) => t.id));
  const existingUserIdsSet = new Set(existingUsers.map((u) => u.id));

  // Filter out plays for deleted tracks, and anonymize plays for deleted users
  const sanitizedPlays = plays
    .filter((play) => existingTrackIdsSet.has(play.trackId))
    .map((play) => ({
      userId:
        play.userId && existingUserIdsSet.has(play.userId) ? play.userId : null,
      trackId: play.trackId,
      durationPlayedSeconds: play.durationPlayedSeconds,
      playedAt: play.playedAt ? new Date(play.playedAt) : new Date(),
    }));

  if (sanitizedPlays.length === 0) {
    logger.info('All plays in batch were skipped due to deleted tracks.');
    return;
  }

  await prisma.trackPlay.createMany({
    data: sanitizedPlays,
  });
};

export const flushQueuedTrackPlays = async (
  batchSize = 1000,
): Promise<{ processed: number }> => {
  const rawPlays = await engagementRedis.lrange(
    'engagement:track-plays',
    0,
    batchSize - 1,
  );
  if (rawPlays.length === 0) return { processed: 0 };

  const plays: PlayEvent[] = [];
  for (const raw of rawPlays) {
    try {
      const parsed = JSON.parse(raw) as PlayEvent;
      if (parsed && typeof parsed.trackId === 'string') {
        plays.push(parsed);
      } else {
        logger.warn({ raw }, 'Skipping malformed play event payload');
      }
    } catch {
      logger.warn({ raw }, 'Skipping invalid JSON play event payload');
    }
  }

  await processBatchPlays(plays);
  await engagementRedis.ltrim('engagement:track-plays', rawPlays.length, -1);

  return { processed: rawPlays.length };
};

export const getTracksByArtistDashboard = async (
  userId: string,
  artistId: string,
  limit: number,
  cursor?: string,
): Promise<{
  tracks: TrackWithEngagement[];
  nextCursor: string | null;
  hasMore: boolean;
}> => {
  // 1. Check FGA permissions for managing the artist profile
  const { allowed } = await fgaClient.check({
    user: `user:${userId}`,
    relation: 'can_manage',
    object: `artist_profile:${artistId}`,
  });

  if (!allowed) {
    throw new ForbiddenError(
      'Not authorized to view the dashboard tracks for this artist profile',
    );
  }

  const take = limit + 1;
  const tracksRaw = await prisma.track.findMany({
    take,
    skip: cursor ? 1 : undefined,
    cursor: cursor ? { id: cursor } : undefined,
    where: {
      artistId,
      state: { not: 'deleted' },
    },
    include: {
      artist: { select: { artistName: true } },
      album: {
        select: {
          title: true,
          coverArtUrl: true,
          status: true,
          deletedAt: true,
        },
      },
      likes: {
        where: { userId },
        select: { userId: true },
      },
    },
    orderBy: { id: 'asc' },
  });

  const hasMore = tracksRaw.length > limit;
  const data = hasMore ? tracksRaw.slice(0, limit) : tracksRaw;
  const nextCursor =
    hasMore && data.length > 0 ? data[data.length - 1]!.id : null;

  const tracks = data.map((track) => mapTrackWithMetadata(track, true));

  return {
    tracks,
    nextCursor,
    hasMore,
  };
};

const invalidateArtistProfileCache = async (artistId: string) => {
  try {
    const artist = await prisma.artistProfile.findUnique({
      where: { id: artistId },
      select: { artistName: true },
    });
    if (artist) {
      await cacheRedis.del(`artist:profile:v2:${artist.artistName}`);
    }
  } catch (error) {
    // Fail silently on cache eviction error
  }
};
