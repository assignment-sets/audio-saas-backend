import { describe, it, expect, vi, beforeEach } from 'vitest';
import request from 'supertest';
import app from '../../app';
import * as trackService from './track.service';
import { ForbiddenError, NotFoundError } from '../../lib/errors';

vi.mock('./track.service', () => ({
  getTracksByArtist: vi.fn(),
  getTrackById: vi.fn(),
  createTrack: vi.fn(),
  processTranscodeWebhook: vi.fn(),
  updateTrack: vi.fn(),
  deleteTrack: vi.fn(),
  recordPlay: vi.fn(),
  likeTrack: vi.fn(),
  unlikeTrack: vi.fn(),
  generateAudioUploadUrl: vi.fn(),
  processBatchPlays: vi.fn(),
  getTracksByArtistDashboard: vi.fn(),
}));

describe('TrackController Integration Tests', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe('GET /api/v1/track/artist/:artistId', () => {
    it('should fail validation (400) if artistId is not a UUID', async () => {
      const response = await request(app).get(
        '/api/v1/track/artist/not-a-uuid',
      );
      expect(response.status).toBe(400);
    });

    it('should successfully get artist tracks (200)', async () => {
      const uuid = '123e4567-e89b-12d3-a456-426614174000';
      const mockResult = { tracks: [], nextCursor: null, hasMore: false };
      vi.mocked(trackService.getTracksByArtist).mockResolvedValueOnce(
        mockResult,
      );

      const response = await request(app).get(`/api/v1/track/artist/${uuid}`);

      expect(response.status).toBe(200);
      expect(response.body).toEqual(mockResult);
      expect(trackService.getTracksByArtist).toHaveBeenCalledWith(
        uuid,
        'test-user-id',
        10,
        undefined,
      );
    });

    it('should pass null userId for unauthenticated guests and forward cursor/limit query params', async () => {
      const uuid = '123e4567-e89b-12d3-a456-426614174000';
      const cursorUuid = '223e4567-e89b-12d3-a456-426614174000';
      const mockResult = { tracks: [], nextCursor: null, hasMore: false };
      vi.mocked(trackService.getTracksByArtist).mockResolvedValueOnce(
        mockResult,
      );

      const response = await request(app)
        .get(`/api/v1/track/artist/${uuid}?limit=25&cursor=${cursorUuid}`)
        .set('x-test-unauthenticated', 'true');

      expect(response.status).toBe(200);
      expect(trackService.getTracksByArtist).toHaveBeenCalledWith(
        uuid,
        null,
        25,
        cursorUuid,
      );
    });

    it('should fail validation (400) if cursor or limit query param is invalid', async () => {
      const uuid = '123e4567-e89b-12d3-a456-426614174000';
      const response = await request(app).get(
        `/api/v1/track/artist/${uuid}?limit=abc&cursor=not-a-uuid`,
      );

      expect(response.status).toBe(400);
      expect(trackService.getTracksByArtist).not.toHaveBeenCalled();
    });
  });

  describe('POST /api/v1/track/webhook/transcode', () => {
    it('should return 401 if x-webhook-secret is missing or invalid', async () => {
      const uuid = '123e4567-e89b-12d3-a456-426614174000';
      const outboxUuid = '789e4567-e89b-12d3-a456-426614174000';
      const payload = {
        trackId: uuid,
        outboxId: outboxUuid,
        status: 'success',
        audioUrl: 'https://cdn.audiosass.com/hls/123/master.m3u8',
      };

      const missingRes = await request(app)
        .post('/api/v1/track/webhook/transcode')
        .send(payload);
      expect(missingRes.status).toBe(401);

      const wrongRes = await request(app)
        .post('/api/v1/track/webhook/transcode')
        .set('x-webhook-secret', 'wrong-secret')
        .send(payload);
      expect(wrongRes.status).toBe(401);
      expect(trackService.processTranscodeWebhook).not.toHaveBeenCalled();
    });

    it('should fail validation (400) if payload is invalid', async () => {
      const response = await request(app)
        .post('/api/v1/track/webhook/transcode')
        .set('x-webhook-secret', 'test-webhook-secret')
        .send({ trackId: 'not-a-uuid' });

      expect(response.status).toBe(400);
    });

    it('should process webhook successfully (200)', async () => {
      const uuid = '123e4567-e89b-12d3-a456-426614174000';
      const outboxUuid = '789e4567-e89b-12d3-a456-426614174000';
      vi.mocked(trackService.processTranscodeWebhook).mockResolvedValueOnce();

      const response = await request(app)
        .post('/api/v1/track/webhook/transcode')
        .set('x-webhook-secret', 'test-webhook-secret')
        .send({
          trackId: uuid,
          outboxId: outboxUuid,
          status: 'success',
          audioUrl: 'https://cdn.audiosass.com/hls/123/master.m3u8',
        });

      expect(response.status).toBe(200);
      expect(response.text).toBe('OK');
      expect(trackService.processTranscodeWebhook).toHaveBeenCalledWith(
        uuid,
        outboxUuid,
        'success',
        'https://cdn.audiosass.com/hls/123/master.m3u8',
        undefined,
      );
    });

    it('should pass error payload on failed transcode webhook (200)', async () => {
      const uuid = '123e4567-e89b-12d3-a456-426614174000';
      const outboxUuid = '789e4567-e89b-12d3-a456-426614174000';
      vi.mocked(trackService.processTranscodeWebhook).mockResolvedValueOnce();

      const response = await request(app)
        .post('/api/v1/track/webhook/transcode')
        .set('x-webhook-secret', 'test-webhook-secret')
        .send({
          trackId: uuid,
          outboxId: outboxUuid,
          status: 'failed',
          error: 'Codec unsupported',
        });

      expect(response.status).toBe(200);
      expect(trackService.processTranscodeWebhook).toHaveBeenCalledWith(
        uuid,
        outboxUuid,
        'failed',
        undefined,
        'Codec unsupported',
      );
    });
  });

  describe('POST /api/v1/track/:id/play', () => {
    it('should record a play event successfully (202)', async () => {
      const uuid = '123e4567-e89b-12d3-a456-426614174000';
      vi.mocked(trackService.recordPlay).mockResolvedValueOnce();

      const response = await request(app)
        .post(`/api/v1/track/${uuid}/play`)
        .send({ durationPlayedSeconds: 45 });

      expect(response.status).toBe(202);
      expect(trackService.recordPlay).toHaveBeenCalledWith(
        'test-user-id',
        uuid,
        45,
      );
    });

    it('should record a guest play with userId null (202)', async () => {
      const uuid = '123e4567-e89b-12d3-a456-426614174000';
      vi.mocked(trackService.recordPlay).mockResolvedValueOnce();

      const response = await request(app)
        .post(`/api/v1/track/${uuid}/play`)
        .set('x-test-unauthenticated', 'true')
        .send({ durationPlayedSeconds: 0 });

      expect(response.status).toBe(202);
      expect(trackService.recordPlay).toHaveBeenCalledWith(null, uuid, 0);
    });

    it('should fail validation (400) for negative durationPlayedSeconds', async () => {
      const uuid = '123e4567-e89b-12d3-a456-426614174000';
      const response = await request(app)
        .post(`/api/v1/track/${uuid}/play`)
        .send({ durationPlayedSeconds: -5 });

      expect(response.status).toBe(400);
      expect(trackService.recordPlay).not.toHaveBeenCalled();
    });
  });

  describe('POST /api/v1/track/:id/like', () => {
    it('should like a track successfully (201)', async () => {
      const uuid = '123e4567-e89b-12d3-a456-426614174000';
      vi.mocked(trackService.likeTrack).mockResolvedValueOnce();

      const response = await request(app).post(`/api/v1/track/${uuid}/like`);

      expect(response.status).toBe(201);
      expect(trackService.likeTrack).toHaveBeenCalledWith('test-user-id', uuid);
    });
  });

  describe('DELETE /api/v1/track/:id/like', () => {
    it('should unlike a track successfully (204)', async () => {
      const uuid = '123e4567-e89b-12d3-a456-426614174000';
      vi.mocked(trackService.unlikeTrack).mockResolvedValueOnce();

      const response = await request(app).delete(`/api/v1/track/${uuid}/like`);

      expect(response.status).toBe(204);
      expect(trackService.unlikeTrack).toHaveBeenCalledWith(
        'test-user-id',
        uuid,
      );
    });
  });

  describe('POST /api/v1/track/upload-url', () => {
    it('should generate an audio upload URL successfully (200)', async () => {
      const artistUuid = '123e4567-e89b-12d3-a456-426614174000';
      const mockResult = {
        url: 'https://s3.signed-url',
        key: 'raw-tracks/song.mp3',
      };
      vi.mocked(trackService.generateAudioUploadUrl).mockResolvedValueOnce(
        mockResult,
      );

      const response = await request(app)
        .post('/api/v1/track/upload-url')
        .send({
          artistId: artistUuid,
          fileName: 'song.mp3',
          contentType: 'audio/mpeg',
          fileSize: 4500000,
        });

      expect(response.status).toBe(200);
      expect(response.body).toEqual(mockResult);
      expect(trackService.generateAudioUploadUrl).toHaveBeenCalledWith(
        'test-user-id',
        artistUuid,
        'song.mp3',
        'audio/mpeg',
        4500000,
      );
    });

    it('should fail validation (400) for unsupported contentType or oversized fileSize', async () => {
      const artistUuid = '123e4567-e89b-12d3-a456-426614174000';

      const badType = await request(app).post('/api/v1/track/upload-url').send({
        artistId: artistUuid,
        fileName: 'song.txt',
        contentType: 'text/plain',
        fileSize: 1000,
      });
      expect(badType.status).toBe(400);

      const tooBig = await request(app).post('/api/v1/track/upload-url').send({
        artistId: artistUuid,
        fileName: 'song.mp3',
        contentType: 'audio/mpeg',
        fileSize: 104857601,
      });
      expect(tooBig.status).toBe(400);
      expect(trackService.generateAudioUploadUrl).not.toHaveBeenCalled();
    });
  });

  describe('GET /api/v1/track/:id', () => {
    it('should fetch single track metadata successfully (200)', async () => {
      const uuid = '123e4567-e89b-12d3-a456-426614174000';
      const mockResult = { id: uuid, title: 'Song A' };
      vi.mocked(trackService.getTrackById).mockResolvedValueOnce(
        mockResult as any,
      );

      const response = await request(app).get(`/api/v1/track/${uuid}`);

      expect(response.status).toBe(200);
      expect(response.body).toEqual(mockResult);
      expect(trackService.getTrackById).toHaveBeenCalledWith(
        'test-user-id',
        uuid,
      );
    });

    it('should return 401 when unauthenticated and propagate 403/404 from service', async () => {
      const uuid = '123e4567-e89b-12d3-a456-426614174000';

      const unauthRes = await request(app)
        .get(`/api/v1/track/${uuid}`)
        .set('x-test-unauthenticated', 'true');
      expect(unauthRes.status).toBe(401);

      vi.mocked(trackService.getTrackById).mockRejectedValueOnce(
        new ForbiddenError('Forbidden'),
      );
      const forbiddenRes = await request(app).get(`/api/v1/track/${uuid}`);
      expect(forbiddenRes.status).toBe(403);

      vi.mocked(trackService.getTrackById).mockRejectedValueOnce(
        new NotFoundError('Not found'),
      );
      const notFoundRes = await request(app).get(`/api/v1/track/${uuid}`);
      expect(notFoundRes.status).toBe(404);
    });
  });

  describe('POST /api/v1/track', () => {
    it('should create new track record successfully (201)', async () => {
      const mockResult = { id: 'track_1', title: 'New Track' };
      vi.mocked(trackService.createTrack).mockResolvedValueOnce(
        mockResult as any,
      );

      const response = await request(app).post('/api/v1/track').send({
        artistId: '123e4567-e89b-12d3-a456-426614174000',
        title: 'New Track',
        durationSeconds: 240,
        audioUrl: 's3://some-path',
      });

      expect(response.status).toBe(201);
      expect(response.body).toEqual(mockResult);
    });
  });

  describe('PATCH /api/v1/track/:id', () => {
    it('should update track metadata successfully (200)', async () => {
      const uuid = '123e4567-e89b-12d3-a456-426614174000';
      const mockResult = { id: uuid, title: 'Updated Title' };
      vi.mocked(trackService.updateTrack).mockResolvedValueOnce(
        mockResult as any,
      );

      const response = await request(app)
        .patch(`/api/v1/track/${uuid}`)
        .send({ title: 'Updated Title' });

      expect(response.status).toBe(200);
      expect(response.body).toEqual(mockResult);
    });
  });

  describe('DELETE /api/v1/track/:id', () => {
    it('should delete a track successfully (204)', async () => {
      const uuid = '123e4567-e89b-12d3-a456-426614174000';
      vi.mocked(trackService.deleteTrack).mockResolvedValueOnce();

      const response = await request(app).delete(`/api/v1/track/${uuid}`);

      expect(response.status).toBe(204);
      expect(trackService.deleteTrack).toHaveBeenCalledWith(
        'test-user-id',
        uuid,
      );
    });
  });

  describe('POST /api/v1/track/webhook/batch-plays', () => {
    it('should return 401 if x-webhook-secret is missing or invalid', async () => {
      const res = await request(app)
        .post('/api/v1/track/webhook/batch-plays')
        .set('x-webhook-secret', 'invalid')
        .send({ plays: [] });

      expect(res.status).toBe(401);
      expect(trackService.processBatchPlays).not.toHaveBeenCalled();
    });

    it('should fail validation (400) if plays payload is invalid', async () => {
      const res = await request(app)
        .post('/api/v1/track/webhook/batch-plays')
        .set('x-webhook-secret', 'test-webhook-secret')
        .send({
          plays: [{ trackId: 'not-a-uuid', durationPlayedSeconds: -1 }],
        });

      expect(res.status).toBe(400);
      expect(trackService.processBatchPlays).not.toHaveBeenCalled();
    });

    it('should process batch plays webhook successfully (200)', async () => {
      vi.mocked(trackService.processBatchPlays).mockResolvedValueOnce();

      const response = await request(app)
        .post('/api/v1/track/webhook/batch-plays')
        .set('x-webhook-secret', 'test-webhook-secret')
        .send({
          plays: [
            {
              trackId: '123e4567-e89b-12d3-a456-426614174000',
              durationPlayedSeconds: 100,
            },
          ],
        });

      expect(response.status).toBe(200);
      expect(response.text).toBe('OK');
      expect(trackService.processBatchPlays).toHaveBeenCalled();
    });
  });

  describe('GET /api/v1/track/artist/:artistId/dashboard', () => {
    it('should return 401 when unauthenticated', async () => {
      const artistUuid = '123e4567-e89b-12d3-a456-426614174000';
      const response = await request(app)
        .get(`/api/v1/track/artist/${artistUuid}/dashboard`)
        .set('x-test-unauthenticated', 'true');

      expect(response.status).toBe(401);
    });

    it('should fetch artist dashboard tracks with query params (200)', async () => {
      const artistUuid = '123e4567-e89b-12d3-a456-426614174000';
      const cursorUuid = '223e4567-e89b-12d3-a456-426614174000';
      const mockResult = { tracks: [], nextCursor: null, hasMore: false };
      vi.mocked(trackService.getTracksByArtistDashboard).mockResolvedValueOnce(
        mockResult,
      );

      const response = await request(app).get(
        `/api/v1/track/artist/${artistUuid}/dashboard?limit=5&cursor=${cursorUuid}`,
      );

      expect(response.status).toBe(200);
      expect(response.body).toEqual(mockResult);
      expect(trackService.getTracksByArtistDashboard).toHaveBeenCalledWith(
        'test-user-id',
        artistUuid,
        5,
        cursorUuid,
      );
    });
  });
});
