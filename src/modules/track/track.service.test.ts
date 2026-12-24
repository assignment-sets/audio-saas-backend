import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import * as trackService from './track.service';
import { prisma } from '../../lib/prisma';
import { fgaClient } from '../../lib/fga.client';
import { cacheRedis } from '../../lib/cacheRedis.client';
import { engagementRedis } from '../../lib/engagementRedis.client';
import { runTrackOutbox } from '../../queues/workers/track.worker';
import { logger } from '../../config/logging_setup/logger';
import { env } from '../../config/env_setup/env';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { NotFoundError, ForbiddenError } from '../../lib/errors';
import { Prisma } from '@prisma/client';

vi.mock('../../queues/workers/track.worker', () => ({
  runTrackOutbox: vi.fn(),
}));

describe('TrackService Unit Tests', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    env.CACHE_ENABLED = true;
  });

  describe('getTracksByArtist', () => {
    it('should retrieve only ready tracks and map isLiked correctly', async () => {
      const mockTracks = [
        {
          id: 'track_1',
          title: 'Song A',
          state: 'ready',
          likes: [{ userId: 'user_1' }],
        },
        { id: 'track_2', title: 'Song B', state: 'ready', likes: [] },
      ];

      vi.mocked(prisma.track.findMany).mockResolvedValueOnce(mockTracks as any);

      const result = await trackService.getTracksByArtist(
        'artist_1',
        'user_1',
        10,
      );

      expect(prisma.track.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { artistId: 'artist_1', state: 'ready' },
        }),
      );
      expect(result.tracks[0].isLiked).toBe(true);
      expect(result.tracks[1].isLiked).toBe(false);
      expect(result.hasMore).toBe(false);
      expect(result.nextCursor).toBeNull();
    });

    it('should support guest users (userId = null) without querying likes', async () => {
      const mockTracks = [{ id: 'track_1', title: 'Song A', state: 'ready' }];
      vi.mocked(prisma.track.findMany).mockResolvedValueOnce(mockTracks as any);

      const result = await trackService.getTracksByArtist('artist_1', null, 10);

      expect(prisma.track.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          include: expect.objectContaining({ likes: undefined }),
        }),
      );
      expect(result.tracks[0].isLiked).toBe(false);
    });

    it('should map artistName and hide draft/deleted album metadata on public artist tracks', async () => {
      vi.mocked(prisma.track.findMany).mockResolvedValueOnce([
        {
          id: 't1',
          title: 'Pub Track',
          state: 'ready',
          artist: { artistName: 'Artist A' },
          album: {
            title: 'Public Album',
            coverArtUrl: 'https://example.com/pub.jpg',
            status: 'PUBLISHED',
            deletedAt: null,
          },
          likes: [],
        },
        {
          id: 't2',
          title: 'Draft Track',
          state: 'ready',
          artist: { artistName: 'Artist A' },
          album: {
            title: 'Draft Album',
            coverArtUrl: 'https://example.com/draft.jpg',
            status: 'DRAFT',
            deletedAt: null,
          },
          likes: [],
        },
      ] as any);

      const result = await trackService.getTracksByArtist('artist_1', null, 10);

      expect(result.tracks[0]).toMatchObject({
        artistName: 'Artist A',
        albumTitle: 'Public Album',
        coverArtUrl: 'https://example.com/pub.jpg',
        isLiked: false,
      });
      expect(result.tracks[1]).toMatchObject({
        artistName: 'Artist A',
        albumTitle: null,
        coverArtUrl: null,
        isLiked: false,
      });
    });

    it('should handle cursor pagination and return hasMore and nextCursor when more tracks exist', async () => {
      const mockTracks = [
        { id: 'track_2', title: 'Song B', state: 'ready', likes: [] },
        { id: 'track_3', title: 'Song C', state: 'ready', likes: [] },
        { id: 'track_4', title: 'Song D', state: 'ready', likes: [] },
      ];
      vi.mocked(prisma.track.findMany).mockResolvedValueOnce(mockTracks as any);

      const result = await trackService.getTracksByArtist(
        'artist_1',
        'user_1',
        2,
        'track_1',
      );

      expect(prisma.track.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          take: 3,
          skip: 1,
          cursor: { id: 'track_1' },
        }),
      );
      expect(result.tracks).toHaveLength(2);
      expect(result.hasMore).toBe(true);
      expect(result.nextCursor).toBe('track_3');
    });
  });

  describe('getTrackById', () => {
    it('should throw ForbiddenError if user cannot edit the track', async () => {
      vi.mocked(fgaClient.check).mockResolvedValueOnce({
        allowed: false,
      } as any);

      await expect(
        trackService.getTrackById('user_1', 'track_1'),
      ).rejects.toThrow(ForbiddenError);
    });

    it('should throw NotFoundError if track is not found', async () => {
      vi.mocked(fgaClient.check).mockResolvedValueOnce({
        allowed: true,
      } as any);
      vi.mocked(cacheRedis.get).mockResolvedValueOnce(null);
      vi.mocked(prisma.track.findUnique).mockResolvedValueOnce(null);

      await expect(
        trackService.getTrackById('user_1', 'track_1'),
      ).rejects.toThrow(NotFoundError);
    });

    it('should retrieve track from database and cache it on cache miss', async () => {
      const mockTrack = {
        id: 'track_1',
        title: 'Song A',
        state: 'ready',
        artist: { artistName: 'Artist A', id: 'artist_1' },
        album: null,
      };

      vi.mocked(fgaClient.check).mockResolvedValueOnce({
        allowed: true,
      } as any);
      vi.mocked(cacheRedis.get).mockResolvedValueOnce(null);
      vi.mocked(prisma.track.findUnique).mockResolvedValueOnce(
        mockTrack as any,
      );
      vi.mocked(prisma.trackLike.findUnique).mockResolvedValueOnce({
        userId: 'user_1',
      } as any);

      const result = await trackService.getTrackById('user_1', 'track_1');

      expect(prisma.track.findUnique).toHaveBeenCalledWith({
        where: { id: 'track_1' },
        include: {
          artist: { select: { artistName: true, id: true } },
          album: { select: { title: true, id: true } },
        },
      });
      expect(cacheRedis.set).toHaveBeenCalledWith(
        'track:metadata:track_1',
        JSON.stringify(mockTrack),
        'EX',
        86400,
      );
      expect(result.isLiked).toBe(true);
    });

    it('should throw NotFoundError if track is soft-deleted', async () => {
      vi.mocked(fgaClient.check).mockResolvedValueOnce({
        allowed: true,
      } as any);
      vi.mocked(cacheRedis.get).mockResolvedValueOnce(null);
      vi.mocked(prisma.track.findUnique).mockResolvedValueOnce({
        id: 'track_1',
        state: 'deleted',
      } as any);

      await expect(
        trackService.getTrackById('user_1', 'track_1'),
      ).rejects.toThrow(NotFoundError);
    });

    it('should return cached track without querying DB and hydrate isLiked as false when not liked', async () => {
      const cachedTrack = {
        id: 'track_1',
        title: 'Cached Song',
        state: 'ready',
        artist: { artistName: 'Artist A', id: 'artist_1' },
        album: null,
      };
      vi.mocked(fgaClient.check).mockResolvedValueOnce({
        allowed: true,
      } as any);
      vi.mocked(cacheRedis.get).mockResolvedValueOnce(
        JSON.stringify(cachedTrack),
      );
      vi.mocked(prisma.trackLike.findUnique).mockResolvedValueOnce(null);

      const result = await trackService.getTrackById('user_1', 'track_1');

      expect(prisma.track.findUnique).not.toHaveBeenCalled();
      expect(cacheRedis.set).not.toHaveBeenCalled();
      expect(result).toEqual({ ...cachedTrack, isLiked: false });
    });

    it('should fall back to DB when cache read/write fails', async () => {
      const mockTrack = {
        id: 'track_1',
        title: 'Song A',
        state: 'ready',
        artist: { artistName: 'Artist A', id: 'artist_1' },
        album: null,
      };
      vi.mocked(fgaClient.check).mockResolvedValueOnce({
        allowed: true,
      } as any);
      vi.mocked(cacheRedis.get).mockRejectedValueOnce(new Error('Redis down'));
      vi.mocked(prisma.track.findUnique).mockResolvedValueOnce(
        mockTrack as any,
      );
      vi.mocked(cacheRedis.set).mockRejectedValueOnce(new Error('Redis down'));
      vi.mocked(prisma.trackLike.findUnique).mockResolvedValueOnce(null);

      const result = await trackService.getTrackById('user_1', 'track_1');

      expect(result).toEqual({ ...mockTrack, isLiked: false });
    });

    it('should bypass cache read and write when CACHE_ENABLED is false', async () => {
      env.CACHE_ENABLED = false;
      const mockTrack = {
        id: 'track_1',
        title: 'Song A',
        state: 'ready',
        artist: { artistName: 'Artist A', id: 'artist_1' },
        album: null,
      };
      vi.mocked(fgaClient.check).mockResolvedValueOnce({
        allowed: true,
      } as any);
      vi.mocked(prisma.track.findUnique).mockResolvedValueOnce(
        mockTrack as any,
      );
      vi.mocked(prisma.trackLike.findUnique).mockResolvedValueOnce(null);

      const result = await trackService.getTrackById('user_1', 'track_1');

      expect(cacheRedis.get).not.toHaveBeenCalled();
      expect(cacheRedis.set).not.toHaveBeenCalled();
      expect(prisma.track.findUnique).toHaveBeenCalledTimes(1);
      expect(result).toEqual({ ...mockTrack, isLiked: false });
    });
  });

  describe('createTrack', () => {
    it('should throw ForbiddenError if user cannot manage artist profile', async () => {
      vi.mocked(fgaClient.check).mockResolvedValueOnce({
        allowed: false,
      } as any);

      await expect(
        trackService.createTrack('user_1', {
          artistId: 'artist_1',
          title: 'Song A',
          durationSeconds: 180,
          audioUrl: 's3://path',
        }),
      ).rejects.toThrow(ForbiddenError);
    });

    it('should create track in processing state, create outbox task, and queue transcode job', async () => {
      const mockTrack = { id: 'track_1', artistId: 'artist_1' } as any;
      const mockOutbox = { id: 'outbox_1' } as any;

      vi.mocked(fgaClient.check).mockResolvedValueOnce({
        allowed: true,
      } as any);
      vi.mocked(prisma.track.create).mockResolvedValueOnce(mockTrack);
      vi.mocked(prisma.outbox.create).mockResolvedValueOnce(mockOutbox);
      vi.mocked(prisma.artistProfile.findUnique).mockResolvedValueOnce({
        artistName: 'Artist A',
      } as any);

      const result = await trackService.createTrack('user_1', {
        artistId: 'artist_1',
        title: 'Song A',
        durationSeconds: 180,
        audioUrl: 's3://path',
      });

      expect(prisma.track.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          state: 'processing',
          title: 'Song A',
        }),
      });
      expect(prisma.outbox.create).toHaveBeenCalled();
      expect(runTrackOutbox).toHaveBeenCalled();
      expect(cacheRedis.del).toHaveBeenCalledWith('artist:profile:v2:Artist A');
      expect(result).toEqual(mockTrack);
    });

    it('should not throw when queueing transcode job fails and should still return track', async () => {
      const mockTrack = { id: 'track_1', artistId: 'artist_1' } as any;
      const mockOutbox = { id: 'outbox_1' } as any;

      vi.mocked(fgaClient.check).mockResolvedValueOnce({
        allowed: true,
      } as any);
      vi.mocked(prisma.track.create).mockResolvedValueOnce(mockTrack);
      vi.mocked(prisma.outbox.create).mockResolvedValueOnce(mockOutbox);
      vi.mocked(runTrackOutbox).mockRejectedValueOnce(
        new Error('Queue offline'),
      );
      vi.mocked(prisma.artistProfile.findUnique).mockResolvedValueOnce(null);

      const result = await trackService.createTrack('user_1', {
        artistId: 'artist_1',
        title: 'Song A',
        durationSeconds: 180,
        audioUrl: 's3://path',
      });

      expect(logger.error).toHaveBeenCalled();
      expect(cacheRedis.del).not.toHaveBeenCalled();
      expect(result).toEqual(mockTrack);
    });
  });

  describe('processTranscodeWebhook', () => {
    it('should set track state to ready on webhook success', async () => {
      await trackService.processTranscodeWebhook(
        'track_1',
        'outbox_1',
        'success',
        'https://hls-path.m3u8',
      );

      expect(prisma.track.update).toHaveBeenCalledWith({
        where: { id: 'track_1' },
        data: { state: 'ready', audioUrl: 'https://hls-path.m3u8' },
      });
      expect(prisma.outbox.update).toHaveBeenCalledWith({
        where: { id: 'outbox_1' },
        data: { status: 'COMPLETED' },
      });
    });

    it('should set track state to failed on webhook failure', async () => {
      await trackService.processTranscodeWebhook(
        'track_1',
        'outbox_1',
        'failed',
        undefined,
        'Transcode error description',
      );

      expect(prisma.track.update).toHaveBeenCalledWith({
        where: { id: 'track_1' },
        data: { state: 'failed' },
      });
      expect(prisma.outbox.update).toHaveBeenCalledWith({
        where: { id: 'outbox_1' },
        data: { status: 'FAILED', lastError: 'Transcode error description' },
      });
    });

    it('should throw if status is success but audioUrl is missing', async () => {
      await expect(
        trackService.processTranscodeWebhook('track_1', 'outbox_1', 'success'),
      ).rejects.toThrow(
        'Missing audioUrl payload from successful transcode event',
      );
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    it('should default lastError when status is failed and error is omitted', async () => {
      await trackService.processTranscodeWebhook(
        'track_1',
        'outbox_1',
        'failed',
      );

      expect(prisma.outbox.update).toHaveBeenCalledWith({
        where: { id: 'outbox_1' },
        data: { status: 'FAILED', lastError: 'Unknown transcode error' },
      });
    });
  });

  describe('recordPlay', () => {
    it('should push play event details to Redis queue', async () => {
      await trackService.recordPlay('user_1', 'track_1', 120);

      expect(engagementRedis.rpush).toHaveBeenCalledWith(
        'engagement:track-plays',
        expect.stringContaining('"trackId":"track_1"'),
      );
    });

    it('should support guest plays (userId = null) and coerce string duration to number', async () => {
      await trackService.recordPlay(null, 'track_1', '90');

      const [, rawPayload] = vi.mocked(engagementRedis.rpush).mock.calls[0];
      const parsed = JSON.parse(rawPayload as string);
      expect(parsed.userId).toBeNull();
      expect(parsed.trackId).toBe('track_1');
      expect(parsed.durationPlayedSeconds).toBe(90);
      expect(parsed.playedAt).toBeDefined();
    });
  });

  describe('generateAudioUploadUrl', () => {
    it('should throw ForbiddenError if user cannot manage artist profile', async () => {
      vi.mocked(fgaClient.check).mockResolvedValueOnce({
        allowed: false,
      } as any);

      await expect(
        trackService.generateAudioUploadUrl(
          'user_1',
          'artist_1',
          'song.mp3',
          'audio/mpeg',
          5000000,
        ),
      ).rejects.toThrow(ForbiddenError);
    });

    it('should generate S3 presigned URL for upload', async () => {
      vi.mocked(fgaClient.check).mockResolvedValueOnce({
        allowed: true,
      } as any);

      const result = await trackService.generateAudioUploadUrl(
        'user_1',
        'artist_1',
        'song.MP3',
        'audio/mpeg',
        5000000,
      );

      expect(result.url).toBe('https://mock-s3-signed-url.com');
      expect(result.key).toMatch(/^raw-tracks\/artist_1\/.+\.mp3$/);
    });

    it('should fallback to bin extension when filename ends with a dot', async () => {
      vi.mocked(fgaClient.check).mockResolvedValueOnce({
        allowed: true,
      } as any);

      const result = await trackService.generateAudioUploadUrl(
        'user_1',
        'artist_1',
        'song.',
        'audio/mpeg',
        5000000,
      );

      expect(result.key).toMatch(/^raw-tracks\/artist_1\/.+\.bin$/);
    });

    it('should throw clean error if S3 getSignedUrl fails', async () => {
      vi.mocked(fgaClient.check).mockResolvedValueOnce({
        allowed: true,
      } as any);
      vi.mocked(getSignedUrl).mockRejectedValueOnce(new Error('AWS error'));

      await expect(
        trackService.generateAudioUploadUrl(
          'user_1',
          'artist_1',
          'song.mp3',
          'audio/mpeg',
          5000000,
        ),
      ).rejects.toThrow('Failed to generate upload URL');
    });
  });

  describe('updateTrack', () => {
    it('should throw ForbiddenError if user cannot edit track', async () => {
      vi.mocked(fgaClient.check).mockResolvedValueOnce({
        allowed: false,
      } as any);

      await expect(
        trackService.updateTrack('user_1', 'track_1', { title: 'New' }),
      ).rejects.toThrow(ForbiddenError);
      expect(prisma.track.update).not.toHaveBeenCalled();
    });

    it('should successfully update track details and evict cache', async () => {
      const mockTrack = {
        id: 'track_1',
        artistId: 'artist_1',
        title: 'New Song A',
      } as any;
      vi.mocked(fgaClient.check).mockResolvedValueOnce({
        allowed: true,
      } as any);
      vi.mocked(prisma.track.update).mockResolvedValueOnce(mockTrack);
      vi.mocked(prisma.artistProfile.findUnique).mockResolvedValueOnce({
        artistName: 'Artist A',
      } as any);

      const result = await trackService.updateTrack('user_1', 'track_1', {
        title: 'New Song A',
      });

      expect(prisma.track.update).toHaveBeenCalledWith({
        where: { id: 'track_1' },
        data: { title: 'New Song A' },
      });
      expect(cacheRedis.del).toHaveBeenCalledWith('track:metadata:track_1');
      expect(cacheRedis.del).toHaveBeenCalledWith('artist:profile:v2:Artist A');
      expect(result).toEqual(mockTrack);
    });

    it('should fail silently when cache eviction fails during updateTrack', async () => {
      const mockTrack = {
        id: 'track_1',
        artistId: 'artist_1',
        title: 'New Song A',
      } as any;
      vi.mocked(fgaClient.check).mockResolvedValueOnce({
        allowed: true,
      } as any);
      vi.mocked(prisma.track.update).mockResolvedValueOnce(mockTrack);
      vi.mocked(cacheRedis.del).mockRejectedValueOnce(new Error('Redis error'));

      const result = await trackService.updateTrack('user_1', 'track_1', {
        title: 'New Song A',
      });

      expect(result).toEqual(mockTrack);
    });

    it('should still evict cache keys on updateTrack when CACHE_ENABLED is false', async () => {
      env.CACHE_ENABLED = false;
      const mockTrack = {
        id: 'track_1',
        artistId: 'artist_1',
        title: 'New Song A',
      } as any;
      vi.mocked(fgaClient.check).mockResolvedValueOnce({
        allowed: true,
      } as any);
      vi.mocked(prisma.track.update).mockResolvedValueOnce(mockTrack);
      vi.mocked(prisma.artistProfile.findUnique).mockResolvedValueOnce({
        artistName: 'Artist A',
      } as any);

      await trackService.updateTrack('user_1', 'track_1', {
        title: 'New Song A',
      });

      expect(cacheRedis.del).toHaveBeenCalledWith('track:metadata:track_1');
      expect(cacheRedis.del).toHaveBeenCalledWith('artist:profile:v2:Artist A');
    });
  });

  describe('deleteTrack', () => {
    it('should throw ForbiddenError if user cannot delete track', async () => {
      vi.mocked(fgaClient.check).mockResolvedValueOnce({
        allowed: false,
      } as any);

      await expect(
        trackService.deleteTrack('user_1', 'track_1'),
      ).rejects.toThrow(ForbiddenError);
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    it('should set track state to deleted, create outbox row, and queue job', async () => {
      const mockTrack = { id: 'track_1', artistId: 'artist_1' } as any;
      const mockOutbox = { id: 'outbox_1' } as any;

      vi.mocked(fgaClient.check).mockResolvedValueOnce({
        allowed: true,
      } as any);
      vi.mocked(prisma.track.update).mockResolvedValueOnce(mockTrack);
      vi.mocked(prisma.outbox.create).mockResolvedValueOnce(mockOutbox);
      vi.mocked(prisma.artistProfile.findUnique).mockResolvedValueOnce({
        artistName: 'Artist A',
      } as any);

      await trackService.deleteTrack('user_1', 'track_1');

      expect(prisma.track.update).toHaveBeenCalledWith({
        where: { id: 'track_1' },
        data: { state: 'deleted' },
      });
      expect(cacheRedis.del).toHaveBeenCalledWith('track:metadata:track_1');
      expect(cacheRedis.del).toHaveBeenCalledWith('artist:profile:v2:Artist A');
      expect(runTrackOutbox).toHaveBeenCalled();
    });

    it('should not throw when cache eviction or queue fails during deleteTrack', async () => {
      const mockTrack = { id: 'track_1', artistId: 'artist_1' } as any;
      const mockOutbox = { id: 'outbox_1' } as any;

      vi.mocked(fgaClient.check).mockResolvedValueOnce({
        allowed: true,
      } as any);
      vi.mocked(prisma.track.update).mockResolvedValueOnce(mockTrack);
      vi.mocked(prisma.outbox.create).mockResolvedValueOnce(mockOutbox);
      vi.mocked(cacheRedis.del).mockRejectedValueOnce(new Error('Redis error'));
      vi.mocked(runTrackOutbox).mockRejectedValueOnce(
        new Error('Queue offline'),
      );

      await expect(
        trackService.deleteTrack('user_1', 'track_1'),
      ).resolves.not.toThrow();
      expect(logger.error).toHaveBeenCalled();
    });
  });

  describe('likeTrack', () => {
    it('should upsert trackLike idempotently', async () => {
      vi.mocked(prisma.trackLike.upsert).mockResolvedValueOnce({} as any);

      await trackService.likeTrack('user_1', 'track_1');

      expect(prisma.trackLike.upsert).toHaveBeenCalledWith({
        where: {
          userId_trackId: { userId: 'user_1', trackId: 'track_1' },
        },
        update: {},
        create: {
          userId: 'user_1',
          trackId: 'track_1',
        },
      });
    });
  });

  describe('unlikeTrack', () => {
    it('should delete trackLike record when it exists', async () => {
      vi.mocked(prisma.trackLike.delete).mockResolvedValueOnce({} as any);

      await trackService.unlikeTrack('user_1', 'track_1');

      expect(prisma.trackLike.delete).toHaveBeenCalledWith({
        where: {
          userId_trackId: { userId: 'user_1', trackId: 'track_1' },
        },
      });
    });

    it('should swallow Prisma P2025 error if user is unliking a non-liked track', async () => {
      const p2025Error = new Prisma.PrismaClientKnownRequestError(
        'Record not found',
        {
          code: 'P2025',
          clientVersion: '5.0.0',
        },
      );
      vi.mocked(prisma.trackLike.delete).mockRejectedValueOnce(p2025Error);

      await expect(
        trackService.unlikeTrack('user_1', 'track_1'),
      ).resolves.not.toThrow();
    });

    it('should rethrow non-P2025 errors', async () => {
      vi.mocked(prisma.trackLike.delete).mockRejectedValueOnce(
        new Error('DB connection lost'),
      );

      await expect(
        trackService.unlikeTrack('user_1', 'track_1'),
      ).rejects.toThrow('DB connection lost');
    });
  });

  describe('processBatchPlays', () => {
    it('should return early when plays array is empty', async () => {
      await trackService.processBatchPlays([]);

      expect(prisma.track.findMany).not.toHaveBeenCalled();
      expect(prisma.trackPlay.createMany).not.toHaveBeenCalled();
    });

    it('should write plays to database for matching ready tracks and users', async () => {
      vi.mocked(prisma.track.findMany).mockResolvedValueOnce([
        { id: 'track_1' },
      ] as any);
      vi.mocked(prisma.user.findMany).mockResolvedValueOnce([
        { id: 'user_1' },
      ] as any);
      vi.mocked(prisma.trackPlay.createMany).mockResolvedValueOnce({} as any);

      await trackService.processBatchPlays([
        {
          userId: 'user_1',
          trackId: 'track_1',
          durationPlayedSeconds: 120,
          playedAt: '2026-01-01T00:00:00.000Z',
        },
      ]);

      expect(prisma.trackPlay.createMany).toHaveBeenCalledWith({
        data: [
          {
            userId: 'user_1',
            trackId: 'track_1',
            durationPlayedSeconds: 120,
            playedAt: new Date('2026-01-01T00:00:00.000Z'),
          },
        ],
      });
    });

    it('should filter out plays for deleted tracks and anonymize plays for deleted users', async () => {
      vi.mocked(prisma.track.findMany).mockResolvedValueOnce([
        { id: 'track_1' },
      ] as any);
      vi.mocked(prisma.user.findMany).mockResolvedValueOnce([] as any);
      vi.mocked(prisma.trackPlay.createMany).mockResolvedValueOnce({} as any);

      await trackService.processBatchPlays([
        {
          userId: 'deleted_user',
          trackId: 'track_1',
          durationPlayedSeconds: 60,
        },
        {
          userId: 'user_1',
          trackId: 'deleted_track',
          durationPlayedSeconds: 30,
        },
      ]);

      expect(prisma.trackPlay.createMany).toHaveBeenCalledWith({
        data: [
          {
            userId: null,
            trackId: 'track_1',
            durationPlayedSeconds: 60,
            playedAt: expect.any(Date),
          },
        ],
      });
    });

    it('should skip createMany and log info if all plays belong to deleted tracks', async () => {
      vi.mocked(prisma.track.findMany).mockResolvedValueOnce([] as any);
      vi.mocked(prisma.user.findMany).mockResolvedValueOnce([] as any);

      await trackService.processBatchPlays([
        { userId: null, trackId: 'deleted_track', durationPlayedSeconds: 45 },
      ]);

      expect(prisma.trackPlay.createMany).not.toHaveBeenCalled();
      expect(logger.info).toHaveBeenCalled();
    });
  });

  describe('flushQueuedTrackPlays', () => {
    it('should return { processed: 0 } and skip ltrim when queue is empty', async () => {
      vi.mocked(engagementRedis.lrange).mockResolvedValueOnce([]);

      const result = await trackService.flushQueuedTrackPlays();

      expect(engagementRedis.lrange).toHaveBeenCalledWith(
        'engagement:track-plays',
        0,
        999,
      );
      expect(prisma.track.findMany).not.toHaveBeenCalled();
      expect(prisma.trackPlay.createMany).not.toHaveBeenCalled();
      expect(engagementRedis.ltrim).not.toHaveBeenCalled();
      expect(result).toEqual({ processed: 0 });
    });

    it('should process queued plays via processBatchPlays and ltrim after success', async () => {
      const rawPlays = [
        JSON.stringify({
          userId: 'user_1',
          trackId: 'track_1',
          durationPlayedSeconds: 120,
          playedAt: '2026-01-01T00:00:00.000Z',
        }),
        JSON.stringify({
          userId: null,
          trackId: 'track_2',
          durationPlayedSeconds: 45,
          playedAt: '2026-01-01T00:01:00.000Z',
        }),
      ];
      vi.mocked(engagementRedis.lrange).mockResolvedValueOnce(rawPlays);
      vi.mocked(prisma.track.findMany).mockResolvedValueOnce([
        { id: 'track_1' },
        { id: 'track_2' },
      ] as any);
      vi.mocked(prisma.user.findMany).mockResolvedValueOnce([
        { id: 'user_1' },
      ] as any);
      vi.mocked(prisma.trackPlay.createMany).mockResolvedValueOnce({} as any);
      vi.mocked(engagementRedis.ltrim).mockResolvedValueOnce('OK');

      const result = await trackService.flushQueuedTrackPlays(500);

      expect(engagementRedis.lrange).toHaveBeenCalledWith(
        'engagement:track-plays',
        0,
        499,
      );
      expect(prisma.trackPlay.createMany).toHaveBeenCalledWith({
        data: [
          {
            userId: 'user_1',
            trackId: 'track_1',
            durationPlayedSeconds: 120,
            playedAt: new Date('2026-01-01T00:00:00.000Z'),
          },
          {
            userId: null,
            trackId: 'track_2',
            durationPlayedSeconds: 45,
            playedAt: new Date('2026-01-01T00:01:00.000Z'),
          },
        ],
      });
      expect(engagementRedis.ltrim).toHaveBeenCalledWith(
        'engagement:track-plays',
        2,
        -1,
      );
      expect(result).toEqual({ processed: 2 });
    });

    it('should not ltrim when processBatchPlays fails', async () => {
      vi.mocked(engagementRedis.lrange).mockResolvedValueOnce([
        JSON.stringify({
          userId: 'user_1',
          trackId: 'track_1',
          durationPlayedSeconds: 60,
          playedAt: '2026-01-01T00:00:00.000Z',
        }),
      ]);
      vi.mocked(prisma.track.findMany).mockRejectedValueOnce(
        new Error('DB write failed'),
      );

      await expect(trackService.flushQueuedTrackPlays()).rejects.toThrow(
        'DB write failed',
      );
      expect(engagementRedis.ltrim).not.toHaveBeenCalled();
    });
  });

  describe('getTracksByArtistDashboard', () => {
    it('should throw ForbiddenError if user cannot manage artist profile', async () => {
      vi.mocked(fgaClient.check).mockResolvedValueOnce({
        allowed: false,
      } as any);

      await expect(
        trackService.getTracksByArtistDashboard('user_1', 'artist_1', 10),
      ).rejects.toThrow(ForbiddenError);
    });

    it('should fetch all non-deleted tracks for dashboard with cursor pagination and isLiked', async () => {
      vi.mocked(fgaClient.check).mockResolvedValueOnce({
        allowed: true,
      } as any);
      vi.mocked(prisma.track.findMany).mockResolvedValueOnce([
        {
          id: 'track_2',
          title: 'Song B',
          state: 'processing',
          likes: [{ userId: 'user_1' }],
        },
        { id: 'track_3', title: 'Song C', state: 'failed', likes: [] },
      ] as any);

      const result = await trackService.getTracksByArtistDashboard(
        'user_1',
        'artist_1',
        1,
        'track_1',
      );

      expect(prisma.track.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          take: 2,
          skip: 1,
          cursor: { id: 'track_1' },
          where: {
            artistId: 'artist_1',
            state: { not: 'deleted' },
          },
        }),
      );
      expect(result.tracks).toHaveLength(1);
      expect(result.tracks[0].isLiked).toBe(true);
      expect(result.hasMore).toBe(true);
      expect(result.nextCursor).toBe('track_2');
    });

    it('should allow DRAFT album metadata on dashboard while hiding deleted albums', async () => {
      vi.mocked(fgaClient.check).mockResolvedValueOnce({
        allowed: true,
      } as any);
      vi.mocked(prisma.track.findMany).mockResolvedValueOnce([
        {
          id: 't1',
          title: 'Draft Track',
          state: 'processing',
          artist: { artistName: 'Artist A' },
          album: {
            title: 'Draft Album',
            coverArtUrl: 'https://example.com/draft.jpg',
            status: 'DRAFT',
            deletedAt: null,
          },
          likes: [],
        },
        {
          id: 't2',
          title: 'Deleted Album Track',
          state: 'ready',
          artist: { artistName: 'Artist A' },
          album: {
            title: 'Deleted Album',
            coverArtUrl: 'https://example.com/del.jpg',
            status: 'PUBLISHED',
            deletedAt: new Date('2026-01-01T00:00:00Z'),
          },
          likes: [],
        },
      ] as any);

      const result = await trackService.getTracksByArtistDashboard(
        'user_1',
        'artist_1',
        10,
      );

      expect(result.tracks[0]).toMatchObject({
        artistName: 'Artist A',
        albumTitle: 'Draft Album',
        coverArtUrl: 'https://example.com/draft.jpg',
      });
      expect(result.tracks[1]).toMatchObject({
        artistName: 'Artist A',
        albumTitle: null,
        coverArtUrl: null,
      });
    });
  });
});
