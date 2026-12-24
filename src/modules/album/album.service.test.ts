import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import * as albumService from './album.service';
import { prisma } from '../../lib/prisma';
import { fgaClient } from '../../lib/fga.client';
import { cacheRedis } from '../../lib/cacheRedis.client';
import { logger } from '../../config/logging_setup/logger';
import { env } from '../../config/env_setup/env';
import {
  NotFoundError,
  ForbiddenError,
  BadRequestError,
} from '../../lib/errors';

describe('AlbumService Unit Tests', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    env.CACHE_ENABLED = true;
  });

  describe('createAlbum', () => {
    it('should throw ForbiddenError if user is not authorized in FGA', async () => {
      vi.mocked(fgaClient.check).mockResolvedValueOnce({
        allowed: false,
      } as any);

      await expect(
        albumService.createAlbum('user_1', {
          artistId: 'artist_1',
          title: 'My Album',
        }),
      ).rejects.toThrow(ForbiddenError);
    });

    it('should create album in DRAFT status and write FGA tuples on success', async () => {
      const mockAlbum = {
        id: 'album_1',
        artistId: 'artist_1',
        title: 'My Album',
        status: 'DRAFT',
      } as any;

      vi.mocked(fgaClient.check).mockResolvedValueOnce({
        allowed: true,
      } as any);
      vi.mocked(prisma.album.create).mockResolvedValueOnce(mockAlbum);
      vi.mocked(fgaClient.write).mockResolvedValueOnce({} as any);

      const result = await albumService.createAlbum('user_1', {
        artistId: 'artist_1',
        title: 'My Album',
      });

      expect(prisma.album.create).toHaveBeenCalledWith({
        data: {
          artistId: 'artist_1',
          title: 'My Album',
          coverArtUrl: undefined,
          releaseDate: undefined,
          status: 'DRAFT',
        },
      });
      expect(fgaClient.write).toHaveBeenCalledWith({
        writes: [
          {
            user: 'artist_profile:artist_1',
            relation: 'parent_artist',
            object: 'album:album_1',
          },
          {
            user: 'platform:mainApp',
            relation: 'platform_ref',
            object: 'album:album_1',
          },
        ],
      });
      expect(result).toEqual(mockAlbum);
    });

    it('should throw BadRequestError if writing FGA tuples fails', async () => {
      const mockAlbum = {
        id: 'album_1',
        artistId: 'artist_1',
        title: 'My Album',
        status: 'DRAFT',
      } as any;

      vi.mocked(fgaClient.check).mockResolvedValueOnce({
        allowed: true,
      } as any);
      vi.mocked(prisma.album.create).mockResolvedValueOnce(mockAlbum);
      vi.mocked(fgaClient.write).mockRejectedValueOnce(new Error('FGA Failed'));

      await expect(
        albumService.createAlbum('user_1', {
          artistId: 'artist_1',
          title: 'My Album',
        }),
      ).rejects.toThrow(BadRequestError);
    });
  });

  describe('updateAlbum', () => {
    it('should throw ForbiddenError if user cannot manage the album', async () => {
      const mockAlbum = { id: 'album_1', status: 'DRAFT' } as any;
      vi.mocked(prisma.album.findUnique).mockResolvedValueOnce(mockAlbum);
      vi.mocked(fgaClient.check).mockResolvedValueOnce({
        allowed: false,
      } as any);

      await expect(
        albumService.updateAlbum('user_1', 'album_1', { title: 'New Title' }),
      ).rejects.toThrow(ForbiddenError);
    });

    it('should throw NotFoundError if album does not exist', async () => {
      vi.mocked(prisma.album.findUnique).mockResolvedValueOnce(null);

      await expect(
        albumService.updateAlbum('user_1', 'album_1', { title: 'New Title' }),
      ).rejects.toThrow(NotFoundError);
    });

    it('should block tracklist modifications if album is PUBLISHED', async () => {
      const mockAlbum = { id: 'album_1', status: 'PUBLISHED' } as any;
      vi.mocked(prisma.album.findUnique).mockResolvedValue(mockAlbum);
      vi.mocked(fgaClient.check).mockResolvedValue({
        allowed: true,
      } as any);

      await expect(
        albumService.updateAlbum('user_1', 'album_1', {
          removeTrackIds: ['track_1'],
        }),
      ).rejects.toThrow(BadRequestError);

      await expect(
        albumService.updateAlbum('user_1', 'album_1', {
          addTrackIds: ['track_1'],
        }),
      ).rejects.toThrow(BadRequestError);

      await expect(
        albumService.updateAlbum('user_1', 'album_1', {
          trackOrder: ['track_1'],
        }),
      ).rejects.toThrow(BadRequestError);
    });

    it('should allow metadata-only updates on a PUBLISHED album', async () => {
      const mockAlbum = {
        id: 'album_1',
        artistId: 'artist_1',
        status: 'PUBLISHED',
      } as any;
      const updatedAlbum = {
        ...mockAlbum,
        title: 'Updated Published Title',
      };

      vi.mocked(prisma.album.findUnique).mockResolvedValueOnce(mockAlbum);
      vi.mocked(fgaClient.check).mockResolvedValueOnce({
        allowed: true,
      } as any);
      vi.mocked(prisma.album.update).mockResolvedValueOnce(updatedAlbum);
      vi.mocked(prisma.artistProfile.findUnique).mockResolvedValueOnce(null);

      const result = await albumService.updateAlbum('user_1', 'album_1', {
        title: 'Updated Published Title',
      });

      expect(result).toEqual(updatedAlbum);
    });

    it('should remove tracks and re-sequence remaining tracks when trackOrder is omitted', async () => {
      const mockAlbum = {
        id: 'album_1',
        artistId: 'artist_1',
        status: 'DRAFT',
      } as any;
      vi.mocked(prisma.album.findUnique).mockResolvedValueOnce(mockAlbum);
      vi.mocked(fgaClient.check).mockResolvedValueOnce({
        allowed: true,
      } as any);
      vi.mocked(prisma.album.update).mockResolvedValueOnce(mockAlbum);
      vi.mocked(prisma.track.updateMany).mockResolvedValueOnce({ count: 1 });
      vi.mocked(prisma.track.findMany).mockResolvedValueOnce([
        { id: 'track_1', trackNumber: 1 },
        { id: 'track_3', trackNumber: 3 },
      ] as any);
      vi.mocked(prisma.track.update).mockResolvedValue({} as any);
      vi.mocked(prisma.artistProfile.findUnique).mockResolvedValueOnce(null);

      await albumService.updateAlbum('user_1', 'album_1', {
        removeTrackIds: ['track_2'],
      });

      expect(prisma.track.updateMany).toHaveBeenCalledWith({
        where: { id: { in: ['track_2'] }, albumId: 'album_1' },
        data: { albumId: null, trackNumber: null },
      });
      expect(prisma.track.update).toHaveBeenNthCalledWith(1, {
        where: { id: 'track_1' },
        data: { trackNumber: 1 },
      });
      expect(prisma.track.update).toHaveBeenNthCalledWith(2, {
        where: { id: 'track_3' },
        data: { trackNumber: 2 },
      });
    });

    it('should add ready tracks from the same artist sequentially after current max trackNumber', async () => {
      const mockAlbum = {
        id: 'album_1',
        artistId: 'artist_1',
        status: 'DRAFT',
      } as any;
      vi.mocked(prisma.album.findUnique).mockResolvedValueOnce(mockAlbum);
      vi.mocked(fgaClient.check).mockResolvedValueOnce({
        allowed: true,
      } as any);
      vi.mocked(prisma.album.update).mockResolvedValueOnce(mockAlbum);
      vi.mocked(prisma.track.findMany).mockResolvedValueOnce([
        { id: 'track_a', artistId: 'artist_1', state: 'ready' },
        { id: 'track_b', artistId: 'artist_1', state: 'ready' },
      ] as any);
      vi.mocked(prisma.track.findFirst).mockResolvedValueOnce({
        trackNumber: 3,
      } as any);
      vi.mocked(prisma.track.update).mockResolvedValue({} as any);
      vi.mocked(prisma.artistProfile.findUnique).mockResolvedValueOnce(null);

      await albumService.updateAlbum('user_1', 'album_1', {
        addTrackIds: ['track_a', 'track_b'],
      });

      expect(prisma.track.update).toHaveBeenNthCalledWith(1, {
        where: { id: 'track_a' },
        data: { albumId: 'album_1', trackNumber: 4 },
      });
      expect(prisma.track.update).toHaveBeenNthCalledWith(2, {
        where: { id: 'track_b' },
        data: { albumId: 'album_1', trackNumber: 5 },
      });
    });

    it('should start trackNumber at 1 when adding tracks to an empty album', async () => {
      const mockAlbum = {
        id: 'album_1',
        artistId: 'artist_1',
        status: 'DRAFT',
      } as any;
      vi.mocked(prisma.album.findUnique).mockResolvedValueOnce(mockAlbum);
      vi.mocked(fgaClient.check).mockResolvedValueOnce({
        allowed: true,
      } as any);
      vi.mocked(prisma.album.update).mockResolvedValueOnce(mockAlbum);
      vi.mocked(prisma.track.findMany).mockResolvedValueOnce([
        { id: 'track_a', artistId: 'artist_1', state: 'ready' },
      ] as any);
      vi.mocked(prisma.track.findFirst).mockResolvedValueOnce(null);
      vi.mocked(prisma.track.update).mockResolvedValue({} as any);
      vi.mocked(prisma.artistProfile.findUnique).mockResolvedValueOnce(null);

      await albumService.updateAlbum('user_1', 'album_1', {
        addTrackIds: ['track_a'],
      });

      expect(prisma.track.update).toHaveBeenCalledWith({
        where: { id: 'track_a' },
        data: { albumId: 'album_1', trackNumber: 1 },
      });
    });

    it('should throw BadRequestError when adding missing, foreign-artist, or non-ready tracks', async () => {
      const mockAlbum = {
        id: 'album_1',
        artistId: 'artist_1',
        status: 'DRAFT',
      } as any;
      vi.mocked(prisma.album.findUnique).mockResolvedValue(mockAlbum);
      vi.mocked(fgaClient.check).mockResolvedValue({
        allowed: true,
      } as any);
      vi.mocked(prisma.album.update).mockResolvedValue(mockAlbum);

      // Missing track
      vi.mocked(prisma.track.findMany).mockResolvedValueOnce([]);
      await expect(
        albumService.updateAlbum('user_1', 'album_1', {
          addTrackIds: ['missing_track'],
        }),
      ).rejects.toThrow('Track missing_track not found');

      // Wrong artist
      vi.mocked(prisma.track.findMany).mockResolvedValueOnce([
        { id: 'track_foreign', artistId: 'other_artist', state: 'ready' },
      ] as any);
      await expect(
        albumService.updateAlbum('user_1', 'album_1', {
          addTrackIds: ['track_foreign'],
        }),
      ).rejects.toThrow("does not belong to the album's artist");

      // Not ready
      vi.mocked(prisma.track.findMany).mockResolvedValueOnce([
        { id: 'track_proc', artistId: 'artist_1', state: 'processing' },
      ] as any);
      await expect(
        albumService.updateAlbum('user_1', 'album_1', {
          addTrackIds: ['track_proc'],
        }),
      ).rejects.toThrow('is not in a ready state');
    });

    it('should reorder tracks when valid complete trackOrder is provided and reject invalid trackOrder', async () => {
      const mockAlbum = {
        id: 'album_1',
        artistId: 'artist_1',
        status: 'DRAFT',
      } as any;
      vi.mocked(prisma.album.findUnique).mockResolvedValue(mockAlbum);
      vi.mocked(fgaClient.check).mockResolvedValue({
        allowed: true,
      } as any);
      vi.mocked(prisma.album.update).mockResolvedValue(mockAlbum);

      // Track not in album
      vi.mocked(prisma.track.findMany).mockResolvedValueOnce([
        { id: 't1' },
        { id: 't2' },
      ] as any);
      await expect(
        albumService.updateAlbum('user_1', 'album_1', {
          trackOrder: ['t1', 't_other'],
        }),
      ).rejects.toThrow('Track t_other does not belong to this album');

      // Incomplete trackOrder length
      vi.mocked(prisma.track.findMany).mockResolvedValueOnce([
        { id: 't1' },
        { id: 't2' },
      ] as any);
      await expect(
        albumService.updateAlbum('user_1', 'album_1', {
          trackOrder: ['t1'],
        }),
      ).rejects.toThrow('trackOrder list length must match');

      // Valid reorder
      vi.mocked(prisma.track.findMany).mockResolvedValueOnce([
        { id: 't1' },
        { id: 't2' },
      ] as any);
      vi.mocked(prisma.track.update).mockResolvedValue({} as any);
      vi.mocked(prisma.artistProfile.findUnique).mockResolvedValueOnce(null);

      await albumService.updateAlbum('user_1', 'album_1', {
        trackOrder: ['t2', 't1'],
      });

      expect(prisma.track.update).toHaveBeenNthCalledWith(1, {
        where: { id: 't2' },
        data: { trackNumber: 1 },
      });
      expect(prisma.track.update).toHaveBeenNthCalledWith(2, {
        where: { id: 't1' },
        data: { trackNumber: 2 },
      });
    });

    it('should update metadata and evict cache successfully', async () => {
      const mockAlbum = {
        id: 'album_1',
        artistId: 'artist_1',
        status: 'DRAFT',
      } as any;
      const updatedAlbum = {
        id: 'album_1',
        artistId: 'artist_1',
        title: 'New Title',
        status: 'DRAFT',
      } as any;
      const mockArtist = { id: 'artist_1', artistName: 'naezy' } as any;

      vi.mocked(prisma.album.findUnique).mockResolvedValueOnce(mockAlbum);
      vi.mocked(fgaClient.check).mockResolvedValueOnce({
        allowed: true,
      } as any);
      vi.mocked(prisma.album.update).mockResolvedValueOnce(updatedAlbum);
      vi.mocked(prisma.artistProfile.findUnique).mockResolvedValueOnce(
        mockArtist,
      );
      vi.mocked(cacheRedis.del).mockResolvedValue({} as any);

      const result = await albumService.updateAlbum('user_1', 'album_1', {
        title: 'New Title',
      });

      expect(prisma.album.update).toHaveBeenCalledWith({
        where: { id: 'album_1' },
        data: {
          title: 'New Title',
          coverArtUrl: undefined,
          releaseDate: undefined,
        },
      });
      expect(cacheRedis.del).toHaveBeenCalledWith('album:metadata:album_1');
      expect(cacheRedis.del).toHaveBeenCalledWith('artist:profile:v2:naezy');
      expect(result).toEqual(updatedAlbum);
    });

    it('should still evict cache on updateAlbum when CACHE_ENABLED is false', async () => {
      env.CACHE_ENABLED = false;
      const mockAlbum = {
        id: 'album_1',
        artistId: 'artist_1',
        status: 'DRAFT',
      } as any;
      const updatedAlbum = {
        id: 'album_1',
        artistId: 'artist_1',
        title: 'New Title',
        status: 'DRAFT',
      } as any;
      const mockArtist = { id: 'artist_1', artistName: 'naezy' } as any;

      vi.mocked(prisma.album.findUnique).mockResolvedValueOnce(mockAlbum);
      vi.mocked(fgaClient.check).mockResolvedValueOnce({
        allowed: true,
      } as any);
      vi.mocked(prisma.album.update).mockResolvedValueOnce(updatedAlbum);
      vi.mocked(prisma.artistProfile.findUnique).mockResolvedValueOnce(
        mockArtist,
      );
      vi.mocked(cacheRedis.del).mockResolvedValue({} as any);

      await albumService.updateAlbum('user_1', 'album_1', {
        title: 'New Title',
      });

      expect(cacheRedis.del).toHaveBeenCalledWith('album:metadata:album_1');
      expect(cacheRedis.del).toHaveBeenCalledWith('artist:profile:v2:naezy');
    });
  });

  describe('publishAlbum', () => {
    it('should validate album ready tracks and play duration successfully', async () => {
      const mockAlbum = {
        id: 'album_1',
        artistId: 'artist_1',
        status: 'DRAFT',
      } as any;
      const mockTracks = Array.from({ length: 8 }, (_, i) => ({
        id: `track_${i}`,
        artistId: 'artist_1',
        state: 'ready',
        durationSeconds: 200, // Total: 1600 seconds (~26 mins)
      })) as any[];

      vi.mocked(prisma.album.findUnique).mockResolvedValueOnce(mockAlbum);
      vi.mocked(fgaClient.check).mockResolvedValueOnce({
        allowed: true,
      } as any);
      vi.mocked(prisma.track.findMany).mockResolvedValueOnce(mockTracks);
      vi.mocked(prisma.album.update).mockResolvedValueOnce({
        ...mockAlbum,
        status: 'PUBLISHED',
      });

      const result = await albumService.publishAlbum('user_1', 'album_1');

      expect(prisma.album.update).toHaveBeenCalledWith({
        where: { id: 'album_1' },
        data: { status: 'PUBLISHED' },
      });
      expect(result.status).toBe('PUBLISHED');
    });

    it('should throw BadRequestError if album has less than 7 ready tracks', async () => {
      const mockAlbum = {
        id: 'album_1',
        artistId: 'artist_1',
        status: 'DRAFT',
      } as any;
      const mockTracks = Array.from({ length: 5 }, (_, i) => ({
        id: `track_${i}`,
        artistId: 'artist_1',
        state: 'ready',
        durationSeconds: 200,
      })) as any[];

      vi.mocked(prisma.album.findUnique).mockResolvedValueOnce(mockAlbum);
      vi.mocked(fgaClient.check).mockResolvedValueOnce({
        allowed: true,
      } as any);
      vi.mocked(prisma.track.findMany).mockResolvedValueOnce(mockTracks);

      await expect(
        albumService.publishAlbum('user_1', 'album_1'),
      ).rejects.toThrow(BadRequestError);
    });

    it('should throw BadRequestError if total duration is less than 20 mins', async () => {
      const mockAlbum = {
        id: 'album_1',
        artistId: 'artist_1',
        status: 'DRAFT',
      } as any;
      const mockTracks = Array.from({ length: 8 }, (_, i) => ({
        id: `track_${i}`,
        artistId: 'artist_1',
        state: 'ready',
        durationSeconds: 100, // Total: 800 seconds (~13 mins)
      })) as any[];

      vi.mocked(prisma.album.findUnique).mockResolvedValueOnce(mockAlbum);
      vi.mocked(fgaClient.check).mockResolvedValueOnce({
        allowed: true,
      } as any);
      vi.mocked(prisma.track.findMany).mockResolvedValueOnce(mockTracks);

      await expect(
        albumService.publishAlbum('user_1', 'album_1'),
      ).rejects.toThrow(BadRequestError);
    });

    it('should throw NotFoundError if album does not exist', async () => {
      vi.mocked(prisma.album.findUnique).mockResolvedValueOnce(null);

      await expect(
        albumService.publishAlbum('user_1', 'album_1'),
      ).rejects.toThrow(NotFoundError);
    });

    it('should return album immediately if already PUBLISHED', async () => {
      const mockAlbum = {
        id: 'album_1',
        artistId: 'artist_1',
        status: 'PUBLISHED',
      } as any;
      vi.mocked(prisma.album.findUnique).mockResolvedValueOnce(mockAlbum);

      const result = await albumService.publishAlbum('user_1', 'album_1');

      expect(result).toEqual(mockAlbum);
      expect(fgaClient.check).not.toHaveBeenCalled();
      expect(prisma.album.update).not.toHaveBeenCalled();
    });

    it('should throw ForbiddenError if user is not authorized to publish', async () => {
      const mockAlbum = {
        id: 'album_1',
        artistId: 'artist_1',
        status: 'DRAFT',
      } as any;
      vi.mocked(prisma.album.findUnique).mockResolvedValueOnce(mockAlbum);
      vi.mocked(fgaClient.check).mockResolvedValueOnce({
        allowed: false,
      } as any);

      await expect(
        albumService.publishAlbum('user_1', 'album_1'),
      ).rejects.toThrow(ForbiddenError);
    });

    it('should ignore non-ready tracks and reject if ready track count is > 30', async () => {
      const mockAlbum = {
        id: 'album_1',
        artistId: 'artist_1',
        status: 'DRAFT',
      } as any;
      vi.mocked(prisma.album.findUnique).mockResolvedValue(mockAlbum);
      vi.mocked(fgaClient.check).mockResolvedValue({ allowed: true } as any);

      // 6 ready + 3 processing = only 6 ready (< 7)
      const mixedTracks = [
        ...Array.from({ length: 6 }, (_, i) => ({
          id: `r_${i}`,
          artistId: 'artist_1',
          state: 'ready',
          durationSeconds: 300,
        })),
        ...Array.from({ length: 3 }, (_, i) => ({
          id: `p_${i}`,
          artistId: 'artist_1',
          state: 'processing',
          durationSeconds: 300,
        })),
      ] as any[];
      vi.mocked(prisma.track.findMany).mockResolvedValueOnce(mixedTracks);
      await expect(
        albumService.publishAlbum('user_1', 'album_1'),
      ).rejects.toThrow(BadRequestError);

      // 31 ready tracks (> 30)
      const tooManyTracks = Array.from({ length: 31 }, (_, i) => ({
        id: `t_${i}`,
        artistId: 'artist_1',
        state: 'ready',
        durationSeconds: 100,
      })) as any[];
      vi.mocked(prisma.track.findMany).mockResolvedValueOnce(tooManyTracks);
      await expect(
        albumService.publishAlbum('user_1', 'album_1'),
      ).rejects.toThrow(BadRequestError);
    });

    it('should throw BadRequestError if total duration exceeds 150 mins (9000s) or track artist mismatches', async () => {
      const mockAlbum = {
        id: 'album_1',
        artistId: 'artist_1',
        status: 'DRAFT',
      } as any;
      vi.mocked(prisma.album.findUnique).mockResolvedValue(mockAlbum);
      vi.mocked(fgaClient.check).mockResolvedValue({ allowed: true } as any);

      // Duration > 9000s (7 * 1300 = 9100s)
      const tooLongTracks = Array.from({ length: 7 }, (_, i) => ({
        id: `t_${i}`,
        artistId: 'artist_1',
        state: 'ready',
        durationSeconds: 1300,
      })) as any[];
      vi.mocked(prisma.track.findMany).mockResolvedValueOnce(tooLongTracks);
      await expect(
        albumService.publishAlbum('user_1', 'album_1'),
      ).rejects.toThrow('Playtime must be between 20 and 150 minutes');

      // Mismatched artistId
      const mismatchedTracks = Array.from({ length: 7 }, (_, i) => ({
        id: `t_${i}`,
        artistId: i === 6 ? 'other_artist' : 'artist_1',
        state: 'ready',
        durationSeconds: 200,
      })) as any[];
      vi.mocked(prisma.track.findMany).mockResolvedValueOnce(mismatchedTracks);
      await expect(
        albumService.publishAlbum('user_1', 'album_1'),
      ).rejects.toThrow('Mismatched artist ownership');
    });

    it('should succeed at exact boundary values (7 tracks, 1200s; 30 tracks, 9000s) and invalidate cache', async () => {
      const mockAlbum = {
        id: 'album_1',
        artistId: 'artist_1',
        status: 'DRAFT',
      } as any;
      vi.mocked(prisma.album.findUnique).mockResolvedValue(mockAlbum);
      vi.mocked(fgaClient.check).mockResolvedValue({ allowed: true } as any);
      vi.mocked(prisma.album.update).mockResolvedValue({
        ...mockAlbum,
        status: 'PUBLISHED',
      });
      vi.mocked(prisma.artistProfile.findUnique).mockResolvedValue({
        id: 'artist_1',
        artistName: 'naezy',
      } as any);

      // Lower boundary: 7 tracks, 6*170 + 180 = 1200s
      const minTracks = Array.from({ length: 7 }, (_, i) => ({
        id: `min_${i}`,
        artistId: 'artist_1',
        state: 'ready',
        durationSeconds: i === 6 ? 180 : 170,
      })) as any[];
      vi.mocked(prisma.track.findMany).mockResolvedValueOnce(minTracks);

      const minRes = await albumService.publishAlbum('user_1', 'album_1');
      expect(minRes.status).toBe('PUBLISHED');
      expect(cacheRedis.del).toHaveBeenCalledWith('album:metadata:album_1');
      expect(cacheRedis.del).toHaveBeenCalledWith('artist:profile:v2:naezy');

      // Upper boundary: 30 tracks * 300s = 9000s
      const maxTracks = Array.from({ length: 30 }, (_, i) => ({
        id: `max_${i}`,
        artistId: 'artist_1',
        state: 'ready',
        durationSeconds: 300,
      })) as any[];
      vi.mocked(prisma.track.findMany).mockResolvedValueOnce(maxTracks);

      const maxRes = await albumService.publishAlbum('user_1', 'album_1');
      expect(maxRes.status).toBe('PUBLISHED');
    });
  });

  describe('deleteAlbum', () => {
    it('should delete album record and evict FGA/caches on success', async () => {
      const mockAlbum = { id: 'album_1', artistId: 'artist_1' } as any;
      const mockArtist = { id: 'artist_1', artistName: 'naezy' } as any;

      vi.mocked(prisma.album.findUnique).mockResolvedValueOnce(mockAlbum);
      vi.mocked(fgaClient.check).mockResolvedValueOnce({
        allowed: true,
      } as any);
      vi.mocked(prisma.album.delete).mockResolvedValueOnce({} as any);
      vi.mocked(fgaClient.write).mockResolvedValueOnce({} as any);
      vi.mocked(prisma.artistProfile.findUnique).mockResolvedValueOnce(
        mockArtist,
      );

      await albumService.deleteAlbum('user_1', 'album_1');

      expect(prisma.album.delete).toHaveBeenCalledWith({
        where: { id: 'album_1' },
      });
      expect(fgaClient.write).toHaveBeenCalledWith({
        deletes: [
          {
            user: 'artist_profile:artist_1',
            relation: 'parent_artist',
            object: 'album:album_1',
          },
          {
            user: 'platform:mainApp',
            relation: 'platform_ref',
            object: 'album:album_1',
          },
        ],
      });
      expect(cacheRedis.del).toHaveBeenCalledWith('album:metadata:album_1');
      expect(cacheRedis.del).toHaveBeenCalledWith('artist:profile:v2:naezy');
    });

    it('should throw NotFoundError if album does not exist', async () => {
      vi.mocked(prisma.album.findUnique).mockResolvedValueOnce(null);

      await expect(
        albumService.deleteAlbum('user_1', 'album_1'),
      ).rejects.toThrow(NotFoundError);
    });

    it('should throw ForbiddenError if user lacks can_delete permission', async () => {
      vi.mocked(prisma.album.findUnique).mockResolvedValueOnce({
        id: 'album_1',
        artistId: 'artist_1',
      } as any);
      vi.mocked(fgaClient.check).mockResolvedValueOnce({
        allowed: false,
      } as any);

      await expect(
        albumService.deleteAlbum('user_1', 'album_1'),
      ).rejects.toThrow(ForbiddenError);
      expect(prisma.album.delete).not.toHaveBeenCalled();
    });

    it('should log warning and still invalidate cache if FGA tuple deletion fails', async () => {
      const mockAlbum = { id: 'album_1', artistId: 'artist_1' } as any;
      vi.mocked(prisma.album.findUnique).mockResolvedValueOnce(mockAlbum);
      vi.mocked(fgaClient.check).mockResolvedValueOnce({
        allowed: true,
      } as any);
      vi.mocked(prisma.album.delete).mockResolvedValueOnce({} as any);
      vi.mocked(fgaClient.write).mockRejectedValueOnce(new Error('FGA error'));
      vi.mocked(prisma.artistProfile.findUnique).mockResolvedValueOnce(null);

      await expect(
        albumService.deleteAlbum('user_1', 'album_1'),
      ).resolves.toBeUndefined();

      expect(logger.warn).toHaveBeenCalled();
      expect(cacheRedis.del).toHaveBeenCalledWith('album:metadata:album_1');
    });
  });

  describe('getAlbumById', () => {
    it('should return cached album immediately on hit', async () => {
      const cachedAlbum = { id: 'album_1', status: 'PUBLISHED', tracks: [] };
      vi.mocked(cacheRedis.get).mockResolvedValueOnce(
        JSON.stringify(cachedAlbum),
      );

      const result = await albumService.getAlbumById('user_1', 'album_1');

      expect(cacheRedis.get).toHaveBeenCalledWith('album:metadata:album_1');
      expect(prisma.album.findUnique).not.toHaveBeenCalled();
      expect(result).toEqual(cachedAlbum);
    });

    it('should fetch from database, cache result, and dynamically map likes on miss', async () => {
      const mockAlbum = {
        id: 'album_1',
        status: 'PUBLISHED',
        tracks: [{ id: 'track_1', title: 'Song 1' }],
      } as any;
      const likedTrackRecords = [{ trackId: 'track_1' }] as any[];

      vi.mocked(cacheRedis.get).mockResolvedValueOnce(null);
      vi.mocked(prisma.album.findUnique).mockResolvedValueOnce(mockAlbum);
      vi.mocked(cacheRedis.set).mockResolvedValueOnce({} as any);
      vi.mocked(prisma.trackLike.findMany).mockResolvedValueOnce(
        likedTrackRecords,
      );

      const result = await albumService.getAlbumById('user_1', 'album_1');

      expect(prisma.album.findUnique).toHaveBeenCalledWith({
        where: { id: 'album_1' },
        include: { tracks: { orderBy: { trackNumber: 'asc' } } },
      });
      expect(cacheRedis.set).toHaveBeenCalledWith(
        'album:metadata:album_1',
        JSON.stringify(mockAlbum),
        'EX',
        86400,
      );
      expect(result.tracks[0].isLiked).toBe(true);
    });

    it('should throw NotFoundError if album is not found on cache miss', async () => {
      vi.mocked(cacheRedis.get).mockResolvedValueOnce(null);
      vi.mocked(prisma.album.findUnique).mockResolvedValueOnce(null);

      await expect(
        albumService.getAlbumById('user_1', 'album_1'),
      ).rejects.toThrow(NotFoundError);
    });

    it('should fall back to DB if cache read fails and tolerate cache write failure', async () => {
      const mockAlbum = {
        id: 'album_1',
        status: 'PUBLISHED',
        tracks: [{ id: 'track_1', title: 'Song 1' }],
      } as any;

      vi.mocked(cacheRedis.get).mockRejectedValueOnce(new Error('Redis down'));
      vi.mocked(prisma.album.findUnique).mockResolvedValueOnce(mockAlbum);
      vi.mocked(cacheRedis.set).mockRejectedValueOnce(new Error('Redis down'));

      const result = await albumService.getAlbumById(null, 'album_1');

      expect(prisma.album.findUnique).toHaveBeenCalledTimes(1);
      expect(prisma.trackLike.findMany).not.toHaveBeenCalled();
      expect(result.tracks[0].isLiked).toBe(false);
    });

    it('should map isLiked dynamically even on cache hit when tracks exist', async () => {
      const cachedAlbum = {
        id: 'album_1',
        status: 'PUBLISHED',
        tracks: [
          { id: 'track_1', title: 'Song 1' },
          { id: 'track_2', title: 'Song 2' },
        ],
      };
      vi.mocked(cacheRedis.get).mockResolvedValueOnce(
        JSON.stringify(cachedAlbum),
      );
      vi.mocked(prisma.trackLike.findMany).mockResolvedValueOnce([
        { trackId: 'track_2' },
      ] as any);

      const result = await albumService.getAlbumById('user_1', 'album_1');

      expect(prisma.album.findUnique).not.toHaveBeenCalled();
      expect(result.tracks).toEqual([
        { id: 'track_1', title: 'Song 1', isLiked: false },
        { id: 'track_2', title: 'Song 2', isLiked: true },
      ]);
    });

    it('should restrict DRAFT album access to authorized editors and never cache DRAFT albums', async () => {
      const draftAlbum = {
        id: 'album_1',
        status: 'DRAFT',
        tracks: [{ id: 'track_1', title: 'Draft Song' }],
      } as any;

      // Unauthenticated visitor
      vi.mocked(cacheRedis.get).mockResolvedValueOnce(null);
      vi.mocked(prisma.album.findUnique).mockResolvedValueOnce(draftAlbum);
      await expect(albumService.getAlbumById(null, 'album_1')).rejects.toThrow(
        ForbiddenError,
      );

      // Authenticated non-editor
      vi.mocked(cacheRedis.get).mockResolvedValueOnce(null);
      vi.mocked(prisma.album.findUnique).mockResolvedValueOnce(draftAlbum);
      vi.mocked(fgaClient.check).mockResolvedValueOnce({
        allowed: false,
      } as any);
      await expect(
        albumService.getAlbumById('other_user', 'album_1'),
      ).rejects.toThrow(ForbiddenError);

      // Authorized editor
      vi.mocked(cacheRedis.get).mockResolvedValueOnce(null);
      vi.mocked(prisma.album.findUnique).mockResolvedValueOnce(draftAlbum);
      vi.mocked(fgaClient.check).mockResolvedValueOnce({
        allowed: true,
      } as any);
      vi.mocked(prisma.trackLike.findMany).mockResolvedValueOnce([]);

      const result = await albumService.getAlbumById('owner_1', 'album_1');
      expect(result.id).toBe('album_1');
      expect(result.tracks[0].isLiked).toBe(false);
      expect(cacheRedis.set).not.toHaveBeenCalled();
    });

    it('should bypass cache read and write when CACHE_ENABLED is false', async () => {
      env.CACHE_ENABLED = false;
      const mockAlbum = {
        id: 'album_1',
        status: 'PUBLISHED',
        tracks: [{ id: 'track_1', title: 'Song 1' }],
      } as any;

      vi.mocked(prisma.album.findUnique).mockResolvedValueOnce(mockAlbum);

      const result = await albumService.getAlbumById(null, 'album_1');

      expect(cacheRedis.get).not.toHaveBeenCalled();
      expect(cacheRedis.set).not.toHaveBeenCalled();
      expect(prisma.album.findUnique).toHaveBeenCalledTimes(1);
      expect(result.tracks[0].isLiked).toBe(false);
    });
  });

  describe('getAlbumsByArtist', () => {
    it('should throw NotFoundError if artist profile does not exist', async () => {
      vi.mocked(prisma.artistProfile.findUnique).mockResolvedValueOnce(null);

      await expect(
        albumService.getAlbumsByArtist('user_1', 'missing_artist', 10),
      ).rejects.toThrow(NotFoundError);
    });

    it('should retrieve all albums if user is manager and map isLiked + pagination cursor', async () => {
      const mockArtist = { id: 'artist_1' } as any;
      const mockAlbums = [
        {
          id: 'album_1',
          status: 'DRAFT',
          tracks: [
            { id: 't1', likes: [{ userId: 'user_1' }] },
            { id: 't2', likes: [] },
          ],
        },
        {
          id: 'album_2',
          status: 'PUBLISHED',
          tracks: [],
        },
      ] as any[];

      vi.mocked(prisma.artistProfile.findUnique).mockResolvedValueOnce(
        mockArtist,
      );
      vi.mocked(fgaClient.check).mockResolvedValueOnce({
        allowed: true,
      } as any);
      vi.mocked(prisma.album.findMany).mockResolvedValueOnce(mockAlbums);

      const result = await albumService.getAlbumsByArtist(
        'user_1',
        'artist_1',
        1,
        'cursor_0',
      );

      expect(prisma.album.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          take: 2,
          skip: 1,
          cursor: { id: 'cursor_0' },
          where: { artistId: 'artist_1' },
          include: {
            tracks: expect.any(Object),
          },
        }),
      );
      expect(result.albums.length).toBe(1);
      expect(result.hasMore).toBe(true);
      expect(result.nextCursor).toBe('album_1');
      expect(result.albums[0].tracks).toEqual([
        { id: 't1', isLiked: true },
        { id: 't2', isLiked: false },
      ]);
    });

    it('should retrieve only published albums if user is public visitor or non-manager', async () => {
      const mockArtist = { id: 'artist_1' } as any;
      const mockAlbums = [{ id: 'album_1', status: 'PUBLISHED' }] as any[];

      vi.mocked(prisma.artistProfile.findUnique).mockResolvedValueOnce(
        mockArtist,
      );
      vi.mocked(prisma.album.findMany).mockResolvedValueOnce(mockAlbums);

      const publicResult = await albumService.getAlbumsByArtist(
        null,
        'artist_1',
        10,
      );

      expect(prisma.album.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { artistId: 'artist_1', status: 'PUBLISHED' },
        }),
      );
      expect(publicResult).toEqual({
        albums: mockAlbums,
        nextCursor: null,
        hasMore: false,
      });

      // Authenticated non-manager
      vi.mocked(prisma.artistProfile.findUnique).mockResolvedValueOnce(
        mockArtist,
      );
      vi.mocked(fgaClient.check).mockResolvedValueOnce({
        allowed: false,
      } as any);
      vi.mocked(prisma.album.findMany).mockResolvedValueOnce([
        { id: 'album_1', status: 'PUBLISHED' },
        { id: 'album_2', status: 'PUBLISHED' },
      ] as any[]);

      const nonManagerResult = await albumService.getAlbumsByArtist(
        'user_2',
        'artist_1',
        1,
        'cursor_0',
      );

      expect(prisma.album.findMany).toHaveBeenLastCalledWith(
        expect.objectContaining({
          take: 2,
          skip: 1,
          cursor: { id: 'cursor_0' },
          where: { artistId: 'artist_1', status: 'PUBLISHED' },
        }),
      );
      expect(nonManagerResult).toEqual({
        albums: [{ id: 'album_1', status: 'PUBLISHED' }],
        nextCursor: 'album_1',
        hasMore: true,
      });
    });
  });
});
