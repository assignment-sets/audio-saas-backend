import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import * as artistService from './artist.service';
import { prisma } from '../../lib/prisma';
import { fgaClient } from '../../lib/fga.client';
import { cacheRedis } from '../../lib/cacheRedis.client';
import { env } from '../../config/env_setup/env';
import { getUserTier, UserTier } from '../users/user.service';
import { Prisma } from '@prisma/client';
import { addArtistJob } from '../../lib/queue.client';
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

describe('ArtistService Unit Tests', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    env.CACHE_ENABLED = true;
  });

  describe('createProfile', () => {
    it('should successfully create an artist profile and queue outbox task', async () => {
      const mockProfile = {
        id: 'artist_1',
        userId: 'user_1',
        artistName: 'Naezy',
        bio: 'rap artist',
        verified: false,
      } as any;
      const mockOutbox = { id: 'outbox_1' } as any;

      vi.mocked(prisma.artistProfile.create).mockResolvedValueOnce(mockProfile);
      vi.mocked(prisma.outbox.create).mockResolvedValueOnce(mockOutbox);

      const result = await artistService.createProfile('user_1', {
        artistName: 'Naezy',
        bio: 'rap artist',
      });

      expect(prisma.artistProfile.create).toHaveBeenCalledWith({
        data: {
          userId: 'user_1',
          artistName: 'Naezy',
          bio: 'rap artist',
        },
      });
      expect(prisma.outbox.create).toHaveBeenCalledWith({
        data: {
          type: 'CREATE_ARTIST_PROFILE',
          payload: { userId: 'user_1', profileId: 'artist_1' },
          status: 'PENDING',
        },
      });
      expect(addArtistJob).toHaveBeenCalledWith('process-outbox', {
        outboxId: 'outbox_1',
      });
      expect(result).toEqual(mockProfile);
    });

    it('should still return profile if queuing the outbox job fails', async () => {
      const mockProfile = {
        id: 'artist_1',
        userId: 'user_1',
        artistName: 'Naezy',
      } as any;
      vi.mocked(prisma.artistProfile.create).mockResolvedValueOnce(mockProfile);
      vi.mocked(prisma.outbox.create).mockResolvedValueOnce({
        id: 'outbox_1',
      } as any);
      vi.mocked(addArtistJob).mockRejectedValueOnce(new Error('Redis down'));

      const result = await artistService.createProfile('user_1', {
        artistName: 'Naezy',
      });

      expect(result).toEqual(mockProfile);
    });

    it('should throw BadRequestError if user already has an artist profile (P2002 user_id)', async () => {
      const err = new Prisma.PrismaClientKnownRequestError(
        'Unique constraint',
        {
          code: 'P2002',
          clientVersion: '5.0.0',
          meta: { target: ['user_id'] },
        },
      );
      vi.mocked(prisma.artistProfile.create).mockRejectedValueOnce(err);

      await expect(
        artistService.createProfile('user_1', { artistName: 'Naezy' }),
      ).rejects.toThrow(
        new BadRequestError('Artist profile already exists for this user'),
      );
    });

    it('should throw BadRequestError if artistName is already taken (P2002 artist_name)', async () => {
      const err = new Prisma.PrismaClientKnownRequestError(
        'Unique constraint',
        {
          code: 'P2002',
          clientVersion: '5.0.0',
          meta: { target: ['artist_name'] },
        },
      );
      vi.mocked(prisma.artistProfile.create).mockRejectedValueOnce(err);

      await expect(
        artistService.createProfile('user_1', { artistName: 'Naezy' }),
      ).rejects.toThrow(new BadRequestError('Artist name is already taken'));
    });

    it('should throw generic BadRequestError on other P2002 or unexpected DB errors', async () => {
      const p2002Other = new Prisma.PrismaClientKnownRequestError(
        'Unique constraint',
        {
          code: 'P2002',
          clientVersion: '5.0.0',
          meta: { target: ['other_col'] },
        },
      );
      vi.mocked(prisma.artistProfile.create).mockRejectedValueOnce(p2002Other);

      await expect(
        artistService.createProfile('user_1', { artistName: 'Naezy' }),
      ).rejects.toThrow(new BadRequestError('A unique constraint failed'));

      vi.mocked(prisma.artistProfile.create).mockRejectedValueOnce(
        new Error('Connection lost'),
      );

      await expect(
        artistService.createProfile('user_1', { artistName: 'Naezy' }),
      ).rejects.toThrow(
        new BadRequestError('Could not create artist profile at this time'),
      );
    });
  });

  describe('getProfileByName', () => {
    it('should throw NotFoundError if artist does not exist', async () => {
      vi.mocked(cacheRedis.get).mockResolvedValueOnce(null);
      vi.mocked(prisma.artistProfile.findUnique).mockResolvedValueOnce(null);

      await expect(
        artistService.getProfileByName('missing_artist'),
      ).rejects.toThrow(NotFoundError);
    });

    it('should retrieve profile from cache if present', async () => {
      const cachedProfile = {
        id: 'artist_1',
        artistName: 'Naezy',
        tracks: [],
        user: { isBlocked: false },
      };
      vi.mocked(cacheRedis.get).mockResolvedValueOnce(
        JSON.stringify(cachedProfile),
      );

      const result = await artistService.getProfileByName('Naezy');

      expect(result.id).toBe('artist_1');
      expect(prisma.artistProfile.findUnique).not.toHaveBeenCalled();
    });

    it('should throw NotFoundError if artist user is blocked or missing', async () => {
      vi.mocked(cacheRedis.get).mockResolvedValueOnce(null);
      vi.mocked(prisma.artistProfile.findUnique).mockResolvedValueOnce({
        id: 'artist_1',
        artistName: 'BlockedArtist',
        user: { isBlocked: true },
        tracks: [],
      } as any);

      await expect(
        artistService.getProfileByName('BlockedArtist'),
      ).rejects.toThrow(NotFoundError);
    });

    it('should fall back to DB on cache read error and ignore cache write error', async () => {
      const dbProfile = {
        id: 'artist_1',
        artistName: 'Naezy',
        user: { isBlocked: false },
        tracks: [{ id: 't1', title: 'Track 1' }],
      } as any;
      vi.mocked(cacheRedis.get).mockRejectedValueOnce(
        new Error('Redis read err'),
      );
      vi.mocked(prisma.artistProfile.findUnique).mockResolvedValueOnce(
        dbProfile,
      );
      vi.mocked(cacheRedis.set).mockRejectedValueOnce(
        new Error('Redis write err'),
      );

      const result = await artistService.getProfileByName('Naezy');

      expect(result.id).toBe('artist_1');
      expect(result.tracks).toEqual([
        {
          id: 't1',
          title: 'Track 1',
          artistName: 'Naezy',
          albumTitle: null,
          coverArtUrl: null,
          isLiked: false,
        },
      ]);
      expect(prisma.trackLike.findMany).not.toHaveBeenCalled();
    });

    it('should populate isLiked for authenticated user and cache DB result', async () => {
      const dbProfile = {
        id: 'artist_1',
        artistName: 'Naezy',
        user: { isBlocked: false },
        tracks: [
          {
            id: 't1',
            title: 'Track 1',
            album: {
              title: 'Maghreb',
              coverArtUrl: 'https://example.com/maghreb.jpg',
              status: 'PUBLISHED',
              deletedAt: null,
            },
          },
          {
            id: 't2',
            title: 'Track 2',
            album: {
              title: 'Hidden Draft',
              coverArtUrl: 'https://example.com/draft.jpg',
              status: 'DRAFT',
              deletedAt: null,
            },
          },
        ],
      } as any;
      vi.mocked(cacheRedis.get).mockResolvedValueOnce(null);
      vi.mocked(prisma.artistProfile.findUnique).mockResolvedValueOnce(
        dbProfile,
      );
      vi.mocked(prisma.trackLike.findMany).mockResolvedValueOnce([
        { trackId: 't2' },
      ] as any);

      const result = await artistService.getProfileByName('Naezy', 'user_1');

      const expectedCached = {
        ...dbProfile,
        tracks: [
          {
            id: 't1',
            title: 'Track 1',
            artistName: 'Naezy',
            albumTitle: 'Maghreb',
            coverArtUrl: 'https://example.com/maghreb.jpg',
          },
          {
            id: 't2',
            title: 'Track 2',
            artistName: 'Naezy',
            albumTitle: null,
            coverArtUrl: null,
          },
        ],
      };

      expect(cacheRedis.set).toHaveBeenCalledWith(
        'artist:profile:v2:Naezy',
        JSON.stringify(expectedCached),
        'EX',
        86400,
      );
      expect(prisma.trackLike.findMany).toHaveBeenCalledWith({
        where: { userId: 'user_1', trackId: { in: ['t1', 't2'] } },
        select: { trackId: true },
      });
      expect(result.tracks).toEqual([
        {
          id: 't1',
          title: 'Track 1',
          artistName: 'Naezy',
          albumTitle: 'Maghreb',
          coverArtUrl: 'https://example.com/maghreb.jpg',
          isLiked: false,
        },
        {
          id: 't2',
          title: 'Track 2',
          artistName: 'Naezy',
          albumTitle: null,
          coverArtUrl: null,
          isLiked: true,
        },
      ]);
    });

    it('should bypass cache read and write when CACHE_ENABLED is false', async () => {
      env.CACHE_ENABLED = false;
      const dbProfile = {
        id: 'artist_1',
        artistName: 'Naezy',
        user: { isBlocked: false },
        tracks: [{ id: 't1', title: 'Track 1' }],
      } as any;
      vi.mocked(prisma.artistProfile.findUnique).mockResolvedValueOnce(
        dbProfile,
      );

      const result = await artistService.getProfileByName('Naezy');

      expect(cacheRedis.get).not.toHaveBeenCalled();
      expect(cacheRedis.set).not.toHaveBeenCalled();
      expect(prisma.artistProfile.findUnique).toHaveBeenCalledTimes(1);
      expect(result.id).toBe('artist_1');
    });
  });

  describe('getProfileById', () => {
    it('should throw ForbiddenError if requester lacks FGA permissions', async () => {
      vi.mocked(fgaClient.check).mockResolvedValue({ allowed: false } as any);

      await expect(
        artistService.getProfileById('artist_1', 'user_1'),
      ).rejects.toThrow(ForbiddenError);
    });

    it('should return profile on success', async () => {
      const mockProfile = { id: 'artist_1', artistName: 'Naezy' } as any;
      vi.mocked(fgaClient.check).mockResolvedValueOnce({
        allowed: true,
      } as any); // manager check
      vi.mocked(prisma.artistProfile.findUnique).mockResolvedValueOnce(
        mockProfile,
      );

      const result = await artistService.getProfileById('artist_1', 'user_1');

      expect(result).toEqual(mockProfile);
    });

    it('should allow access when requester is a moderator even if not a manager', async () => {
      const mockProfile = { id: 'artist_1', artistName: 'Naezy' } as any;
      vi.mocked(fgaClient.check)
        .mockResolvedValueOnce({ allowed: false } as any)
        .mockResolvedValueOnce({ allowed: true } as any);
      vi.mocked(prisma.artistProfile.findUnique).mockResolvedValueOnce(
        mockProfile,
      );

      const result = await artistService.getProfileById('artist_1', 'mod_1');
      expect(result).toEqual(mockProfile);
    });

    it('should throw NotFoundError if profile does not exist', async () => {
      vi.mocked(fgaClient.check).mockResolvedValueOnce({
        allowed: true,
      } as any);
      vi.mocked(prisma.artistProfile.findUnique).mockResolvedValueOnce(null);

      await expect(
        artistService.getProfileById('missing_id', 'user_1'),
      ).rejects.toThrow(NotFoundError);
    });
  });

  describe('appointManager', () => {
    it('should throw ForbiddenError if requester is not the artist owner', async () => {
      vi.mocked(fgaClient.check).mockResolvedValueOnce({
        allowed: false,
      } as any);

      await expect(
        artistService.appointManager('user_other', 'artist_1', 'm@example.com'),
      ).rejects.toThrow(ForbiddenError);
    });

    it('should throw NotFoundError if target user email does not exist', async () => {
      const mockProfile = { id: 'artist_1', userId: 'user_owner' } as any;

      vi.mocked(fgaClient.check).mockResolvedValueOnce({
        allowed: true,
      } as any);
      vi.mocked(prisma.artistProfile.findUnique).mockResolvedValueOnce(
        mockProfile,
      );
      vi.mocked(prisma.user.findUnique).mockResolvedValueOnce(null);

      await expect(
        artistService.appointManager(
          'user_owner',
          'artist_1',
          'missing@test.com',
        ),
      ).rejects.toThrow(NotFoundError);
    });

    it('should throw PaymentRequiredError if tier limits are exceeded', async () => {
      const mockProfile = { id: 'artist_1', userId: 'user_owner' } as any;
      const mockTargetUser = {
        id: 'user_manager',
        email: 'm@example.com',
        isBlocked: false,
      } as any;

      vi.mocked(fgaClient.check).mockResolvedValueOnce({
        allowed: true,
      } as any);
      vi.mocked(prisma.artistProfile.findUnique).mockResolvedValueOnce(
        mockProfile,
      );
      vi.mocked(prisma.user.findUnique).mockResolvedValueOnce(mockTargetUser);
      vi.mocked(prisma.artistManager.findUnique).mockResolvedValueOnce(null);
      vi.mocked(prisma.subscription.findMany).mockResolvedValueOnce([]);
      vi.mocked(getUserTier).mockReturnValue(UserTier.FREE);
      vi.mocked(prisma.artistManager.count).mockResolvedValueOnce(1); // FREE manager limit is 1

      await expect(
        artistService.appointManager('user_owner', 'artist_1', 'm@example.com'),
      ).rejects.toThrow(PaymentRequiredError);
    });

    it('should throw NotFoundError if artist profile does not exist', async () => {
      vi.mocked(fgaClient.check).mockResolvedValueOnce({
        allowed: true,
      } as any);
      vi.mocked(prisma.artistProfile.findUnique).mockResolvedValueOnce(null);

      await expect(
        artistService.appointManager('user_owner', 'missing', 'm@example.com'),
      ).rejects.toThrow(NotFoundError);
    });

    it('should throw BadRequestError if target user is blocked or soft-deleted', async () => {
      const mockProfile = { id: 'artist_1', userId: 'user_owner' } as any;
      vi.mocked(fgaClient.check).mockResolvedValueOnce({
        allowed: true,
      } as any);
      vi.mocked(prisma.artistProfile.findUnique).mockResolvedValueOnce(
        mockProfile,
      );
      vi.mocked(prisma.user.findUnique).mockResolvedValueOnce({
        id: 'user_blocked',
        email: 'b@example.com',
        isBlocked: true,
        deletedAt: null,
      } as any);

      await expect(
        artistService.appointManager('user_owner', 'artist_1', 'b@example.com'),
      ).rejects.toThrow(
        new BadRequestError('Cannot appoint a deactivated user as a manager.'),
      );

      vi.mocked(fgaClient.check).mockResolvedValueOnce({
        allowed: true,
      } as any);
      vi.mocked(prisma.artistProfile.findUnique).mockResolvedValueOnce(
        mockProfile,
      );
      vi.mocked(prisma.user.findUnique).mockResolvedValueOnce({
        id: 'user_deleted',
        email: 'd@example.com',
        isBlocked: false,
        deletedAt: new Date(),
      } as any);

      await expect(
        artistService.appointManager('user_owner', 'artist_1', 'd@example.com'),
      ).rejects.toThrow(
        new BadRequestError('Cannot appoint a deactivated user as a manager.'),
      );
    });

    it('should throw BadRequestError if target user is the profile owner', async () => {
      const mockProfile = { id: 'artist_1', userId: 'user_owner' } as any;
      vi.mocked(fgaClient.check).mockResolvedValueOnce({
        allowed: true,
      } as any);
      vi.mocked(prisma.artistProfile.findUnique).mockResolvedValueOnce(
        mockProfile,
      );
      vi.mocked(prisma.user.findUnique).mockResolvedValueOnce({
        id: 'user_owner',
        email: 'owner@example.com',
        isBlocked: false,
        deletedAt: null,
      } as any);

      await expect(
        artistService.appointManager(
          'user_owner',
          'artist_1',
          'owner@example.com',
        ),
      ).rejects.toThrow(
        new BadRequestError(
          'The owner of the artist profile cannot be appointed as a manager.',
        ),
      );
    });

    it('should throw BadRequestError if target user is already a manager', async () => {
      const mockProfile = { id: 'artist_1', userId: 'user_owner' } as any;
      vi.mocked(fgaClient.check).mockResolvedValueOnce({
        allowed: true,
      } as any);
      vi.mocked(prisma.artistProfile.findUnique).mockResolvedValueOnce(
        mockProfile,
      );
      vi.mocked(prisma.user.findUnique).mockResolvedValueOnce({
        id: 'user_manager',
        email: 'm@example.com',
        isBlocked: false,
        deletedAt: null,
      } as any);
      vi.mocked(prisma.artistManager.findUnique).mockResolvedValueOnce({
        artistId: 'artist_1',
        userId: 'user_manager',
      } as any);

      await expect(
        artistService.appointManager('user_owner', 'artist_1', 'm@example.com'),
      ).rejects.toThrow(
        new BadRequestError(
          'This user is already a manager of the artist profile.',
        ),
      );
    });

    it('should appoint manager, write outbox task, and queue job on success (even if queue fails)', async () => {
      const mockProfile = { id: 'artist_1', userId: 'user_owner' } as any;
      const mockTargetUser = {
        id: 'user_manager',
        email: 'm@example.com',
        isBlocked: false,
        deletedAt: null,
      } as any;

      vi.mocked(fgaClient.check).mockResolvedValueOnce({
        allowed: true,
      } as any);
      vi.mocked(prisma.artistProfile.findUnique).mockResolvedValueOnce(
        mockProfile,
      );
      vi.mocked(prisma.user.findUnique).mockResolvedValueOnce(mockTargetUser);
      vi.mocked(prisma.artistManager.findUnique).mockResolvedValueOnce(null);
      vi.mocked(prisma.subscription.findMany).mockResolvedValueOnce([]);
      vi.mocked(getUserTier).mockReturnValue(UserTier.PRO);
      vi.mocked(prisma.artistManager.count).mockResolvedValueOnce(0);
      vi.mocked(prisma.artistManager.create).mockResolvedValueOnce({} as any);
      vi.mocked(prisma.outbox.create).mockResolvedValueOnce({
        id: 'outbox_mgr_1',
      } as any);

      await artistService.appointManager(
        'user_owner',
        'artist_1',
        'm@example.com',
      );

      expect(prisma.artistManager.create).toHaveBeenCalledWith({
        data: { artistId: 'artist_1', userId: 'user_manager' },
      });
      expect(prisma.outbox.create).toHaveBeenCalledWith({
        data: {
          type: 'APPOINT_ARTIST_MANAGER',
          payload: { artistId: 'artist_1', userId: 'user_manager' },
          status: 'PENDING',
        },
      });
      expect(addArtistJob).toHaveBeenCalledWith('process-outbox', {
        outboxId: 'outbox_mgr_1',
      });

      // Also verify queue failure does not reject
      vi.mocked(fgaClient.check).mockResolvedValueOnce({
        allowed: true,
      } as any);
      vi.mocked(prisma.artistProfile.findUnique).mockResolvedValueOnce(
        mockProfile,
      );
      vi.mocked(prisma.user.findUnique).mockResolvedValueOnce(mockTargetUser);
      vi.mocked(prisma.artistManager.findUnique).mockResolvedValueOnce(null);
      vi.mocked(prisma.subscription.findMany).mockResolvedValueOnce([]);
      vi.mocked(getUserTier).mockReturnValue(UserTier.PRO);
      vi.mocked(prisma.artistManager.count).mockResolvedValueOnce(0);
      vi.mocked(prisma.artistManager.create).mockResolvedValueOnce({} as any);
      vi.mocked(prisma.outbox.create).mockResolvedValueOnce({
        id: 'outbox_mgr_2',
      } as any);
      vi.mocked(addArtistJob).mockRejectedValueOnce(new Error('Queue down'));

      await expect(
        artistService.appointManager('user_owner', 'artist_1', 'm@example.com'),
      ).resolves.toBeUndefined();
    });
  });

  describe('updateProfile', () => {
    it('should throw ForbiddenError if requester lacks edit access', async () => {
      vi.mocked(fgaClient.check).mockResolvedValueOnce({
        allowed: false,
      } as any);

      await expect(
        artistService.updateProfile('user_other', 'artist_1', {
          bio: 'updated',
        }),
      ).rejects.toThrow(ForbiddenError);
    });

    it('should throw NotFoundError if artist profile does not exist', async () => {
      vi.mocked(fgaClient.check).mockResolvedValueOnce({
        allowed: true,
      } as any);
      const p2025Error = new Prisma.PrismaClientKnownRequestError(
        'Record not found',
        {
          code: 'P2025',
          clientVersion: '5.0.0',
        },
      );
      vi.mocked(prisma.artistProfile.update).mockRejectedValueOnce(p2025Error);

      await expect(
        artistService.updateProfile('user_owner', 'artist_1', {
          bio: 'updated',
        }),
      ).rejects.toThrow(NotFoundError);
    });

    it('should update profile and evict cache successfully', async () => {
      const mockProfile = {
        id: 'artist_1',
        artistName: 'Naezy',
        bio: 'rapper',
      } as any;
      vi.mocked(fgaClient.check).mockResolvedValueOnce({
        allowed: true,
      } as any);
      vi.mocked(prisma.artistProfile.update).mockResolvedValueOnce({
        ...mockProfile,
        bio: 'updated bio',
      });

      const result = await artistService.updateProfile(
        'user_owner',
        'artist_1',
        {
          bio: 'updated bio',
        },
      );

      expect(prisma.artistProfile.update).toHaveBeenCalledWith({
        where: { id: 'artist_1' },
        data: { bio: 'updated bio' },
      });
      expect(cacheRedis.del).toHaveBeenCalledWith('artist:profile:v2:Naezy');
      expect(result.bio).toBe('updated bio');
    });

    it('should ignore cache eviction failure and still return updated profile', async () => {
      const mockProfile = {
        id: 'artist_1',
        artistName: 'Naezy',
        bio: 'updated bio',
      } as any;
      vi.mocked(fgaClient.check).mockResolvedValueOnce({
        allowed: true,
      } as any);
      vi.mocked(prisma.artistProfile.update).mockResolvedValueOnce(mockProfile);
      vi.mocked(cacheRedis.del).mockRejectedValueOnce(new Error('Redis error'));

      const result = await artistService.updateProfile(
        'user_owner',
        'artist_1',
        { bio: 'updated bio' },
      );

      expect(result).toEqual(mockProfile);
    });

    it('should still evict cache on updateProfile when CACHE_ENABLED is false', async () => {
      env.CACHE_ENABLED = false;
      const mockProfile = {
        id: 'artist_1',
        artistName: 'Naezy',
        bio: 'updated bio',
      } as any;
      vi.mocked(fgaClient.check).mockResolvedValueOnce({
        allowed: true,
      } as any);
      vi.mocked(prisma.artistProfile.update).mockResolvedValueOnce(mockProfile);

      await artistService.updateProfile('user_owner', 'artist_1', {
        bio: 'updated bio',
      });

      expect(cacheRedis.del).toHaveBeenCalledWith('artist:profile:v2:Naezy');
    });

    it('should throw BadRequestError on duplicate artistName (P2002)', async () => {
      vi.mocked(fgaClient.check).mockResolvedValueOnce({
        allowed: true,
      } as any);
      const p2002Error = new Prisma.PrismaClientKnownRequestError(
        'Unique constraint',
        {
          code: 'P2002',
          clientVersion: '5.0.0',
          meta: { target: ['artist_name'] },
        },
      );
      vi.mocked(prisma.artistProfile.update).mockRejectedValueOnce(p2002Error);

      await expect(
        artistService.updateProfile('user_owner', 'artist_1', {
          artistName: 'TakenName',
        }),
      ).rejects.toThrow(new BadRequestError('Artist name is already taken'));
    });
  });

  describe('following operations', () => {
    it('should follow an artist if not already following', async () => {
      vi.mocked(prisma.artistProfile.findUnique).mockResolvedValueOnce({
        id: 'artist_1',
      } as any);
      vi.mocked(prisma.artistFollower.upsert).mockResolvedValueOnce({} as any);

      await artistService.followArtist('user_1', 'artist_1');

      expect(prisma.artistFollower.upsert).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            userId_artistId: { userId: 'user_1', artistId: 'artist_1' },
          },
          create: { userId: 'user_1', artistId: 'artist_1' },
        }),
      );
    });

    it('should unfollow an artist', async () => {
      vi.mocked(prisma.artistProfile.findUnique).mockResolvedValueOnce({
        id: 'artist_1',
      } as any);
      vi.mocked(prisma.artistFollower.delete).mockResolvedValueOnce({} as any);

      await artistService.unfollowArtist('user_1', 'artist_1');

      expect(prisma.artistFollower.delete).toHaveBeenCalledWith({
        where: {
          userId_artistId: { userId: 'user_1', artistId: 'artist_1' },
        },
      });
    });

    it('should check if user is following an artist', async () => {
      vi.mocked(prisma.artistProfile.findUnique).mockResolvedValueOnce({
        id: 'artist_1',
      } as any);
      vi.mocked(prisma.artistFollower.findUnique).mockResolvedValueOnce(
        {} as any,
      );

      const isFollowing = await artistService.checkFollowingStatus(
        'user_1',
        'artist_1',
      );

      expect(isFollowing).toBe(true);
    });

    it('should return false when user is not following the artist', async () => {
      vi.mocked(prisma.artistProfile.findUnique).mockResolvedValueOnce({
        id: 'artist_1',
      } as any);
      vi.mocked(prisma.artistFollower.findUnique).mockResolvedValueOnce(null);

      const isFollowing = await artistService.checkFollowingStatus(
        'user_1',
        'artist_1',
      );

      expect(isFollowing).toBe(false);
    });

    it('should throw NotFoundError on follow/unfollow/checkFollowingStatus when artist does not exist', async () => {
      vi.mocked(prisma.artistProfile.findUnique).mockResolvedValue(null);

      await expect(
        artistService.followArtist('user_1', 'missing'),
      ).rejects.toThrow(NotFoundError);
      await expect(
        artistService.unfollowArtist('user_1', 'missing'),
      ).rejects.toThrow(NotFoundError);
      await expect(
        artistService.checkFollowingStatus('user_1', 'missing'),
      ).rejects.toThrow(NotFoundError);
    });

    it('should be idempotent on unfollowArtist when P2025 is thrown', async () => {
      vi.mocked(prisma.artistProfile.findUnique).mockResolvedValueOnce({
        id: 'artist_1',
      } as any);
      const p2025 = new Prisma.PrismaClientKnownRequestError(
        'Record not found',
        { code: 'P2025', clientVersion: '5.0.0' },
      );
      vi.mocked(prisma.artistFollower.delete).mockRejectedValueOnce(p2025);

      await expect(
        artistService.unfollowArtist('user_1', 'artist_1'),
      ).resolves.toBeUndefined();
    });

    it('should throw BadRequestError on unexpected DB error during follow or unfollow', async () => {
      vi.mocked(prisma.artistProfile.findUnique).mockResolvedValue({
        id: 'artist_1',
      } as any);
      vi.mocked(prisma.artistFollower.upsert).mockRejectedValueOnce(
        new Error('DB error'),
      );
      vi.mocked(prisma.artistFollower.delete).mockRejectedValueOnce(
        new Error('DB error'),
      );

      await expect(
        artistService.followArtist('user_1', 'artist_1'),
      ).rejects.toThrow(BadRequestError);
      await expect(
        artistService.unfollowArtist('user_1', 'artist_1'),
      ).rejects.toThrow(BadRequestError);
    });
  });

  describe('getArtistFollowers', () => {
    it('should throw NotFoundError if artist does not exist', async () => {
      vi.mocked(prisma.artistProfile.findUnique).mockResolvedValueOnce(null);

      await expect(
        artistService.getArtistFollowers('missing', 10),
      ).rejects.toThrow(NotFoundError);
    });

    it('should retrieve list of followers with pagination and cursor', async () => {
      const now = new Date();
      const mockFollowers = [
        {
          createdAt: now,
          user: { id: 'user_2', displayName: 'Follower A' },
        },
        {
          createdAt: now,
          user: { id: 'user_3', displayName: 'Follower B' },
        },
      ];
      vi.mocked(prisma.artistProfile.findUnique).mockResolvedValueOnce({
        id: 'artist_1',
      } as any);
      vi.mocked(prisma.artistFollower.findMany).mockResolvedValueOnce(
        mockFollowers as any,
      );

      const result = await artistService.getArtistFollowers(
        'artist_1',
        1,
        'user_1',
      );

      expect(prisma.artistFollower.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          take: 2,
          skip: 1,
          cursor: {
            userId_artistId: { userId: 'user_1', artistId: 'artist_1' },
          },
        }),
      );
      expect(result).toEqual({
        followers: [
          { id: 'user_2', displayName: 'Follower A', followedAt: now },
        ],
        nextCursor: 'user_2',
        hasMore: true,
      });
    });

    it('should return empty list and hasMore=false when there are no followers', async () => {
      vi.mocked(prisma.artistProfile.findUnique).mockResolvedValueOnce({
        id: 'artist_1',
      } as any);
      vi.mocked(prisma.artistFollower.findMany).mockResolvedValueOnce([]);

      const result = await artistService.getArtistFollowers('artist_1', 20);

      expect(result).toEqual({
        followers: [],
        nextCursor: null,
        hasMore: false,
      });
    });
  });

  describe('revokeManager', () => {
    it('should throw ForbiddenError if requester is not the artist owner', async () => {
      vi.mocked(fgaClient.check).mockResolvedValueOnce({
        allowed: false,
      } as any);

      await expect(
        artistService.revokeManager('user_other', 'artist_1', 'user_manager'),
      ).rejects.toThrow(ForbiddenError);
    });

    it('should revoke manager, write outbox task, and queue outbox job', async () => {
      const mockProfile = { id: 'artist_1', userId: 'user_owner' } as any;
      vi.mocked(fgaClient.check).mockResolvedValueOnce({
        allowed: true,
      } as any);
      vi.mocked(prisma.artistProfile.findUnique).mockResolvedValueOnce(
        mockProfile,
      );
      vi.mocked(prisma.artistManager.findUnique).mockResolvedValueOnce({
        userId: 'user_manager',
      } as any);
      vi.mocked(prisma.artistManager.delete).mockResolvedValueOnce({} as any);
      vi.mocked(prisma.outbox.create).mockResolvedValueOnce({
        id: 'outbox_1',
      } as any);

      await artistService.revokeManager(
        'user_owner',
        'artist_1',
        'user_manager',
      );

      expect(prisma.artistManager.delete).toHaveBeenCalled();
      expect(prisma.outbox.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            type: 'REVOKE_ARTIST_MANAGER',
          }),
        }),
      );
      expect(addArtistJob).toHaveBeenCalledWith('process-outbox', {
        outboxId: 'outbox_1',
      });
    });

    it('should throw NotFoundError if artist profile or manager relationship does not exist', async () => {
      vi.mocked(fgaClient.check).mockResolvedValueOnce({
        allowed: true,
      } as any);
      vi.mocked(prisma.artistProfile.findUnique).mockResolvedValueOnce(null);

      await expect(
        artistService.revokeManager('user_owner', 'missing', 'user_manager'),
      ).rejects.toThrow(NotFoundError);

      vi.mocked(fgaClient.check).mockResolvedValueOnce({
        allowed: true,
      } as any);
      vi.mocked(prisma.artistProfile.findUnique).mockResolvedValueOnce({
        id: 'artist_1',
        userId: 'user_owner',
      } as any);
      vi.mocked(prisma.artistManager.findUnique).mockResolvedValueOnce(null);

      await expect(
        artistService.revokeManager('user_owner', 'artist_1', 'missing_mgr'),
      ).rejects.toThrow(NotFoundError);
    });

    it('should still succeed if queuing revoke outbox job fails', async () => {
      vi.mocked(fgaClient.check).mockResolvedValueOnce({
        allowed: true,
      } as any);
      vi.mocked(prisma.artistProfile.findUnique).mockResolvedValueOnce({
        id: 'artist_1',
        userId: 'user_owner',
      } as any);
      vi.mocked(prisma.artistManager.findUnique).mockResolvedValueOnce({
        userId: 'user_manager',
      } as any);
      vi.mocked(prisma.artistManager.delete).mockResolvedValueOnce({} as any);
      vi.mocked(prisma.outbox.create).mockResolvedValueOnce({
        id: 'outbox_1',
      } as any);
      vi.mocked(addArtistJob).mockRejectedValueOnce(new Error('Queue down'));

      await expect(
        artistService.revokeManager('user_owner', 'artist_1', 'user_manager'),
      ).resolves.toBeUndefined();
    });
  });

  describe('listManagers', () => {
    it('should throw ForbiddenError if requester is not authorized', async () => {
      vi.mocked(fgaClient.check).mockResolvedValueOnce({
        allowed: false,
      } as any);

      await expect(
        artistService.listManagers('user_other', 'artist_1'),
      ).rejects.toThrow(ForbiddenError);
    });

    it('should return mapped list of managers or empty array', async () => {
      vi.mocked(fgaClient.check).mockResolvedValueOnce({
        allowed: true,
      } as any);
      vi.mocked(prisma.artistManager.findMany).mockResolvedValueOnce([
        {
          userId: 'user_manager',
          user: {
            id: 'user_manager',
            email: 'm@example.com',
            displayName: 'Manager A',
          },
        },
      ] as any);

      const result = await artistService.listManagers('user_owner', 'artist_1');

      expect(result).toEqual([
        {
          id: 'user_manager',
          email: 'm@example.com',
          displayName: 'Manager A',
        },
      ]);

      vi.mocked(fgaClient.check).mockResolvedValueOnce({
        allowed: true,
      } as any);
      vi.mocked(prisma.artistManager.findMany).mockResolvedValueOnce([]);

      const emptyResult = await artistService.listManagers(
        'user_owner',
        'artist_1',
      );
      expect(emptyResult).toEqual([]);
    });
  });
});
