import { describe, it, expect, vi, beforeEach } from 'vitest';
import request from 'supertest';
import app from '../../app';
import * as recommendService from './recommend.service';

vi.mock('./recommend.service', () => ({
  getRecommendations: vi.fn(),
}));

const emptyResponse = (seed = '2026-12-21') => ({
  seed,
  tracks: [],
  playlists: [],
  artists: [],
  pagination: {
    tracks: { offset: 0, limit: 10, hasMore: false, nextOffset: null },
    playlists: { offset: 0, limit: 5, hasMore: false, nextOffset: null },
    artists: { offset: 0, limit: 5, hasMore: false, nextOffset: null },
  },
});

describe('RecommendController Integration Tests', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe('GET /api/v1/recommend', () => {
    it('should return 200 with default pagination values for authenticated user', async () => {
      const mockResults = emptyResponse();
      vi.mocked(recommendService.getRecommendations).mockResolvedValueOnce(
        mockResults,
      );

      const response = await request(app).get('/api/v1/recommend');

      expect(response.status).toBe(200);
      expect(response.body).toEqual(mockResults);
      expect(recommendService.getRecommendations).toHaveBeenCalledWith(
        {
          tracksLimit: 10,
          playlistsLimit: 5,
          artistsLimit: 5,
          tracksOffset: 0,
          playlistsOffset: 0,
          artistsOffset: 0,
        },
        'test-user-id',
      );
    });

    it('should work for unauthenticated guest requests', async () => {
      const mockResults = emptyResponse('guest-seed');
      vi.mocked(recommendService.getRecommendations).mockResolvedValueOnce(
        mockResults,
      );

      const response = await request(app)
        .get('/api/v1/recommend')
        .set('x-test-unauthenticated', 'true')
        .query({ seed: 'guest-seed' });

      expect(response.status).toBe(200);
      expect(response.body).toEqual(mockResults);
      expect(recommendService.getRecommendations).toHaveBeenCalledWith(
        {
          tracksLimit: 10,
          playlistsLimit: 5,
          artistsLimit: 5,
          tracksOffset: 0,
          playlistsOffset: 0,
          artistsOffset: 0,
          seed: 'guest-seed',
        },
        null,
      );
    });

    it('should pass custom limits, offsets, and seed through', async () => {
      const mockResults = emptyResponse('scroll-1');
      vi.mocked(recommendService.getRecommendations).mockResolvedValueOnce(
        mockResults,
      );

      const response = await request(app).get('/api/v1/recommend').query({
        tracksLimit: '20',
        playlistsLimit: '0',
        artistsLimit: '0',
        tracksOffset: '10',
        playlistsOffset: '5',
        artistsOffset: '5',
        seed: 'scroll-1',
      });

      expect(response.status).toBe(200);
      expect(recommendService.getRecommendations).toHaveBeenCalledWith(
        {
          tracksLimit: 20,
          playlistsLimit: 0,
          artistsLimit: 0,
          tracksOffset: 10,
          playlistsOffset: 5,
          artistsOffset: 5,
          seed: 'scroll-1',
        },
        'test-user-id',
      );
    });

    it('should return 400 for negative offsets', async () => {
      const response = await request(app)
        .get('/api/v1/recommend')
        .query({ tracksOffset: '-1' });

      expect(response.status).toBe(400);
      expect(recommendService.getRecommendations).not.toHaveBeenCalled();
    });

    it('should return 400 when limit exceeds 50', async () => {
      const response = await request(app)
        .get('/api/v1/recommend')
        .query({ tracksLimit: '51' });

      expect(response.status).toBe(400);
      expect(recommendService.getRecommendations).not.toHaveBeenCalled();
    });

    it('should return 400 when seed exceeds 64 characters', async () => {
      const response = await request(app)
        .get('/api/v1/recommend')
        .query({ seed: 'a'.repeat(65) });

      expect(response.status).toBe(400);
      expect(recommendService.getRecommendations).not.toHaveBeenCalled();
    });

    it('should return 500 on unexpected service failure', async () => {
      vi.mocked(recommendService.getRecommendations).mockRejectedValueOnce(
        new Error('DB failure'),
      );

      const response = await request(app).get('/api/v1/recommend');

      expect(response.status).toBe(500);
      expect(response.body).toMatchObject({
        success: false,
        error: 'Internal Server Error',
      });
    });
  });
});
