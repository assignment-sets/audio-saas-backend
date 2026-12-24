import { describe, it, expect, vi, beforeEach } from 'vitest';
import crypto from 'crypto';
import * as userService from './user.service';
import { UserTier } from './user.service';
import { prisma } from '../../lib/prisma';
import { management } from '../../lib/auth0.client';
import { runUserCleanup } from '../../queues/workers/user.worker';
import {
  NotFoundError,
  ForbiddenError,
  InternalServerError,
  BadRequestError,
  PaymentRequiredError,
} from '../../lib/errors';
import { env } from '../../config/env_setup/env';

vi.mock('../../queues/workers/user.worker', () => ({
  runUserCleanup: vi.fn(),
}));

describe('UserService Unit Tests', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe('getUserTier', () => {
    it('should return FREE when subscriptions list is empty', () => {
      expect(userService.getUserTier([])).toBe(UserTier.FREE);
    });

    it('should return FREE if status is not active or trialing', () => {
      const expiredSub = {
        id: 'sub_1',
        status: 'incomplete',
        currentPeriodEnd: new Date(Date.now() + 100000).toISOString(),
        stripePriceId: 'price_pro',
      } as any;
      expect(userService.getUserTier([expiredSub])).toBe(UserTier.FREE);
    });

    it('should return FREE if currentPeriodEnd has already elapsed', () => {
      const expiredSub = {
        id: 'sub_1',
        status: 'active',
        currentPeriodEnd: new Date(Date.now() - 1000).toISOString(),
        stripePriceId: 'price_pro',
      } as any;
      expect(userService.getUserTier([expiredSub])).toBe(UserTier.FREE);
    });

    it('should return PRO tier when subscription price id matches PRO price id', () => {
      const activeProSub = {
        id: 'sub_1',
        status: 'active',
        currentPeriodEnd: new Date(Date.now() + 86400000).toISOString(),
        stripePriceId: 'price_pro',
      } as any;
      expect(userService.getUserTier([activeProSub])).toBe(UserTier.PRO);
    });

    it('should return LITE tier when subscription price id matches LITE price id', () => {
      const activeLiteSub = {
        id: 'sub_1',
        status: 'active',
        currentPeriodEnd: new Date(Date.now() + 86400000).toISOString(),
        stripePriceId: 'price_lite',
      } as any;
      expect(userService.getUserTier([activeLiteSub])).toBe(UserTier.LITE);
    });

    it('should recognize trialing subscriptions as active', () => {
      const trialingProSub = {
        id: 'sub_1',
        status: 'trialing',
        currentPeriodEnd: new Date(Date.now() + 86400000).toISOString(),
        stripePriceId: 'price_pro',
      } as any;
      expect(userService.getUserTier([trialingProSub])).toBe(UserTier.PRO);
    });

    it('should return FREE when active subscription has an unrecognized price id', () => {
      const unknownSub = {
        id: 'sub_1',
        status: 'active',
        currentPeriodEnd: new Date(Date.now() + 86400000).toISOString(),
        stripePriceId: 'price_unknown_or_metered',
      } as any;
      expect(userService.getUserTier([unknownSub])).toBe(UserTier.FREE);
    });

    it('should pick the active subscription when expired subscriptions precede it', () => {
      const expiredSub = {
        id: 'sub_old',
        status: 'canceled',
        currentPeriodEnd: new Date(Date.now() - 10000).toISOString(),
        stripePriceId: 'price_lite',
      } as any;
      const activeSub = {
        id: 'sub_new',
        status: 'active',
        currentPeriodEnd: new Date(Date.now() + 86400000).toISOString(),
        stripePriceId: 'price_pro',
      } as any;
      expect(userService.getUserTier([expiredSub, activeSub])).toBe(
        UserTier.PRO,
      );
    });
  });

  describe('syncUser', () => {
    it('should upsert user metadata successfully', async () => {
      const mockUser = {
        id: 'auth0|123',
        email: 'test@example.com',
        displayName: 'Test User',
      } as any;
      vi.mocked(prisma.user.upsert).mockResolvedValueOnce(mockUser);

      const result = await userService.syncUser({
        id: 'auth0|123',
        email: 'test@example.com',
        displayName: 'Test User',
      });

      expect(prisma.user.upsert).toHaveBeenCalledWith({
        where: { id: 'auth0|123' },
        update: { email: 'test@example.com', displayName: 'Test User' },
        create: {
          id: 'auth0|123',
          email: 'test@example.com',
          displayName: 'Test User',
        },
      });
      expect(result).toEqual(mockUser);
    });

    it('should default displayName to "unknown" on create when displayName is omitted', async () => {
      const mockUser = {
        id: 'auth0|123',
        email: 'test@example.com',
        displayName: 'unknown',
      } as any;
      vi.mocked(prisma.user.upsert).mockResolvedValueOnce(mockUser);

      const result = await userService.syncUser({
        id: 'auth0|123',
        email: 'test@example.com',
      });

      expect(prisma.user.upsert).toHaveBeenCalledWith({
        where: { id: 'auth0|123' },
        update: { email: 'test@example.com', displayName: undefined },
        create: {
          id: 'auth0|123',
          email: 'test@example.com',
          displayName: 'unknown',
        },
      });
      expect(result).toEqual(mockUser);
    });

    it('should propagate database upsert errors', async () => {
      const dbError = new Error('Database connection failed');
      vi.mocked(prisma.user.upsert).mockRejectedValueOnce(dbError);

      await expect(
        userService.syncUser({
          id: 'auth0|123',
          email: 'test@example.com',
          displayName: 'Test User',
        }),
      ).rejects.toThrow('Database connection failed');
    });
  });

  describe('getUserById', () => {
    it('should retrieve active user by ID', async () => {
      const mockUser = {
        id: 'user_1',
        isBlocked: false,
        deletedAt: null,
      } as any;
      vi.mocked(prisma.user.findFirst).mockResolvedValueOnce(mockUser);

      const result = await userService.getUserById({ id: 'user_1' });

      expect(prisma.user.findFirst).toHaveBeenCalledWith({
        where: {
          id: 'user_1',
          isBlocked: false,
          deletedAt: null,
        },
      });
      expect(result).toEqual(mockUser);
    });

    it('should return null if user is blocked or soft-deleted', async () => {
      vi.mocked(prisma.user.findFirst).mockResolvedValueOnce(null);

      const result = await userService.getUserById({ id: 'blocked_user' });

      expect(result).toBeNull();
    });

    it('should propagate database errors from findFirst', async () => {
      const dbError = new Error('Prisma findFirst failed');
      vi.mocked(prisma.user.findFirst).mockRejectedValueOnce(dbError);

      await expect(userService.getUserById({ id: 'user_1' })).rejects.toThrow(
        'Prisma findFirst failed',
      );
    });
  });

  describe('updateUser', () => {
    it('should reject updates for social login accounts', async () => {
      await expect(
        userService.updateUser('google-oauth2|123', {
          displayName: 'New Name',
        }),
      ).rejects.toThrow(ForbiddenError);

      await expect(
        userService.updateUser('  facebook-oauth2|456  ', {
          displayName: 'New Name',
        }),
      ).rejects.toThrow(ForbiddenError);
    });

    it('should rethrow Prisma error if findFirst fails', async () => {
      const dbError = new Error('Prisma engine error');
      vi.mocked(prisma.user.findFirst).mockRejectedValueOnce(dbError);

      await expect(
        userService.updateUser('auth0|123', { displayName: 'New Name' }),
      ).rejects.toThrow('Prisma engine error');
    });

    it('should throw NotFoundError if user not found', async () => {
      vi.mocked(prisma.user.findFirst).mockResolvedValueOnce(null);

      await expect(
        userService.updateUser('auth0|123', { displayName: 'New Name' }),
      ).rejects.toThrow(NotFoundError);
    });

    it('should update Auth0 and Database successfully', async () => {
      const existingUser = {
        email: 'old@example.com',
        displayName: 'Old Name',
      } as any;
      const updatedUser = {
        id: 'auth0|123',
        email: 'new@example.com',
        displayName: 'New Name',
      } as any;

      vi.mocked(prisma.user.findFirst).mockResolvedValueOnce(existingUser);
      vi.mocked(management.users.update).mockResolvedValueOnce({} as any);
      vi.mocked(prisma.user.update).mockResolvedValueOnce(updatedUser);

      const result = await userService.updateUser('auth0|123', {
        displayName: 'New Name',
        email: 'new@example.com',
      });

      expect(management.users.update).toHaveBeenCalledWith('auth0|123', {
        name: 'New Name',
        email: 'new@example.com',
      });
      expect(prisma.user.update).toHaveBeenCalledWith({
        where: { id: 'auth0|123' },
        data: { displayName: 'New Name', email: 'new@example.com' },
      });
      expect(result).toEqual(updatedUser);
    });

    it('should roll back Auth0 update if database update fails', async () => {
      const existingUser = {
        email: 'old@example.com',
        displayName: 'Old Name',
      } as any;

      vi.mocked(prisma.user.findFirst).mockResolvedValueOnce(existingUser);
      vi.mocked(management.users.update).mockResolvedValueOnce({} as any);
      vi.mocked(prisma.user.update).mockRejectedValueOnce(
        new Error('DB Failed'),
      );

      await expect(
        userService.updateUser('auth0|123', {
          displayName: 'New Name',
          email: 'new@example.com',
        }),
      ).rejects.toThrow(InternalServerError);

      // Verify Auth0 rollback was triggered with original details
      expect(management.users.update).toHaveBeenLastCalledWith('auth0|123', {
        name: 'Old Name',
        email: 'old@example.com',
      });
    });

    it('should throw BadRequestError and skip DB update if Auth0 update fails', async () => {
      const existingUser = {
        email: 'old@example.com',
        displayName: 'Old Name',
      } as any;
      vi.mocked(prisma.user.findFirst).mockResolvedValueOnce(existingUser);
      vi.mocked(management.users.update).mockRejectedValueOnce(
        new Error('Rate limit exceeded'),
      );

      await expect(
        userService.updateUser('auth0|123', { displayName: 'New Name' }),
      ).rejects.toThrow(BadRequestError);

      expect(management.users.update).toHaveBeenCalledWith('auth0|123', {
        name: 'New Name',
      });
      expect(prisma.user.update).not.toHaveBeenCalled();
    });

    it('should skip Auth0 update and rollback when update payload is empty', async () => {
      const existingUser = {
        email: 'old@example.com',
        displayName: 'Old Name',
      } as any;
      vi.mocked(prisma.user.findFirst).mockResolvedValueOnce(existingUser);
      vi.mocked(prisma.user.update).mockRejectedValueOnce(
        new Error('DB Failed'),
      );

      await expect(userService.updateUser('auth0|123', {})).rejects.toThrow(
        InternalServerError,
      );

      expect(management.users.update).not.toHaveBeenCalled();
    });

    it('should still throw InternalServerError if Auth0 rollback fails', async () => {
      const existingUser = {
        email: 'old@example.com',
        displayName: 'Old Name',
      } as any;
      vi.mocked(prisma.user.findFirst).mockResolvedValueOnce(existingUser);
      vi.mocked(management.users.update)
        .mockResolvedValueOnce({} as any)
        .mockRejectedValueOnce(new Error('Rollback network error'));
      vi.mocked(prisma.user.update).mockRejectedValueOnce(
        new Error('DB Failed'),
      );

      await expect(
        userService.updateUser('auth0|123', { email: 'new@example.com' }),
      ).rejects.toThrow(InternalServerError);

      expect(management.users.update).toHaveBeenCalledTimes(2);
    });
  });

  describe('deleteUser', () => {
    it("should throw NotFoundError if user doesn't exist", async () => {
      vi.mocked(prisma.user.findUnique).mockResolvedValueOnce(null);

      await expect(userService.deleteUser('missing_id')).rejects.toThrow(
        NotFoundError,
      );
      expect(runUserCleanup).not.toHaveBeenCalled();
    });

    it('should exit early if user is already soft-deleted', async () => {
      const softDeletedUser = { id: 'user_1', deletedAt: new Date() } as any;
      vi.mocked(prisma.user.findUnique).mockResolvedValueOnce(softDeletedUser);

      await userService.deleteUser('user_1');

      expect(management.users.update).not.toHaveBeenCalled();
      expect(prisma.user.update).not.toHaveBeenCalled();
      expect(runUserCleanup).not.toHaveBeenCalled();
    });

    it('should block user in Auth0, soft-delete in DB, and run hard cleanup inline', async () => {
      const activeUser = { id: 'auth0|123', deletedAt: null } as any;

      vi.mocked(prisma.user.findUnique).mockResolvedValueOnce(activeUser);
      vi.mocked(management.users.update).mockResolvedValueOnce({} as any);
      vi.mocked(prisma.user.update).mockResolvedValueOnce({} as any);
      vi.mocked(runUserCleanup).mockResolvedValueOnce(undefined);

      await userService.deleteUser('auth0|123');

      expect(management.users.update).toHaveBeenCalledWith('auth0|123', {
        blocked: true,
      });
      expect(prisma.user.update).toHaveBeenCalledWith({
        where: { id: 'auth0|123' },
        data: expect.objectContaining({
          isBlocked: true,
          deletedAt: expect.any(Date),
        }),
      });
      expect(runUserCleanup).toHaveBeenCalledWith('auth0|123');
    });

    it('should roll back Auth0 blocking if database soft-delete fails', async () => {
      const activeUser = { id: 'auth0|123', deletedAt: null } as any;

      vi.mocked(prisma.user.findUnique).mockResolvedValueOnce(activeUser);
      vi.mocked(management.users.update).mockResolvedValueOnce({} as any);
      vi.mocked(prisma.user.update).mockRejectedValueOnce(
        new Error('DB Delete failed'),
      );

      await expect(userService.deleteUser('auth0|123')).rejects.toThrow(
        InternalServerError,
      );

      // Verify Auth0 rollback to active state (blocked: false)
      expect(management.users.update).toHaveBeenLastCalledWith('auth0|123', {
        blocked: false,
      });
      expect(runUserCleanup).not.toHaveBeenCalled();
    });

    it('should throw InternalServerError if blocking in Auth0 fails', async () => {
      const activeUser = { id: 'auth0|123', deletedAt: null } as any;
      vi.mocked(prisma.user.findUnique).mockResolvedValueOnce(activeUser);
      vi.mocked(management.users.update).mockRejectedValueOnce(
        new Error('Auth0 unavailable'),
      );

      await expect(userService.deleteUser('auth0|123')).rejects.toThrow(
        InternalServerError,
      );

      expect(prisma.user.update).not.toHaveBeenCalled();
      expect(runUserCleanup).not.toHaveBeenCalled();
    });

    it('should still throw InternalServerError if Auth0 unblock rollback fails', async () => {
      const activeUser = { id: 'auth0|123', deletedAt: null } as any;
      vi.mocked(prisma.user.findUnique).mockResolvedValueOnce(activeUser);
      vi.mocked(management.users.update)
        .mockResolvedValueOnce({} as any)
        .mockRejectedValueOnce(new Error('Auth0 rollback failed'));
      vi.mocked(prisma.user.update).mockRejectedValueOnce(
        new Error('DB Delete failed'),
      );

      await expect(userService.deleteUser('auth0|123')).rejects.toThrow(
        InternalServerError,
      );

      expect(runUserCleanup).not.toHaveBeenCalled();
    });

    it('should resolve cleanly even if inline cleanup fails', async () => {
      const activeUser = { id: 'auth0|123', deletedAt: null } as any;
      vi.mocked(prisma.user.findUnique).mockResolvedValueOnce(activeUser);
      vi.mocked(management.users.update).mockResolvedValueOnce({} as any);
      vi.mocked(prisma.user.update).mockResolvedValueOnce({} as any);
      vi.mocked(runUserCleanup).mockRejectedValueOnce(
        new Error('Cleanup failed'),
      );

      await expect(
        userService.deleteUser('auth0|123'),
      ).resolves.toBeUndefined();
      expect(runUserCleanup).toHaveBeenCalledWith('auth0|123');
    });
  });

  describe('API Key Management', () => {
    describe('createApiKey', () => {
      it('should throw NotFoundError if user does not exist', async () => {
        vi.mocked(prisma.user.findUnique).mockResolvedValueOnce(null);

        await expect(
          userService.createApiKey('user_1', 'prod_key'),
        ).rejects.toThrow(NotFoundError);
      });

      it('should throw PaymentRequiredError if FREE tier user lacks metered subscription', async () => {
        const mockUser = {
          id: 'user_1',
          subscriptions: [],
        } as any;

        vi.mocked(prisma.user.findUnique).mockResolvedValueOnce(mockUser);

        await expect(
          userService.createApiKey('user_1', 'prod_key'),
        ).rejects.toThrow(PaymentRequiredError);
      });

      it('should generate, hash, and persist API key for FREE user with active metered sub', async () => {
        const originalPriceId = env.STRIPE_API_PRICE_ID;
        (env as any).STRIPE_API_PRICE_ID = 'price_api_123';

        const mockUser = {
          id: 'user_1',
          subscriptions: [
            {
              stripePriceId: 'price_api_123',
              status: 'active',
              currentPeriodEnd: new Date(Date.now() + 100000),
            },
          ],
        } as any;

        const mockApiKey = {
          id: 'key_1',
          userId: 'user_1',
          name: 'prod_key',
          keyHash: 'some_hash',
          createdAt: new Date(),
        } as any;

        vi.mocked(prisma.user.findUnique).mockResolvedValueOnce(mockUser);
        vi.mocked(prisma.apiKey.create).mockResolvedValueOnce(mockApiKey);

        try {
          const result = await userService.createApiKey('user_1', 'prod_key');

          expect(prisma.apiKey.create).toHaveBeenCalledWith({
            data: expect.objectContaining({
              userId: 'user_1',
              name: 'prod_key',
              keyHash: expect.any(String),
            }),
          });
          expect(result.rawKey).toMatch(/^ak_live_[0-9a-f]{48}$/);
          const expectedHash = crypto
            .createHash('sha256')
            .update(result.rawKey)
            .digest('hex');
          expect(prisma.apiKey.create).toHaveBeenCalledWith({
            data: {
              userId: 'user_1',
              name: 'prod_key',
              keyHash: expectedHash,
            },
          });
          expect(result.name).toBe('prod_key');
          expect(result.id).toBe('key_1');
        } finally {
          (env as any).STRIPE_API_PRICE_ID = originalPriceId;
        }
      });

      it('should allow PRO tier user to create API key without metered subscription', async () => {
        const mockUser = {
          id: 'user_pro',
          subscriptions: [
            {
              stripePriceId: 'price_pro',
              status: 'active',
              currentPeriodEnd: new Date(Date.now() + 100000),
            },
          ],
        } as any;
        const mockApiKey = {
          id: 'key_pro',
          userId: 'user_pro',
          name: 'pro_key',
          keyHash: 'some_hash',
          createdAt: new Date(),
        } as any;

        vi.mocked(prisma.user.findUnique).mockResolvedValueOnce(mockUser);
        vi.mocked(prisma.apiKey.create).mockResolvedValueOnce(mockApiKey);

        const result = await userService.createApiKey('user_pro', 'pro_key');

        expect(result.id).toBe('key_pro');
        expect(result.rawKey).toMatch(/^ak_live_[0-9a-f]{48}$/);
      });
    });

    describe('listApiKeys', () => {
      it('should retrieve keys ordered by createdAt desc', async () => {
        const mockKeys = [
          { id: 'key_1', name: 'prod', createdAt: new Date() },
        ] as any;
        vi.mocked(prisma.apiKey.findMany).mockResolvedValueOnce(mockKeys);

        const result = await userService.listApiKeys('user_1');

        expect(prisma.apiKey.findMany).toHaveBeenCalledWith({
          where: { userId: 'user_1' },
          select: { id: true, name: true, createdAt: true },
          orderBy: { createdAt: 'desc' },
        });
        expect(result).toEqual(mockKeys);
      });
    });

    describe('deleteApiKey', () => {
      it('should throw NotFoundError if key is missing', async () => {
        vi.mocked(prisma.apiKey.findUnique).mockResolvedValueOnce(null);

        await expect(
          userService.deleteApiKey('user_1', 'key_1'),
        ).rejects.toThrow(NotFoundError);
        expect(prisma.apiKey.delete).not.toHaveBeenCalled();
      });

      it('should throw ForbiddenError if request is from non-owner', async () => {
        const mockKey = { id: 'key_1', userId: 'user_other' } as any;
        vi.mocked(prisma.apiKey.findUnique).mockResolvedValueOnce(mockKey);

        await expect(
          userService.deleteApiKey('user_1', 'key_1'),
        ).rejects.toThrow(ForbiddenError);
        expect(prisma.apiKey.delete).not.toHaveBeenCalled();
      });

      it('should delete key if owner matches', async () => {
        const mockKey = { id: 'key_1', userId: 'user_1' } as any;
        vi.mocked(prisma.apiKey.findUnique).mockResolvedValueOnce(mockKey);
        vi.mocked(prisma.apiKey.delete).mockResolvedValueOnce({} as any);

        await userService.deleteApiKey('user_1', 'key_1');

        expect(prisma.apiKey.delete).toHaveBeenCalledWith({
          where: { id: 'key_1' },
        });
      });
    });
  });
});
