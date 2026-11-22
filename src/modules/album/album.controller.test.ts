import { describe, it, expect, vi, beforeEach } from 'vitest';
import request from 'supertest';
import app from '../../app';
import * as albumService from './album.service';

vi.mock('./album.service', () => ({
  createAlbum: vi.fn(),
  updateAlbum: vi.fn(),
  publishAlbum: vi.fn(),
  deleteAlbum: vi.fn(),
  getAlbumById: vi.fn(),
  getAlbumsByArtist: vi.fn(),
}));

describe('AlbumController Integration Tests', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe('POST /api/v1/album', () => {
    it('should fail validation (400) if artistId is not a UUID', async () => {
      const response = await request(app)
        .post('/api/v1/album')
        .send({ artistId: 'not-a-uuid', title: 'Test Album' });

      expect(response.status).toBe(400);
    });

    it('should successfully create a new album (201)', async () => {
      const uuid = '123e4567-e89b-12d3-a456-426614174000';
      const mockAlbum = {
        id: 'album_1',
        artistId: uuid,
        title: 'Test Album',
        status: 'DRAFT',
      };
      vi.mocked(albumService.createAlbum).mockResolvedValueOnce(
        mockAlbum as any,
      );

      const response = await request(app)
        .post('/api/v1/album')
        .send({ artistId: uuid, title: 'Test Album' });

      expect(response.status).toBe(201);
      expect(response.body).toEqual(mockAlbum);
      expect(albumService.createAlbum).toHaveBeenCalledWith('test-user-id', {
        artistId: uuid,
        title: 'Test Album',
      });
    });

    it('should return 401 when unauthenticated', async () => {
      const uuid = '123e4567-e89b-12d3-a456-426614174000';
      const response = await request(app)
        .post('/api/v1/album')
        .set('x-test-unauthenticated', 'true')
        .send({ artistId: uuid, title: 'Test Album' });

      expect(response.status).toBe(401);
      expect(albumService.createAlbum).not.toHaveBeenCalled();
    });

    it('should fail validation (400) if title is empty or coverArtUrl is invalid', async () => {
      const uuid = '123e4567-e89b-12d3-a456-426614174000';
      const emptyTitleRes = await request(app)
        .post('/api/v1/album')
        .send({ artistId: uuid, title: '' });
      expect(emptyTitleRes.status).toBe(400);

      const badUrlRes = await request(app).post('/api/v1/album').send({
        artistId: uuid,
        title: 'Valid Title',
        coverArtUrl: 'not-a-url',
      });
      expect(badUrlRes.status).toBe(400);
    });
  });

  describe('PATCH /api/v1/album/:id', () => {
    it('should fail validation if ID is not a UUID', async () => {
      const response = await request(app)
        .patch('/api/v1/album/not-a-uuid')
        .send({ title: 'New Title' });

      expect(response.status).toBe(400);
    });

    it('should update album metadata successfully', async () => {
      const uuid = '123e4567-e89b-12d3-a456-426614174000';
      const mockAlbum = { id: uuid, title: 'New Title', status: 'DRAFT' };
      vi.mocked(albumService.updateAlbum).mockResolvedValueOnce(
        mockAlbum as any,
      );

      const response = await request(app)
        .patch(`/api/v1/album/${uuid}`)
        .send({ title: 'New Title' });

      expect(response.status).toBe(200);
      expect(response.body).toEqual(mockAlbum);
      expect(albumService.updateAlbum).toHaveBeenCalledWith(
        'test-user-id',
        uuid,
        {
          title: 'New Title',
        },
      );
    });

    it('should return 401 when unauthenticated', async () => {
      const uuid = '123e4567-e89b-12d3-a456-426614174000';
      const response = await request(app)
        .patch(`/api/v1/album/${uuid}`)
        .set('x-test-unauthenticated', 'true')
        .send({ title: 'New Title' });

      expect(response.status).toBe(401);
      expect(albumService.updateAlbum).not.toHaveBeenCalled();
    });

    it('should fail validation (400) if track IDs are not valid UUIDs', async () => {
      const uuid = '123e4567-e89b-12d3-a456-426614174000';
      const response = await request(app)
        .patch(`/api/v1/album/${uuid}`)
        .send({ addTrackIds: ['not-a-uuid'] });

      expect(response.status).toBe(400);
      expect(albumService.updateAlbum).not.toHaveBeenCalled();
    });
  });

  describe('POST /api/v1/album/:id/publish', () => {
    it('should publish album successfully', async () => {
      const uuid = '123e4567-e89b-12d3-a456-426614174000';
      const mockAlbum = { id: uuid, title: 'Test Album', status: 'PUBLISHED' };
      vi.mocked(albumService.publishAlbum).mockResolvedValueOnce(
        mockAlbum as any,
      );

      const response = await request(app).post(`/api/v1/album/${uuid}/publish`);

      expect(response.status).toBe(200);
      expect(response.body).toEqual(mockAlbum);
      expect(albumService.publishAlbum).toHaveBeenCalledWith(
        'test-user-id',
        uuid,
      );
    });

    it('should return 401 when unauthenticated and 400 if ID is not a UUID', async () => {
      const uuid = '123e4567-e89b-12d3-a456-426614174000';
      const unauthRes = await request(app)
        .post(`/api/v1/album/${uuid}/publish`)
        .set('x-test-unauthenticated', 'true');
      expect(unauthRes.status).toBe(401);

      const badIdRes = await request(app).post(
        '/api/v1/album/not-a-uuid/publish',
      );
      expect(badIdRes.status).toBe(400);
    });
  });

  describe('DELETE /api/v1/album/:id', () => {
    it('should delete album successfully (204)', async () => {
      const uuid = '123e4567-e89b-12d3-a456-426614174000';
      vi.mocked(albumService.deleteAlbum).mockResolvedValueOnce();

      const response = await request(app).delete(`/api/v1/album/${uuid}`);

      expect(response.status).toBe(204);
      expect(albumService.deleteAlbum).toHaveBeenCalledWith(
        'test-user-id',
        uuid,
      );
    });

    it('should return 401 when unauthenticated and 400 if ID is not a UUID', async () => {
      const uuid = '123e4567-e89b-12d3-a456-426614174000';
      const unauthRes = await request(app)
        .delete(`/api/v1/album/${uuid}`)
        .set('x-test-unauthenticated', 'true');
      expect(unauthRes.status).toBe(401);

      const badIdRes = await request(app).delete('/api/v1/album/not-a-uuid');
      expect(badIdRes.status).toBe(400);
    });
  });

  describe('GET /api/v1/album/:id', () => {
    it('should get album details successfully', async () => {
      const uuid = '123e4567-e89b-12d3-a456-426614174000';
      const mockAlbum = { id: uuid, title: 'Test Album', status: 'PUBLISHED' };
      vi.mocked(albumService.getAlbumById).mockResolvedValueOnce(
        mockAlbum as any,
      );

      const response = await request(app).get(`/api/v1/album/${uuid}`);

      expect(response.status).toBe(200);
      expect(response.body).toEqual(mockAlbum);
      expect(albumService.getAlbumById).toHaveBeenCalledWith(
        'test-user-id',
        uuid,
      );
    });

    it('should pass null userId when unauthenticated and fail 400 for invalid UUID', async () => {
      const uuid = '123e4567-e89b-12d3-a456-426614174000';
      const mockAlbum = {
        id: uuid,
        title: 'Public Album',
        status: 'PUBLISHED',
      };
      vi.mocked(albumService.getAlbumById).mockResolvedValueOnce(
        mockAlbum as any,
      );

      const response = await request(app)
        .get(`/api/v1/album/${uuid}`)
        .set('x-test-unauthenticated', 'true');

      expect(response.status).toBe(200);
      expect(albumService.getAlbumById).toHaveBeenCalledWith(null, uuid);

      const badIdRes = await request(app).get('/api/v1/album/not-a-uuid');
      expect(badIdRes.status).toBe(400);
    });
  });

  describe('GET /api/v1/album/artist/:artistId', () => {
    it('should return list of albums for an artist', async () => {
      const uuid = '123e4567-e89b-12d3-a456-426614174000';
      const mockResult = { albums: [], nextCursor: null, hasMore: false };
      vi.mocked(albumService.getAlbumsByArtist).mockResolvedValueOnce(
        mockResult,
      );

      const response = await request(app)
        .get(`/api/v1/album/artist/${uuid}`)
        .query({ limit: '10' });

      expect(response.status).toBe(200);
      expect(response.body).toEqual(mockResult);
      expect(albumService.getAlbumsByArtist).toHaveBeenCalledWith(
        'test-user-id',
        uuid,
        10,
        undefined,
      );
    });

    it('should support default limit, cursor, and unauthenticated requests', async () => {
      const artistId = '123e4567-e89b-12d3-a456-426614174000';
      const cursor = '223e4567-e89b-12d3-a456-426614174000';
      const mockResult = { albums: [], nextCursor: null, hasMore: false };
      vi.mocked(albumService.getAlbumsByArtist).mockResolvedValueOnce(
        mockResult,
      );

      const response = await request(app)
        .get(`/api/v1/album/artist/${artistId}`)
        .set('x-test-unauthenticated', 'true')
        .query({ cursor });

      expect(response.status).toBe(200);
      expect(albumService.getAlbumsByArtist).toHaveBeenCalledWith(
        null,
        artistId,
        10,
        cursor,
      );
    });

    it('should fail validation (400) for invalid artistId, limit, or cursor', async () => {
      const artistId = '123e4567-e89b-12d3-a456-426614174000';

      const badArtistRes = await request(app).get(
        '/api/v1/album/artist/not-a-uuid',
      );
      expect(badArtistRes.status).toBe(400);

      const badLimitRes = await request(app)
        .get(`/api/v1/album/artist/${artistId}`)
        .query({ limit: 'abc' });
      expect(badLimitRes.status).toBe(400);

      const badCursorRes = await request(app)
        .get(`/api/v1/album/artist/${artistId}`)
        .query({ cursor: 'not-a-uuid' });
      expect(badCursorRes.status).toBe(400);
    });
  });
});
