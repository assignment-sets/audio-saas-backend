import { describe, it, expect, vi, beforeEach } from 'vitest';
import request from 'supertest';
import app from '../../app';
import * as artistService from './artist.service';

vi.mock('./artist.service', () => ({
  createProfile: vi.fn(),
  getProfileByName: vi.fn(),
  getProfileById: vi.fn(),
  updateProfile: vi.fn(),
  followArtist: vi.fn(),
  unfollowArtist: vi.fn(),
  checkFollowingStatus: vi.fn(),
  getArtistFollowers: vi.fn(),
  appointManager: vi.fn(),
  revokeManager: vi.fn(),
  listManagers: vi.fn(),
}));

describe('ArtistController Integration Tests', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe('GET /api/v1/artist/:artistName', () => {
    it('should retrieve artist details by artistName', async () => {
      const mockResult = {
        id: 'artist_1',
        artistName: 'naezy',
        bio: 'rapper',
        verified: false,
      };
      vi.mocked(artistService.getProfileByName).mockResolvedValueOnce(
        mockResult as any,
      );

      const response = await request(app).get('/api/v1/artist/naezy');

      expect(response.status).toBe(200);
      expect(response.body).toEqual(mockResult);
      expect(artistService.getProfileByName).toHaveBeenCalledWith(
        'naezy',
        'test-user-id',
      );
    });

    it('should pass undefined userId for unauthenticated guest requests', async () => {
      const mockResult = { id: 'artist_1', artistName: 'naezy' };
      vi.mocked(artistService.getProfileByName).mockResolvedValueOnce(
        mockResult as any,
      );

      const response = await request(app)
        .get('/api/v1/artist/naezy')
        .set('x-test-unauthenticated', 'true');

      expect(response.status).toBe(200);
      expect(artistService.getProfileByName).toHaveBeenCalledWith(
        'naezy',
        undefined,
      );
    });
  });

  describe('GET /api/v1/artist/id/:id', () => {
    it('should return 401 when unauthenticated', async () => {
      const uuid = '123e4567-e89b-12d3-a456-426614174000';
      const response = await request(app)
        .get(`/api/v1/artist/id/${uuid}`)
        .set('x-test-unauthenticated', 'true');

      expect(response.status).toBe(401);
    });

    it('should fail validation (400) if ID is not a valid UUID', async () => {
      const response = await request(app).get('/api/v1/artist/id/not-a-uuid');
      expect(response.status).toBe(400);
    });

    it('should retrieve artist profile by ID (200)', async () => {
      const uuid = '123e4567-e89b-12d3-a456-426614174000';
      const mockResult = { id: uuid, artistName: 'naezy' };
      vi.mocked(artistService.getProfileById).mockResolvedValueOnce(
        mockResult as any,
      );

      const response = await request(app).get(`/api/v1/artist/id/${uuid}`);

      expect(response.status).toBe(200);
      expect(response.body).toEqual(mockResult);
      expect(artistService.getProfileById).toHaveBeenCalledWith(
        uuid,
        'test-user-id',
      );
    });
  });

  describe('GET /api/v1/artist/:id/followers', () => {
    it('should fail validation (400) for invalid UUID or out-of-range limit', async () => {
      const invalidIdRes = await request(app).get(
        '/api/v1/artist/not-a-uuid/followers',
      );
      expect(invalidIdRes.status).toBe(400);

      const uuid = '123e4567-e89b-12d3-a456-426614174000';
      const invalidLimitRes = await request(app).get(
        `/api/v1/artist/${uuid}/followers?limit=101`,
      );
      expect(invalidLimitRes.status).toBe(400);
    });

    it('should retrieve followers with default and custom pagination query params', async () => {
      const uuid = '123e4567-e89b-12d3-a456-426614174000';
      const mockResult = { followers: [], nextCursor: null, hasMore: false };
      vi.mocked(artistService.getArtistFollowers).mockResolvedValue(
        mockResult as any,
      );

      const defaultRes = await request(app).get(
        `/api/v1/artist/${uuid}/followers`,
      );
      expect(defaultRes.status).toBe(200);
      expect(defaultRes.body).toEqual(mockResult);
      expect(artistService.getArtistFollowers).toHaveBeenCalledWith(
        uuid,
        20,
        undefined,
      );

      const customRes = await request(app).get(
        `/api/v1/artist/${uuid}/followers?limit=5&cursor=user_1`,
      );
      expect(customRes.status).toBe(200);
      expect(artistService.getArtistFollowers).toHaveBeenCalledWith(
        uuid,
        5,
        'user_1',
      );
    });
  });

  describe('POST /api/v1/artist', () => {
    it('should fail validation (400) if artistName is too short', async () => {
      const response = await request(app)
        .post('/api/v1/artist')
        .send({ artistName: 'a', bio: 'too short name' });

      expect(response.status).toBe(400);
    });

    it('should successfully create current user artist profile (201)', async () => {
      const mockResult = {
        id: 'artist_1',
        userId: 'test-user-id',
        artistName: 'naezy',
        bio: 'rapper',
      };
      vi.mocked(artistService.createProfile).mockResolvedValueOnce(
        mockResult as any,
      );

      const response = await request(app)
        .post('/api/v1/artist')
        .send({ artistName: 'naezy', bio: 'rapper' });

      expect(response.status).toBe(201);
      expect(response.body).toEqual(mockResult);
      expect(artistService.createProfile).toHaveBeenCalledWith('test-user-id', {
        artistName: 'naezy',
        bio: 'rapper',
      });
    });
  });

  describe('PATCH /api/v1/artist/:id', () => {
    it('should fail validation (400) if ID is not a valid UUID', async () => {
      const response = await request(app)
        .patch('/api/v1/artist/not-a-uuid')
        .send({ bio: 'updated' });

      expect(response.status).toBe(400);
    });

    it('should update profile successfully (200)', async () => {
      const uuid = '123e4567-e89b-12d3-a456-426614174000';
      const mockResult = {
        id: uuid,
        artistName: 'naezy-new',
        bio: 'updated bio',
      };
      vi.mocked(artistService.updateProfile).mockResolvedValueOnce(
        mockResult as any,
      );

      const response = await request(app)
        .patch(`/api/v1/artist/${uuid}`)
        .send({ artistName: 'naezy-new', bio: 'updated bio' });

      expect(response.status).toBe(200);
      expect(response.body).toEqual(mockResult);
      expect(artistService.updateProfile).toHaveBeenCalledWith(
        'test-user-id',
        uuid,
        {
          artistName: 'naezy-new',
          bio: 'updated bio',
        },
      );
    });
  });

  describe('POST /api/v1/artist/:id/follow', () => {
    it('should follow an artist successfully (201)', async () => {
      const uuid = '123e4567-e89b-12d3-a456-426614174000';
      vi.mocked(artistService.followArtist).mockResolvedValueOnce();

      const response = await request(app).post(`/api/v1/artist/${uuid}/follow`);

      expect(response.status).toBe(201);
      expect(artistService.followArtist).toHaveBeenCalledWith(
        'test-user-id',
        uuid,
      );
    });
  });

  describe('DELETE /api/v1/artist/:id/follow', () => {
    it('should unfollow an artist successfully (204)', async () => {
      const uuid = '123e4567-e89b-12d3-a456-426614174000';
      vi.mocked(artistService.unfollowArtist).mockResolvedValueOnce();

      const response = await request(app).delete(
        `/api/v1/artist/${uuid}/follow`,
      );

      expect(response.status).toBe(204);
      expect(artistService.unfollowArtist).toHaveBeenCalledWith(
        'test-user-id',
        uuid,
      );
    });
  });

  describe('GET /api/v1/artist/:id/following', () => {
    it('should fail validation (400) if ID is not a valid UUID', async () => {
      const response = await request(app).get(
        '/api/v1/artist/not-a-uuid/following',
      );
      expect(response.status).toBe(400);
    });

    it('should return following status (200)', async () => {
      const uuid = '123e4567-e89b-12d3-a456-426614174000';
      vi.mocked(artistService.checkFollowingStatus).mockResolvedValueOnce(true);

      const response = await request(app).get(
        `/api/v1/artist/${uuid}/following`,
      );

      expect(response.status).toBe(200);
      expect(response.body).toEqual({ isFollowing: true });
      expect(artistService.checkFollowingStatus).toHaveBeenCalledWith(
        'test-user-id',
        uuid,
      );
    });
  });

  describe('POST /api/v1/artist/:id/managers', () => {
    it('should fail validation (400) for invalid email or invalid UUID', async () => {
      const uuid = '123e4567-e89b-12d3-a456-426614174000';
      const invalidEmailRes = await request(app)
        .post(`/api/v1/artist/${uuid}/managers`)
        .send({ email: 'not-an-email' });
      expect(invalidEmailRes.status).toBe(400);

      const invalidIdRes = await request(app)
        .post('/api/v1/artist/bad-id/managers')
        .send({ email: 'm@example.com' });
      expect(invalidIdRes.status).toBe(400);
    });

    it('should appoint a manager successfully (201)', async () => {
      const uuid = '123e4567-e89b-12d3-a456-426614174000';
      vi.mocked(artistService.appointManager).mockResolvedValueOnce();

      const response = await request(app)
        .post(`/api/v1/artist/${uuid}/managers`)
        .send({ email: 'm@example.com' });

      expect(response.status).toBe(201);
      expect(response.body).toEqual({
        message: 'Manager appointed successfully.',
      });
      expect(artistService.appointManager).toHaveBeenCalledWith(
        'test-user-id',
        uuid,
        'm@example.com',
      );
    });
  });

  describe('DELETE /api/v1/artist/:id/managers/:managerId', () => {
    it('should fail validation (400) if artist ID is not a valid UUID', async () => {
      const response = await request(app).delete(
        '/api/v1/artist/not-a-uuid/managers/mgr_1',
      );
      expect(response.status).toBe(400);
    });

    it('should revoke a manager successfully (204)', async () => {
      const uuid = '123e4567-e89b-12d3-a456-426614174000';
      vi.mocked(artistService.revokeManager).mockResolvedValueOnce();

      const response = await request(app).delete(
        `/api/v1/artist/${uuid}/managers/mgr_1`,
      );

      expect(response.status).toBe(204);
      expect(artistService.revokeManager).toHaveBeenCalledWith(
        'test-user-id',
        uuid,
        'mgr_1',
      );
    });
  });

  describe('GET /api/v1/artist/:id/managers', () => {
    it('should fail validation (400) if artist ID is not a valid UUID', async () => {
      const response = await request(app).get(
        '/api/v1/artist/not-a-uuid/managers',
      );
      expect(response.status).toBe(400);
    });

    it('should list managers successfully (200)', async () => {
      const uuid = '123e4567-e89b-12d3-a456-426614174000';
      const mockManagers = [
        { id: 'mgr_1', email: 'm@example.com', displayName: 'Manager A' },
      ];
      vi.mocked(artistService.listManagers).mockResolvedValueOnce(mockManagers);

      const response = await request(app).get(
        `/api/v1/artist/${uuid}/managers`,
      );

      expect(response.status).toBe(200);
      expect(response.body).toEqual(mockManagers);
      expect(artistService.listManagers).toHaveBeenCalledWith(
        'test-user-id',
        uuid,
      );
    });
  });
});
