import { describe, it, expect, vi, beforeEach } from 'vitest';
import * as playlistService from './playlist.service';
import { prisma } from '../../lib/prisma';
import { fgaClient } from '../../lib/fga.client';
import { getUserTier, UserTier } from '../users/user.service';
import {
  NotFoundError,
  ForbiddenError,
  BadRequestError,
  PaymentRequiredError,
} from '../../lib/errors';

vi.mock('../users/user.service', () => ({
  getUserTier: vi.fn(),
  UserTier: {
    FREE: 'FREE',
    LITE: 'LITE',
    PRO: 'PRO',
  },
}));

describe('PlaylistService Unit Tests', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe('createPlaylist', () => {
    it('should throw PaymentRequiredError if playlist limit is reached', async () => {
      vi.mocked(prisma.subscription.findMany).mockResolvedValueOnce([]);
      vi.mocked(getUserTier).mockReturnValue(UserTier.FREE);
      vi.mocked(prisma.playlist.count).mockResolvedValueOnce(3); // Limit for FREE is 3

      await expect(
        playlistService.createPlaylist('user_1', {
          name: 'My Playlist',
          isPublic: true,
        }),
      ).rejects.toThrow(PaymentRequiredError);
    });

    it('should throw PaymentRequiredError if trying to create a private playlist on FREE tier', async () => {
      vi.mocked(prisma.subscription.findMany).mockResolvedValueOnce([]);
      vi.mocked(getUserTier).mockReturnValue(UserTier.FREE);
      vi.mocked(prisma.playlist.count).mockResolvedValueOnce(0);

      await expect(
        playlistService.createPlaylist('user_1', {
          name: 'My Private Playlist',
          isPublic: false, // Private
        }),
      ).rejects.toThrow(PaymentRequiredError);
    });

    it('should successfully create playlist and write FGA tuples on success', async () => {
      const mockPlaylist = {
        id: 'playlist_1',
        userId: 'user_1',
        name: 'My Playlist',
        isPublic: true,
      } as any;

      vi.mocked(prisma.subscription.findMany).mockResolvedValueOnce([]);
      vi.mocked(getUserTier).mockReturnValue(UserTier.FREE);
      vi.mocked(prisma.playlist.count).mockResolvedValueOnce(0);
      vi.mocked(prisma.playlist.create).mockResolvedValueOnce(mockPlaylist);
      vi.mocked(fgaClient.write).mockResolvedValueOnce({} as any);

      const result = await playlistService.createPlaylist('user_1', {
        name: 'My Playlist',
        isPublic: true,
      });

      expect(prisma.playlist.create).toHaveBeenCalledWith({
        data: {
          userId: 'user_1',
          name: 'My Playlist',
          isPublic: true,
          thumbnailUrl: undefined,
        },
      });
      expect(fgaClient.write).toHaveBeenCalledWith({
        writes: [
          {
            user: 'user:user_1',
            relation: 'owner',
            object: 'playlist:playlist_1',
          },
          {
            user: 'platform:mainApp',
            relation: 'platform_ref',
            object: 'playlist:playlist_1',
          },
        ],
      });
      expect(result).toEqual(mockPlaylist);
    });

    it('should throw BadRequestError if FGA tuple write fails', async () => {
      const mockPlaylist = {
        id: 'playlist_1',
        userId: 'user_1',
        name: 'My Playlist',
        isPublic: true,
      } as any;

      vi.mocked(prisma.subscription.findMany).mockResolvedValueOnce([]);
      vi.mocked(getUserTier).mockReturnValue(UserTier.FREE);
      vi.mocked(prisma.playlist.count).mockResolvedValueOnce(0);
      vi.mocked(prisma.playlist.create).mockResolvedValueOnce(mockPlaylist);
      vi.mocked(fgaClient.write).mockRejectedValueOnce(new Error('FGA Failed'));

      await expect(
        playlistService.createPlaylist('user_1', {
          name: 'My Playlist',
          isPublic: true,
        }),
      ).rejects.toThrow(BadRequestError);
    });

    it('should throw BadRequestError if FGA tuple write rejects with a non-Error value', async () => {
      const mockPlaylist = {
        id: 'playlist_1',
        userId: 'user_1',
        name: 'My Playlist',
        isPublic: true,
      } as any;

      vi.mocked(prisma.subscription.findMany).mockResolvedValueOnce([]);
      vi.mocked(getUserTier).mockReturnValue(UserTier.FREE);
      vi.mocked(prisma.playlist.count).mockResolvedValueOnce(0);
      vi.mocked(prisma.playlist.create).mockResolvedValueOnce(mockPlaylist);
      vi.mocked(fgaClient.write).mockRejectedValueOnce('FGA string failure');

      await expect(
        playlistService.createPlaylist('user_1', {
          name: 'My Playlist',
          isPublic: true,
        }),
      ).rejects.toThrow(BadRequestError);
    });

    it('should allow creating a private playlist on a paid tier (LITE)', async () => {
      const mockPlaylist = {
        id: 'playlist_2',
        userId: 'user_1',
        name: 'Private LITE',
        isPublic: false,
        thumbnailUrl: 'https://example.com/thumb.png',
      } as any;

      vi.mocked(prisma.subscription.findMany).mockResolvedValueOnce([]);
      vi.mocked(getUserTier).mockReturnValue(UserTier.LITE);
      vi.mocked(prisma.playlist.count).mockResolvedValueOnce(19); // LITE limit is 20
      vi.mocked(prisma.playlist.create).mockResolvedValueOnce(mockPlaylist);
      vi.mocked(fgaClient.write).mockResolvedValueOnce({} as any);

      const result = await playlistService.createPlaylist('user_1', {
        name: 'Private LITE',
        isPublic: false,
        thumbnailUrl: 'https://example.com/thumb.png',
      });

      expect(result).toEqual(mockPlaylist);
      expect(prisma.playlist.create).toHaveBeenCalledWith({
        data: {
          userId: 'user_1',
          name: 'Private LITE',
          isPublic: false,
          thumbnailUrl: 'https://example.com/thumb.png',
        },
      });
    });
  });

  describe('getPlaylistById', () => {
    it('should throw NotFoundError if playlist does not exist', async () => {
      vi.mocked(prisma.playlist.findUnique).mockResolvedValueOnce(null);

      await expect(
        playlistService.getPlaylistById('user_1', 'playlist_1'),
      ).rejects.toThrow(NotFoundError);
    });

    it('should throw ForbiddenError if playlist is private and FGA access check fails', async () => {
      const mockPlaylist = {
        id: 'playlist_1',
        name: 'Private List',
        isPublic: false,
        userId: 'user_other',
        tracks: [],
      } as any;

      vi.mocked(prisma.playlist.findUnique).mockResolvedValueOnce(mockPlaylist);
      vi.mocked(fgaClient.check).mockResolvedValueOnce({
        allowed: false,
      } as any);

      await expect(
        playlistService.getPlaylistById('user_1', 'playlist_1'),
      ).rejects.toThrow(ForbiddenError);
    });

    it('should throw ForbiddenError if playlist is private and user is a guest (null)', async () => {
      const mockPlaylist = {
        id: 'playlist_1',
        name: 'Private List',
        isPublic: false,
        userId: 'user_other',
        tracks: [],
      } as any;

      vi.mocked(prisma.playlist.findUnique).mockResolvedValueOnce(mockPlaylist);

      await expect(
        playlistService.getPlaylistById(null, 'playlist_1'),
      ).rejects.toThrow(ForbiddenError);
      expect(fgaClient.check).not.toHaveBeenCalled();
    });

    it('should allow access to private playlist if FGA can_view check succeeds', async () => {
      const mockPlaylist = {
        id: 'playlist_1',
        name: 'Private List',
        isPublic: false,
        userId: 'user_1',
        tracks: [],
      } as any;

      vi.mocked(prisma.playlist.findUnique).mockResolvedValueOnce(mockPlaylist);
      vi.mocked(fgaClient.check).mockResolvedValueOnce({
        allowed: true,
      } as any);

      const result = await playlistService.getPlaylistById(
        'user_1',
        'playlist_1',
      );

      expect(fgaClient.check).toHaveBeenCalledWith({
        user: 'user:user_1',
        relation: 'can_view',
        object: 'playlist:playlist_1',
      });
      expect(result.name).toBe('Private List');
      expect(result.tracks).toEqual([]);
    });

    it('should return playlist, filter non-ready tracks, and map isLiked correctly for guest and authenticated users', async () => {
      const addedAt = new Date('2026-01-01T00:00:00Z');
      const mockPlaylist = {
        id: 'playlist_1',
        name: 'Public List',
        isPublic: true,
        userId: 'user_2',
        tracks: [
          {
            position: 1,
            addedAt,
            track: {
              id: 'track_1',
              title: 'Song 1',
              state: 'ready',
              likes: [{ userId: 'user_1' }],
            },
          },
          {
            position: 2,
            addedAt,
            track: {
              id: 'track_2',
              title: 'Song 2 (Not Liked)',
              state: 'ready',
              likes: [],
            },
          },
          {
            position: 3,
            addedAt,
            track: {
              id: 'track_3',
              title: 'Song 3 (Processing)',
              state: 'processing',
              likes: [],
            },
          },
        ],
      } as any;

      vi.mocked(prisma.playlist.findUnique).mockResolvedValueOnce(mockPlaylist);

      const result = await playlistService.getPlaylistById(
        'user_1',
        'playlist_1',
      );

      expect(result.name).toBe('Public List');
      expect(result.tracks).toHaveLength(2);
      expect(result.tracks[0]).toEqual({
        id: 'track_1',
        title: 'Song 1',
        state: 'ready',
        artistName: '',
        albumTitle: null,
        coverArtUrl: null,
        position: 1,
        addedAt,
        isLiked: true,
      });
      expect(result.tracks[0]).not.toHaveProperty('likes');
      expect(result.tracks[1].isLiked).toBe(false);
    });

    it('should include artistName and only expose PUBLISHED non-deleted album metadata', async () => {
      const addedAt = new Date('2026-01-01T00:00:00Z');
      const mockPlaylist = {
        id: 'playlist_1',
        name: 'Mixed List',
        isPublic: true,
        userId: 'user_2',
        tracks: [
          {
            position: 1,
            addedAt,
            track: {
              id: 't_pub',
              title: 'Published',
              state: 'ready',
              artist: { artistName: 'Talha Anjum' },
              album: {
                title: 'Open Letter',
                coverArtUrl: 'https://example.com/cover.jpg',
                status: 'PUBLISHED',
                deletedAt: null,
              },
              likes: [],
            },
          },
          {
            position: 2,
            addedAt,
            track: {
              id: 't_draft',
              title: 'Draft Album Track',
              state: 'ready',
              artist: { artistName: 'Talha Anjum' },
              album: {
                title: 'Secret Draft',
                coverArtUrl: 'https://example.com/draft.jpg',
                status: 'DRAFT',
                deletedAt: null,
              },
              likes: [],
            },
          },
          {
            position: 3,
            addedAt,
            track: {
              id: 't_del',
              title: 'Deleted Album Track',
              state: 'ready',
              artist: { artistName: 'Talha Anjum' },
              album: {
                title: 'Gone Album',
                coverArtUrl: 'https://example.com/gone.jpg',
                status: 'PUBLISHED',
                deletedAt: new Date('2026-01-02T00:00:00Z'),
              },
              likes: [],
            },
          },
          {
            position: 4,
            addedAt,
            track: {
              id: 't_solo',
              title: 'Standalone',
              state: 'ready',
              artist: { artistName: 'Bellamy' },
              album: null,
              likes: [],
            },
          },
        ],
      } as any;

      vi.mocked(prisma.playlist.findUnique).mockResolvedValueOnce(mockPlaylist);

      const result = await playlistService.getPlaylistById(null, 'playlist_1');

      expect(result.tracks[0]).toMatchObject({
        artistName: 'Talha Anjum',
        albumTitle: 'Open Letter',
        coverArtUrl: 'https://example.com/cover.jpg',
      });
      expect(result.tracks[0]).not.toHaveProperty('artist');
      expect(result.tracks[0]).not.toHaveProperty('album');
      expect(result.tracks[1]).toMatchObject({
        artistName: 'Talha Anjum',
        albumTitle: null,
        coverArtUrl: null,
      });
      expect(result.tracks[2]).toMatchObject({
        artistName: 'Talha Anjum',
        albumTitle: null,
        coverArtUrl: null,
      });
      expect(result.tracks[3]).toMatchObject({
        artistName: 'Bellamy',
        albumTitle: null,
        coverArtUrl: null,
      });
    });

    it('should return public playlist for guest (null userId) with isLiked false', async () => {
      const addedAt = new Date('2026-01-01T00:00:00Z');
      const mockPlaylist = {
        id: 'playlist_1',
        name: 'Public List',
        isPublic: true,
        userId: 'user_2',
        tracks: [
          {
            position: 1,
            addedAt,
            track: {
              id: 'track_1',
              title: 'Song 1',
              state: 'ready',
            },
          },
        ],
      } as any;

      vi.mocked(prisma.playlist.findUnique).mockResolvedValueOnce(mockPlaylist);

      const result = await playlistService.getPlaylistById(null, 'playlist_1');

      expect(prisma.playlist.findUnique).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: 'playlist_1' },
        }),
      );
      expect(result.tracks).toHaveLength(1);
      expect(result.tracks[0].isLiked).toBe(false);
    });
  });

  describe('updatePlaylist', () => {
    it('should throw ForbiddenError if FGA check fails', async () => {
      vi.mocked(fgaClient.check).mockResolvedValueOnce({
        allowed: false,
      } as any);

      await expect(
        playlistService.updatePlaylist('user_1', 'playlist_1', {
          name: 'New Name',
        }),
      ).rejects.toThrow(ForbiddenError);
    });

    it('should throw NotFoundError if playlist does not exist', async () => {
      vi.mocked(fgaClient.check).mockResolvedValueOnce({
        allowed: true,
      } as any);
      vi.mocked(prisma.playlist.findUnique).mockResolvedValueOnce(null);

      await expect(
        playlistService.updatePlaylist('user_1', 'playlist_1', {
          name: 'New Name',
        }),
      ).rejects.toThrow(NotFoundError);
    });

    it('should throw PaymentRequiredError when updating playlist to private on FREE tier', async () => {
      vi.mocked(fgaClient.check).mockResolvedValueOnce({
        allowed: true,
      } as any);
      vi.mocked(prisma.playlist.findUnique).mockResolvedValueOnce({
        id: 'playlist_1',
        userId: 'user_1',
      } as any);
      vi.mocked(prisma.subscription.findMany).mockResolvedValueOnce([]);
      vi.mocked(getUserTier).mockReturnValue(UserTier.FREE);

      await expect(
        playlistService.updatePlaylist('user_1', 'playlist_1', {
          isPublic: false,
        }),
      ).rejects.toThrow(PaymentRequiredError);
      expect(prisma.playlist.count).not.toHaveBeenCalled();
    });

    it('should throw BadRequestError if trackOrder contains a track not in the playlist', async () => {
      vi.mocked(fgaClient.check).mockResolvedValueOnce({
        allowed: true,
      } as any);
      vi.mocked(prisma.playlist.findUnique).mockResolvedValueOnce({
        id: 'playlist_1',
        userId: 'user_1',
      } as any);
      vi.mocked(prisma.subscription.findMany).mockResolvedValueOnce([]);
      vi.mocked(getUserTier).mockReturnValue(UserTier.FREE);
      vi.mocked(prisma.playlist.update).mockResolvedValueOnce({
        id: 'playlist_1',
      } as any);
      vi.mocked(prisma.playlistTrack.findMany).mockResolvedValueOnce([
        { trackId: 'track_1' },
      ] as any);

      await expect(
        playlistService.updatePlaylist('user_1', 'playlist_1', {
          trackOrder: ['track_unknown'],
        }),
      ).rejects.toThrow(BadRequestError);
    });

    it('should throw BadRequestError if trackOrder length does not match existing tracks count', async () => {
      vi.mocked(fgaClient.check).mockResolvedValueOnce({
        allowed: true,
      } as any);
      vi.mocked(prisma.playlist.findUnique).mockResolvedValueOnce({
        id: 'playlist_1',
        userId: 'user_1',
      } as any);
      vi.mocked(prisma.subscription.findMany).mockResolvedValueOnce([]);
      vi.mocked(getUserTier).mockReturnValue(UserTier.FREE);
      vi.mocked(prisma.playlist.update).mockResolvedValueOnce({
        id: 'playlist_1',
      } as any);
      vi.mocked(prisma.playlistTrack.findMany).mockResolvedValueOnce([
        { trackId: 'track_1' },
        { trackId: 'track_2' },
      ] as any);

      await expect(
        playlistService.updatePlaylist('user_1', 'playlist_1', {
          trackOrder: ['track_1'],
        }),
      ).rejects.toThrow(BadRequestError);
    });

    it('should skip bulkUpdateTrackPositions when trackOrder is empty or omitted', async () => {
      vi.mocked(fgaClient.check).mockResolvedValueOnce({
        allowed: true,
      } as any);
      vi.mocked(prisma.playlist.findUnique).mockResolvedValueOnce({
        id: 'playlist_1',
        userId: 'user_1',
      } as any);
      vi.mocked(prisma.subscription.findMany).mockResolvedValueOnce([]);
      vi.mocked(getUserTier).mockReturnValue(UserTier.FREE);
      vi.mocked(prisma.playlist.update).mockResolvedValueOnce({
        id: 'playlist_1',
        name: 'Only Metadata',
      } as any);

      const result = await playlistService.updatePlaylist(
        'user_1',
        'playlist_1',
        {
          name: 'Only Metadata',
          trackOrder: [],
        },
      );

      expect(result.name).toBe('Only Metadata');
      expect(prisma.playlistTrack.findMany).not.toHaveBeenCalled();
      expect(prisma.$executeRawUnsafe).not.toHaveBeenCalled();
    });
  });

  describe('deletePlaylist', () => {
    it('should throw ForbiddenError if FGA delete check fails', async () => {
      vi.mocked(fgaClient.check).mockResolvedValueOnce({
        allowed: false,
      } as any);

      await expect(
        playlistService.deletePlaylist('user_1', 'playlist_1'),
      ).rejects.toThrow(ForbiddenError);
    });

    it('should throw NotFoundError if playlist does not exist', async () => {
      vi.mocked(fgaClient.check).mockResolvedValueOnce({
        allowed: true,
      } as any);
      vi.mocked(prisma.playlist.findUnique).mockResolvedValueOnce(null);

      await expect(
        playlistService.deletePlaylist('user_1', 'playlist_1'),
      ).rejects.toThrow(NotFoundError);
    });

    it('should successfully delete playlist and FGA tuples', async () => {
      const mockPlaylist = {
        id: 'playlist_1',
        userId: 'user_1',
      } as any;

      vi.mocked(fgaClient.check).mockResolvedValueOnce({
        allowed: true,
      } as any);
      vi.mocked(prisma.playlist.findUnique).mockResolvedValueOnce(mockPlaylist);
      vi.mocked(prisma.playlist.delete).mockResolvedValueOnce({} as any);
      vi.mocked(fgaClient.write).mockResolvedValueOnce({} as any);

      await playlistService.deletePlaylist('user_1', 'playlist_1');

      expect(prisma.playlist.delete).toHaveBeenCalledWith({
        where: { id: 'playlist_1' },
      });
      expect(fgaClient.write).toHaveBeenCalledWith({
        deletes: [
          {
            user: 'user:user_1',
            relation: 'owner',
            object: 'playlist:playlist_1',
          },
          {
            user: 'platform:mainApp',
            relation: 'platform_ref',
            object: 'playlist:playlist_1',
          },
        ],
      });
    });

    it('should not throw if OpenFGA tuple purge fails on delete', async () => {
      const mockPlaylist = {
        id: 'playlist_1',
        userId: 'user_1',
      } as any;

      vi.mocked(fgaClient.check).mockResolvedValueOnce({
        allowed: true,
      } as any);
      vi.mocked(prisma.playlist.findUnique).mockResolvedValueOnce(mockPlaylist);
      vi.mocked(prisma.playlist.delete).mockResolvedValueOnce({} as any);
      vi.mocked(fgaClient.write).mockRejectedValueOnce(
        new Error('FGA unreachable'),
      );

      await expect(
        playlistService.deletePlaylist('user_1', 'playlist_1'),
      ).resolves.toBeUndefined();
      expect(prisma.playlist.delete).toHaveBeenCalledWith({
        where: { id: 'playlist_1' },
      });
    });
  });

  describe('addTracksToPlaylist', () => {
    it('should throw ForbiddenError if FGA can_edit check fails', async () => {
      vi.mocked(fgaClient.check).mockResolvedValueOnce({
        allowed: false,
      } as any);

      await expect(
        playlistService.addTracksToPlaylist('user_1', 'playlist_1', [
          'track_1',
        ]),
      ).rejects.toThrow(ForbiddenError);
    });

    it('should throw NotFoundError if playlist does not exist', async () => {
      vi.mocked(fgaClient.check).mockResolvedValueOnce({
        allowed: true,
      } as any);
      vi.mocked(prisma.playlist.findUnique).mockResolvedValueOnce(null);

      await expect(
        playlistService.addTracksToPlaylist('user_1', 'playlist_1', [
          'track_1',
        ]),
      ).rejects.toThrow(NotFoundError);
    });

    it('should throw BadRequestError if any requested track does not exist', async () => {
      const mockPlaylist = { id: 'playlist_1', userId: 'user_1' } as any;

      vi.mocked(fgaClient.check).mockResolvedValueOnce({
        allowed: true,
      } as any);
      vi.mocked(prisma.playlist.findUnique).mockResolvedValueOnce(mockPlaylist);
      vi.mocked(prisma.track.findMany).mockResolvedValueOnce([]);

      await expect(
        playlistService.addTracksToPlaylist('user_1', 'playlist_1', [
          'missing_track',
        ]),
      ).rejects.toThrow(BadRequestError);
    });

    it('should throw BadRequestError if any requested track is not ready', async () => {
      const mockPlaylist = { id: 'playlist_1', userId: 'user_1' } as any;

      vi.mocked(fgaClient.check).mockResolvedValueOnce({
        allowed: true,
      } as any);
      vi.mocked(prisma.playlist.findUnique).mockResolvedValueOnce(mockPlaylist);
      vi.mocked(prisma.track.findMany).mockResolvedValueOnce([
        { id: 'track_1', state: 'processing' },
      ] as any);

      await expect(
        playlistService.addTracksToPlaylist('user_1', 'playlist_1', [
          'track_1',
        ]),
      ).rejects.toThrow(BadRequestError);
    });

    it('should throw PaymentRequiredError if track capacity limit is exceeded', async () => {
      const mockPlaylist = { id: 'playlist_1', userId: 'user_1' } as any;
      const mockTracks = [
        { id: 'track_1', state: 'ready' },
        { id: 'track_2', state: 'ready' },
        { id: 'track_3', state: 'ready' },
        { id: 'track_4', state: 'ready' },
        { id: 'track_5', state: 'ready' },
        { id: 'track_6', state: 'ready' },
      ];

      vi.mocked(fgaClient.check).mockResolvedValueOnce({
        allowed: true,
      } as any);
      vi.mocked(prisma.playlist.findUnique).mockResolvedValueOnce(mockPlaylist);
      vi.mocked(prisma.track.findMany).mockResolvedValueOnce(mockTracks as any);
      vi.mocked(prisma.subscription.findMany).mockResolvedValueOnce([]);
      vi.mocked(getUserTier).mockReturnValue(UserTier.FREE);
      vi.mocked(prisma.playlistTrack.count).mockResolvedValueOnce(10); // FREE limit is 15; 10 + 6 = 16 > 15

      await expect(
        playlistService.addTracksToPlaylist('user_1', 'playlist_1', [
          'track_1',
          'track_2',
          'track_3',
          'track_4',
          'track_5',
          'track_6',
        ]),
      ).rejects.toThrow(PaymentRequiredError);
    });

    it('should add tracks starting at position 1 when playlist is empty and skip duplicates', async () => {
      const mockPlaylist = { id: 'playlist_1', userId: 'user_1' } as any;
      const mockTracks = [
        { id: 'track_1', state: 'ready' },
        { id: 'track_2', state: 'ready' },
      ];

      vi.mocked(fgaClient.check).mockResolvedValueOnce({
        allowed: true,
      } as any);
      vi.mocked(prisma.playlist.findUnique).mockResolvedValueOnce(mockPlaylist);
      vi.mocked(prisma.track.findMany).mockResolvedValueOnce(mockTracks as any);
      vi.mocked(prisma.subscription.findMany).mockResolvedValueOnce([]);
      vi.mocked(getUserTier).mockReturnValue(UserTier.FREE);
      vi.mocked(prisma.playlistTrack.count).mockResolvedValueOnce(13); // 13 + 2 = 15 (exact FREE boundary)
      vi.mocked(prisma.playlistTrack.findFirst).mockResolvedValueOnce(null); // empty playlist
      vi.mocked(prisma.playlistTrack.findMany).mockResolvedValueOnce([
        { trackId: 'track_1' }, // already in playlist
      ] as any);
      vi.mocked(prisma.playlistTrack.createMany).mockResolvedValueOnce(
        {} as any,
      );

      await playlistService.addTracksToPlaylist('user_1', 'playlist_1', [
        'track_1',
        'track_2',
      ]);

      expect(prisma.playlistTrack.createMany).toHaveBeenCalledWith({
        data: [
          {
            playlistId: 'playlist_1',
            trackId: 'track_2',
            position: 1,
          },
        ],
      });
    });

    it('should not call createMany if all requested tracks are already in playlist', async () => {
      const mockPlaylist = { id: 'playlist_1', userId: 'user_1' } as any;
      const mockTracks = [{ id: 'track_1', state: 'ready' }];

      vi.mocked(fgaClient.check).mockResolvedValueOnce({
        allowed: true,
      } as any);
      vi.mocked(prisma.playlist.findUnique).mockResolvedValueOnce(mockPlaylist);
      vi.mocked(prisma.track.findMany).mockResolvedValueOnce(mockTracks as any);
      vi.mocked(prisma.subscription.findMany).mockResolvedValueOnce([]);
      vi.mocked(getUserTier).mockReturnValue(UserTier.FREE);
      vi.mocked(prisma.playlistTrack.count).mockResolvedValueOnce(1);
      vi.mocked(prisma.playlistTrack.findFirst).mockResolvedValueOnce({
        position: 1,
      } as any);
      vi.mocked(prisma.playlistTrack.findMany).mockResolvedValueOnce([
        { trackId: 'track_1' },
      ] as any);

      await playlistService.addTracksToPlaylist('user_1', 'playlist_1', [
        'track_1',
      ]);

      expect(prisma.playlistTrack.createMany).not.toHaveBeenCalled();
    });

    it('should add tracks successfully if capacity allows', async () => {
      const mockPlaylist = { id: 'playlist_1', userId: 'user_1' } as any;
      const mockTracks = [{ id: 'track_1', state: 'ready' }];

      vi.mocked(fgaClient.check).mockResolvedValueOnce({
        allowed: true,
      } as any);
      vi.mocked(prisma.playlist.findUnique).mockResolvedValueOnce(mockPlaylist);
      vi.mocked(prisma.track.findMany).mockResolvedValueOnce(mockTracks as any);
      vi.mocked(prisma.subscription.findMany).mockResolvedValueOnce([]);
      vi.mocked(getUserTier).mockReturnValue(UserTier.FREE);
      vi.mocked(prisma.playlistTrack.count).mockResolvedValueOnce(10);
      vi.mocked(prisma.playlistTrack.findFirst).mockResolvedValueOnce({
        position: 2,
      } as any);
      vi.mocked(prisma.playlistTrack.findMany).mockResolvedValueOnce([]);
      vi.mocked(prisma.playlistTrack.createMany).mockResolvedValueOnce(
        {} as any,
      );

      await playlistService.addTracksToPlaylist('user_1', 'playlist_1', [
        'track_1',
      ]);

      expect(prisma.playlistTrack.createMany).toHaveBeenCalledWith({
        data: [
          {
            playlistId: 'playlist_1',
            trackId: 'track_1',
            position: 3,
          },
        ],
      });
    });
  });

  describe('updatePlaylist reordering', () => {
    it('should successfully update metadata and handle track order shifts', async () => {
      const mockPlaylist = {
        id: 'playlist_1',
        userId: 'user_1',
        tracks: [{ trackId: 'track_1' }],
      } as any;

      vi.mocked(fgaClient.check).mockResolvedValueOnce({
        allowed: true,
      } as any);
      vi.mocked(prisma.playlist.findUnique).mockResolvedValueOnce(mockPlaylist);
      vi.mocked(prisma.playlistTrack.findMany).mockResolvedValueOnce([
        { trackId: 'track_1' },
      ] as any);
      vi.mocked(prisma.playlist.update).mockResolvedValueOnce({
        id: 'playlist_1',
      } as any);

      await playlistService.updatePlaylist('user_1', 'playlist_1', {
        name: 'New Title',
        trackOrder: ['track_1'],
      });

      expect(prisma.playlist.update).toHaveBeenCalled();
    });
  });

  describe('removeTrackFromPlaylist', () => {
    it('should throw ForbiddenError if FGA can_edit check fails', async () => {
      vi.mocked(fgaClient.check).mockResolvedValueOnce({
        allowed: false,
      } as any);

      await expect(
        playlistService.removeTrackFromPlaylist(
          'user_1',
          'playlist_1',
          'track_1',
        ),
      ).rejects.toThrow(ForbiddenError);
    });

    it('should throw NotFoundError if playlist does not exist', async () => {
      vi.mocked(fgaClient.check).mockResolvedValueOnce({
        allowed: true,
      } as any);
      vi.mocked(prisma.playlist.findUnique).mockResolvedValueOnce(null);

      await expect(
        playlistService.removeTrackFromPlaylist(
          'user_1',
          'playlist_1',
          'track_1',
        ),
      ).rejects.toThrow(NotFoundError);
    });

    it('should throw NotFoundError if track is not in the playlist', async () => {
      const mockPlaylist = { id: 'playlist_1', userId: 'user_1' } as any;
      vi.mocked(fgaClient.check).mockResolvedValueOnce({
        allowed: true,
      } as any);
      vi.mocked(prisma.playlist.findUnique).mockResolvedValueOnce(mockPlaylist);
      vi.mocked(prisma.playlistTrack.findUnique).mockResolvedValueOnce(null); // not in playlist

      await expect(
        playlistService.removeTrackFromPlaylist(
          'user_1',
          'playlist_1',
          'track_1',
        ),
      ).rejects.toThrow(NotFoundError);
    });

    it('should delete the track and shift other positions sequentially', async () => {
      const mockPlaylist = { id: 'playlist_1', userId: 'user_1' } as any;
      vi.mocked(fgaClient.check).mockResolvedValueOnce({
        allowed: true,
      } as any);
      vi.mocked(prisma.playlist.findUnique).mockResolvedValueOnce(mockPlaylist);
      vi.mocked(prisma.playlistTrack.findUnique).mockResolvedValueOnce({
        playlistId: 'playlist_1',
        trackId: 'track_1',
        position: 1,
      } as any);
      vi.mocked(prisma.playlistTrack.delete).mockResolvedValueOnce({} as any);
      vi.mocked(prisma.playlistTrack.findMany).mockResolvedValueOnce([
        { trackId: 'track_2', position: 2 },
      ] as any);

      await playlistService.removeTrackFromPlaylist(
        'user_1',
        'playlist_1',
        'track_1',
      );

      expect(prisma.playlistTrack.delete).toHaveBeenCalled();
      expect(prisma.$executeRawUnsafe).toHaveBeenCalled();
    });

    it('should skip bulkUpdateTrackPositions when removing the last remaining track', async () => {
      const mockPlaylist = { id: 'playlist_1', userId: 'user_1' } as any;
      vi.mocked(fgaClient.check).mockResolvedValueOnce({
        allowed: true,
      } as any);
      vi.mocked(prisma.playlist.findUnique).mockResolvedValueOnce(mockPlaylist);
      vi.mocked(prisma.playlistTrack.findUnique).mockResolvedValueOnce({
        playlistId: 'playlist_1',
        trackId: 'track_1',
        position: 1,
      } as any);
      vi.mocked(prisma.playlistTrack.delete).mockResolvedValueOnce({} as any);
      vi.mocked(prisma.playlistTrack.findMany).mockResolvedValueOnce([]);

      await playlistService.removeTrackFromPlaylist(
        'user_1',
        'playlist_1',
        'track_1',
      );

      expect(prisma.playlistTrack.delete).toHaveBeenCalled();
      expect(prisma.$executeRawUnsafe).not.toHaveBeenCalled();
    });
  });

  describe('searchPlaylists', () => {
    it('should return list of matching public playlists', async () => {
      vi.mocked(prisma.playlist.findMany).mockResolvedValueOnce([
        { id: 'playlist_1', name: 'Rap Classics', isPublic: true },
      ] as any);

      const result = await playlistService.searchPlaylists(
        'user_1',
        'Rap',
        undefined,
        10,
      );

      expect(result).toEqual({
        data: [{ id: 'playlist_1', name: 'Rap Classics', isPublic: true }],
        nextCursor: null,
        hasMore: false,
      });
    });

    it('should filter only public playlists for guest (null userId) and support cursor pagination', async () => {
      vi.mocked(prisma.playlist.findMany).mockResolvedValueOnce([
        { id: 'p_1', name: 'A', isPublic: true },
        { id: 'p_2', name: 'B', isPublic: true },
        { id: 'p_3', name: 'C', isPublic: true },
      ] as any);

      const result = await playlistService.searchPlaylists(
        null,
        undefined,
        'p_0',
        2,
      );

      expect(prisma.playlist.findMany).toHaveBeenCalledWith({
        take: 3,
        skip: 1,
        cursor: { id: 'p_0' },
        where: {
          AND: [{}, { isPublic: true }],
        },
        orderBy: { id: 'asc' },
      });
      expect(result).toEqual({
        data: [
          { id: 'p_1', name: 'A', isPublic: true },
          { id: 'p_2', name: 'B', isPublic: true },
        ],
        nextCursor: 'p_2',
        hasMore: true,
      });
    });
  });

  describe('getUserPlaylists', () => {
    it('should fetch user public and own playlists when requester is target user', async () => {
      vi.mocked(prisma.playlist.findMany).mockResolvedValueOnce([
        { id: 'playlist_1', name: 'My List', isPublic: false },
      ] as any);

      const result = await playlistService.getUserPlaylists(
        'user_1',
        'user_1',
        undefined,
        10,
      );

      expect(prisma.playlist.findMany).toHaveBeenCalledWith({
        take: 11,
        skip: undefined,
        cursor: undefined,
        where: {
          userId: 'user_1',
          isPublic: undefined,
        },
        orderBy: { id: 'asc' },
      });
      expect(result).toEqual({
        data: [{ id: 'playlist_1', name: 'My List', isPublic: false }],
        nextCursor: null,
        hasMore: false,
      });
    });

    it('should fetch only public playlists when requester is a different user or guest, with cursor pagination', async () => {
      vi.mocked(prisma.playlist.findMany).mockResolvedValueOnce([
        { id: 'p_1', name: 'Public 1', isPublic: true },
        { id: 'p_2', name: 'Public 2', isPublic: true },
      ] as any);

      const result = await playlistService.getUserPlaylists(
        null,
        'user_2',
        'p_0',
        1,
      );

      expect(prisma.playlist.findMany).toHaveBeenCalledWith({
        take: 2,
        skip: 1,
        cursor: { id: 'p_0' },
        where: {
          userId: 'user_2',
          isPublic: true,
        },
        orderBy: { id: 'asc' },
      });
      expect(result).toEqual({
        data: [{ id: 'p_1', name: 'Public 1', isPublic: true }],
        nextCursor: 'p_1',
        hasMore: true,
      });
    });
  });
});
