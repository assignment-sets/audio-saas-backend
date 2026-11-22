import { describe, it, expect, vi, beforeEach } from 'vitest';
import request from 'supertest';
import app from '../../app';
import * as playlistService from './playlist.service';
import {
  NotFoundError,
  ForbiddenError,
  PaymentRequiredError,
} from '../../lib/errors';

vi.mock('./playlist.service', () => ({
  createPlaylist: vi.fn(),
  getPlaylistById: vi.fn(),
  updatePlaylist: vi.fn(),
  deletePlaylist: vi.fn(),
  addTracksToPlaylist: vi.fn(),
  removeTrackFromPlaylist: vi.fn(),
  searchPlaylists: vi.fn(),
  getUserPlaylists: vi.fn(),
}));

describe('PlaylistController Integration Tests', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe('POST /api/v1/playlist', () => {
    it('should return 401 if unauthenticated', async () => {
      const response = await request(app)
        .post('/api/v1/playlist')
        .set('x-test-unauthenticated', 'true')
        .send({ name: 'Classical Hits', isPublic: true });

      expect(response.status).toBe(401);
      expect(playlistService.createPlaylist).not.toHaveBeenCalled();
    });

    it('should fail validation (400) if playlist name is empty', async () => {
      const response = await request(app)
        .post('/api/v1/playlist')
        .send({ name: '', isPublic: true });

      expect(response.status).toBe(400);
    });

    it('should fail validation (400) if thumbnailUrl is not a valid URL', async () => {
      const response = await request(app)
        .post('/api/v1/playlist')
        .send({ name: 'Valid Name', thumbnailUrl: 'not-a-url' });

      expect(response.status).toBe(400);
    });

    it('should default isPublic to false when omitted and create playlist (201)', async () => {
      const mockPlaylist = {
        id: 'playlist_1',
        userId: 'test-user-id',
        name: 'Default Private',
        isPublic: false,
      };
      vi.mocked(playlistService.createPlaylist).mockResolvedValueOnce(
        mockPlaylist as any,
      );

      const response = await request(app)
        .post('/api/v1/playlist')
        .send({ name: 'Default Private' });

      expect(response.status).toBe(201);
      expect(playlistService.createPlaylist).toHaveBeenCalledWith(
        'test-user-id',
        {
          name: 'Default Private',
          isPublic: false,
        },
      );
    });

    it('should propagate PaymentRequiredError as 402', async () => {
      vi.mocked(playlistService.createPlaylist).mockRejectedValueOnce(
        new PaymentRequiredError('Limit reached'),
      );

      const response = await request(app)
        .post('/api/v1/playlist')
        .send({ name: 'Over Limit', isPublic: true });

      expect(response.status).toBe(402);
    });

    it('should successfully create a new playlist (201)', async () => {
      const mockPlaylist = {
        id: 'playlist_1',
        userId: 'test-user-id',
        name: 'Classical Hits',
        isPublic: true,
      };
      vi.mocked(playlistService.createPlaylist).mockResolvedValueOnce(
        mockPlaylist as any,
      );

      const response = await request(app)
        .post('/api/v1/playlist')
        .send({ name: 'Classical Hits', isPublic: true });

      expect(response.status).toBe(201);
      expect(response.body).toEqual(mockPlaylist);
      expect(playlistService.createPlaylist).toHaveBeenCalledWith(
        'test-user-id',
        {
          name: 'Classical Hits',
          isPublic: true,
        },
      );
    });
  });

  describe('GET /api/v1/playlist/:id', () => {
    it('should fail validation (400) if ID is not a valid UUID', async () => {
      const response = await request(app).get('/api/v1/playlist/not-a-uuid');
      expect(response.status).toBe(400);
    });

    it('should successfully retrieve a playlist (200)', async () => {
      const uuid = '123e4567-e89b-12d3-a456-426614174000';
      const mockPlaylist = {
        id: uuid,
        name: 'Indie Gems',
        isPublic: true,
        tracks: [],
      };
      vi.mocked(playlistService.getPlaylistById).mockResolvedValueOnce(
        mockPlaylist as any,
      );

      const response = await request(app).get(`/api/v1/playlist/${uuid}`);

      expect(response.status).toBe(200);
      expect(response.body).toEqual(mockPlaylist);
      expect(playlistService.getPlaylistById).toHaveBeenCalledWith(
        'test-user-id',
        uuid,
      );
    });

    it('should successfully retrieve a playlist as guest (200)', async () => {
      const uuid = '123e4567-e89b-12d3-a456-426614174000';
      const mockPlaylist = {
        id: uuid,
        name: 'Indie Gems',
        isPublic: true,
        tracks: [],
      };
      vi.mocked(playlistService.getPlaylistById).mockResolvedValueOnce(
        mockPlaylist as any,
      );

      const response = await request(app)
        .get(`/api/v1/playlist/${uuid}`)
        .set('x-test-unauthenticated', 'true');

      expect(response.status).toBe(200);
      expect(response.body).toEqual(mockPlaylist);
      expect(playlistService.getPlaylistById).toHaveBeenCalledWith(null, uuid);
    });

    it('should propagate NotFoundError as 404', async () => {
      const uuid = '123e4567-e89b-12d3-a456-426614174000';
      vi.mocked(playlistService.getPlaylistById).mockRejectedValueOnce(
        new NotFoundError('Playlist not found'),
      );

      const response = await request(app).get(`/api/v1/playlist/${uuid}`);
      expect(response.status).toBe(404);
    });
  });

  describe('PATCH /api/v1/playlist/:id', () => {
    it('should return 401 if unauthenticated', async () => {
      const uuid = '123e4567-e89b-12d3-a456-426614174000';
      const response = await request(app)
        .patch(`/api/v1/playlist/${uuid}`)
        .set('x-test-unauthenticated', 'true')
        .send({ name: 'New Name' });

      expect(response.status).toBe(401);
    });

    it('should fail validation (400) if target ID is invalid', async () => {
      const response = await request(app)
        .patch('/api/v1/playlist/not-a-uuid')
        .send({ name: 'New Name' });

      expect(response.status).toBe(400);
    });

    it('should fail validation (400) if trackOrder contains non-UUID', async () => {
      const uuid = '123e4567-e89b-12d3-a456-426614174000';
      const response = await request(app)
        .patch(`/api/v1/playlist/${uuid}`)
        .send({ trackOrder: ['not-a-uuid'] });

      expect(response.status).toBe(400);
    });

    it('should propagate ForbiddenError as 403', async () => {
      const uuid = '123e4567-e89b-12d3-a456-426614174000';
      vi.mocked(playlistService.updatePlaylist).mockRejectedValueOnce(
        new ForbiddenError('Not authorized'),
      );

      const response = await request(app)
        .patch(`/api/v1/playlist/${uuid}`)
        .send({ name: 'Updated' });

      expect(response.status).toBe(403);
    });

    it('should update metadata successfully (200)', async () => {
      const uuid = '123e4567-e89b-12d3-a456-426614174000';
      const mockPlaylist = {
        id: uuid,
        name: 'Updated Name',
        isPublic: false,
      };
      vi.mocked(playlistService.updatePlaylist).mockResolvedValueOnce(
        mockPlaylist as any,
      );

      const response = await request(app)
        .patch(`/api/v1/playlist/${uuid}`)
        .send({ name: 'Updated Name', isPublic: false });

      expect(response.status).toBe(200);
      expect(response.body).toEqual(mockPlaylist);
      expect(playlistService.updatePlaylist).toHaveBeenCalledWith(
        'test-user-id',
        uuid,
        {
          name: 'Updated Name',
          isPublic: false,
        },
      );
    });
  });

  describe('DELETE /api/v1/playlist/:id', () => {
    it('should return 401 if unauthenticated', async () => {
      const uuid = '123e4567-e89b-12d3-a456-426614174000';
      const response = await request(app)
        .delete(`/api/v1/playlist/${uuid}`)
        .set('x-test-unauthenticated', 'true');

      expect(response.status).toBe(401);
    });

    it('should fail validation (400) if ID is not a valid UUID', async () => {
      const response = await request(app).delete('/api/v1/playlist/not-a-uuid');
      expect(response.status).toBe(400);
    });

    it('should delete the playlist successfully (204)', async () => {
      const uuid = '123e4567-e89b-12d3-a456-426614174000';
      vi.mocked(playlistService.deletePlaylist).mockResolvedValueOnce();

      const response = await request(app).delete(`/api/v1/playlist/${uuid}`);

      expect(response.status).toBe(204);
      expect(playlistService.deletePlaylist).toHaveBeenCalledWith(
        'test-user-id',
        uuid,
      );
    });
  });

  describe('POST /api/v1/playlist/:id/tracks', () => {
    it('should return 401 if unauthenticated', async () => {
      const uuid = '123e4567-e89b-12d3-a456-426614174000';
      const trackUuid = '987f6543-e21b-32d3-b456-123412341234';
      const response = await request(app)
        .post(`/api/v1/playlist/${uuid}/tracks`)
        .set('x-test-unauthenticated', 'true')
        .send({ trackIds: [trackUuid] });

      expect(response.status).toBe(401);
    });

    it('should fail validation (400) if trackIds is empty', async () => {
      const uuid = '123e4567-e89b-12d3-a456-426614174000';
      const response = await request(app)
        .post(`/api/v1/playlist/${uuid}/tracks`)
        .send({ trackIds: [] });

      expect(response.status).toBe(400);
    });

    it('should fail validation (400) if trackIds contains invalid UUID', async () => {
      const uuid = '123e4567-e89b-12d3-a456-426614174000';
      const response = await request(app)
        .post(`/api/v1/playlist/${uuid}/tracks`)
        .send({ trackIds: ['bad-uuid'] });

      expect(response.status).toBe(400);
    });

    it('should add tracks successfully (201)', async () => {
      const uuid = '123e4567-e89b-12d3-a456-426614174000';
      const trackUuid = '987f6543-e21b-32d3-b456-123412341234';
      vi.mocked(playlistService.addTracksToPlaylist).mockResolvedValueOnce();

      const response = await request(app)
        .post(`/api/v1/playlist/${uuid}/tracks`)
        .send({ trackIds: [trackUuid] });

      expect(response.status).toBe(201);
      expect(response.body).toEqual({ message: 'Tracks added successfully.' });
      expect(playlistService.addTracksToPlaylist).toHaveBeenCalledWith(
        'test-user-id',
        uuid,
        [trackUuid],
      );
    });
  });

  describe('DELETE /api/v1/playlist/:id/tracks/:trackId', () => {
    it('should return 401 if unauthenticated', async () => {
      const uuid = '123e4567-e89b-12d3-a456-426614174000';
      const trackUuid = '987f6543-e21b-32d3-b456-123412341234';
      const response = await request(app)
        .delete(`/api/v1/playlist/${uuid}/tracks/${trackUuid}`)
        .set('x-test-unauthenticated', 'true');

      expect(response.status).toBe(401);
    });

    it('should fail validation (400) if trackId is not a valid UUID', async () => {
      const uuid = '123e4567-e89b-12d3-a456-426614174000';
      const response = await request(app).delete(
        `/api/v1/playlist/${uuid}/tracks/not-a-uuid`,
      );

      expect(response.status).toBe(400);
    });

    it('should remove a track successfully (204)', async () => {
      const uuid = '123e4567-e89b-12d3-a456-426614174000';
      const trackUuid = '987f6543-e21b-32d3-b456-123412341234';
      vi.mocked(
        playlistService.removeTrackFromPlaylist,
      ).mockResolvedValueOnce();

      const response = await request(app).delete(
        `/api/v1/playlist/${uuid}/tracks/${trackUuid}`,
      );

      expect(response.status).toBe(204);
      expect(playlistService.removeTrackFromPlaylist).toHaveBeenCalledWith(
        'test-user-id',
        uuid,
        trackUuid,
      );
    });
  });

  describe('GET /api/v1/playlist', () => {
    it('should fail validation (400) if cursor is not a valid UUID', async () => {
      const response = await request(app)
        .get('/api/v1/playlist')
        .query({ cursor: 'not-a-uuid' });

      expect(response.status).toBe(400);
    });

    it('should fail validation (400) if limit is not numeric', async () => {
      const response = await request(app)
        .get('/api/v1/playlist')
        .query({ limit: 'abc' });

      expect(response.status).toBe(400);
    });

    it('should search playlists with default limit and cursor forwarding (200)', async () => {
      const cursor = '123e4567-e89b-12d3-a456-426614174000';
      const mockResult = { data: [], nextCursor: null, hasMore: false };
      vi.mocked(playlistService.searchPlaylists).mockResolvedValueOnce(
        mockResult,
      );

      const response = await request(app)
        .get('/api/v1/playlist')
        .query({ cursor });

      expect(response.status).toBe(200);
      expect(playlistService.searchPlaylists).toHaveBeenCalledWith(
        'test-user-id',
        undefined,
        cursor,
        10,
      );
    });

    it('should search playlists as authenticated user (200)', async () => {
      const mockResult = { data: [], nextCursor: null, hasMore: false };
      vi.mocked(playlistService.searchPlaylists).mockResolvedValueOnce(
        mockResult,
      );

      const response = await request(app)
        .get('/api/v1/playlist')
        .query({ search: 'Rap', limit: 10 });

      expect(response.status).toBe(200);
      expect(response.body).toEqual(mockResult);
      expect(playlistService.searchPlaylists).toHaveBeenCalledWith(
        'test-user-id',
        'Rap',
        undefined,
        10,
      );
    });

    it('should search playlists as guest user (200)', async () => {
      const mockResult = { data: [], nextCursor: null, hasMore: false };
      vi.mocked(playlistService.searchPlaylists).mockResolvedValueOnce(
        mockResult,
      );

      const response = await request(app)
        .get('/api/v1/playlist')
        .query({ search: 'Rap', limit: 10 })
        .set('x-test-unauthenticated', 'true');

      expect(response.status).toBe(200);
      expect(response.body).toEqual(mockResult);
      expect(playlistService.searchPlaylists).toHaveBeenCalledWith(
        null,
        'Rap',
        undefined,
        10,
      );
    });
  });

  describe('GET /api/v1/playlist/user/:userId', () => {
    it('should fail validation (400) if cursor is not a valid UUID', async () => {
      const response = await request(app)
        .get('/api/v1/playlist/user/user_1')
        .query({ cursor: 'invalid' });

      expect(response.status).toBe(400);
    });

    it('should retrieve user playlists with cursor forwarding and default limit (200)', async () => {
      const cursor = '123e4567-e89b-12d3-a456-426614174000';
      const mockResult = { data: [], nextCursor: null, hasMore: false };
      vi.mocked(playlistService.getUserPlaylists).mockResolvedValueOnce(
        mockResult,
      );

      const response = await request(app)
        .get('/api/v1/playlist/user/user_1')
        .query({ cursor });

      expect(response.status).toBe(200);
      expect(playlistService.getUserPlaylists).toHaveBeenCalledWith(
        'test-user-id',
        'user_1',
        cursor,
        10,
      );
    });

    it('should retrieve user playlists as authenticated user (200)', async () => {
      const mockResult = { data: [], nextCursor: null, hasMore: false };
      vi.mocked(playlistService.getUserPlaylists).mockResolvedValueOnce(
        mockResult,
      );

      const response = await request(app)
        .get('/api/v1/playlist/user/user_1')
        .query({ limit: 10 });

      expect(response.status).toBe(200);
      expect(response.body).toEqual(mockResult);
      expect(playlistService.getUserPlaylists).toHaveBeenCalledWith(
        'test-user-id',
        'user_1',
        undefined,
        10,
      );
    });

    it('should retrieve user playlists as guest user (200)', async () => {
      const mockResult = { data: [], nextCursor: null, hasMore: false };
      vi.mocked(playlistService.getUserPlaylists).mockResolvedValueOnce(
        mockResult,
      );

      const response = await request(app)
        .get('/api/v1/playlist/user/user_1')
        .query({ limit: 10 })
        .set('x-test-unauthenticated', 'true');

      expect(response.status).toBe(200);
      expect(response.body).toEqual(mockResult);
      expect(playlistService.getUserPlaylists).toHaveBeenCalledWith(
        null,
        'user_1',
        undefined,
        10,
      );
    });
  });
});
