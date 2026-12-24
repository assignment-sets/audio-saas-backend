import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import * as recommendService from './recommend.service';
import { prisma } from '../../lib/prisma';
import { cacheRedis } from '../../lib/cacheRedis.client';
import { env } from '../../config/env_setup/env';

const defaultQuery = {
  tracksLimit: 10,
  playlistsLimit: 5,
  artistsLimit: 5,
  tracksOffset: 0,
  playlistsOffset: 0,
  artistsOffset: 0,
};

describe('RecommendService Unit Tests', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    env.CACHE_ENABLED = true;
  });

  it('should return cached payload and hydrate isLiked without hitting $queryRaw', async () => {
    const cachedPayload = {
      seed: '2026-12-21',
      tracks: [
        { id: 't1', title: 'Song One' },
        { id: 't2', title: 'Song Two' },
      ],
      playlists: [{ id: 'p1', name: 'Chill Vibes' }],
      artists: [{ id: 'a1', artistName: 'Artist One' }],
      pagination: {
        tracks: { offset: 0, limit: 10, hasMore: false, nextOffset: null },
        playlists: { offset: 0, limit: 5, hasMore: false, nextOffset: null },
        artists: { offset: 0, limit: 5, hasMore: false, nextOffset: null },
      },
    };

    vi.mocked(cacheRedis.get).mockResolvedValueOnce(
      JSON.stringify(cachedPayload),
    );
    vi.mocked(prisma.trackLike.findMany).mockResolvedValueOnce([
      { trackId: 't2' } as any,
    ]);

    const result = await recommendService.getRecommendations(
      { ...defaultQuery, seed: '2026-12-21' },
      'user-1',
    );

    expect(cacheRedis.get).toHaveBeenCalledWith(
      'recommend:raw:v2:2026-12-21:0:10:0:5:0:5',
    );
    expect(prisma.$queryRaw).not.toHaveBeenCalled();
    expect(result.tracks).toEqual([
      { id: 't1', title: 'Song One', isLiked: false },
      { id: 't2', title: 'Song Two', isLiked: true },
    ]);
    expect(result.playlists).toEqual(cachedPayload.playlists);
    expect(result.artists).toEqual(cachedPayload.artists);
  });

  it('should query DB on cache miss, cache raw results for 300s, and set isLiked=false for guests', async () => {
    vi.mocked(cacheRedis.get).mockResolvedValueOnce(null);

    const mockTracks = [{ id: 't1', title: 'Only Track' }];
    const mockPlaylists = [{ id: 'p1', name: 'Only Playlist' }];
    const mockArtists = [{ id: 'a1', artistName: 'Only Artist' }];

    vi.mocked(prisma.$queryRaw)
      .mockResolvedValueOnce(mockTracks)
      .mockResolvedValueOnce(mockPlaylists)
      .mockResolvedValueOnce(mockArtists);

    const result = await recommendService.getRecommendations(
      { ...defaultQuery, seed: 'demo-seed' },
      null,
    );

    expect(prisma.$queryRaw).toHaveBeenCalledTimes(3);
    expect(prisma.trackLike.findMany).not.toHaveBeenCalled();
    expect(result).toEqual({
      seed: 'demo-seed',
      tracks: [{ id: 't1', title: 'Only Track', isLiked: false }],
      playlists: mockPlaylists,
      artists: mockArtists,
      pagination: {
        tracks: { offset: 0, limit: 10, hasMore: false, nextOffset: null },
        playlists: { offset: 0, limit: 5, hasMore: false, nextOffset: null },
        artists: { offset: 0, limit: 5, hasMore: false, nextOffset: null },
      },
    });
    expect(cacheRedis.set).toHaveBeenCalledWith(
      'recommend:raw:v2:demo-seed:0:10:0:5:0:5',
      expect.any(String),
      'EX',
      300,
    );
  });

  it('should compute hasMore and nextOffset when DB returns limit + 1 rows', async () => {
    vi.mocked(cacheRedis.get).mockResolvedValueOnce(null);

    const trackRows = [
      { id: 't1', title: 'Track 1' },
      { id: 't2', title: 'Track 2' },
      { id: 't3', title: 'Track 3' },
    ];
    const playlistRows = [{ id: 'p1', name: 'Playlist 1' }];
    const artistRows = [
      { id: 'a1', artistName: 'Artist 1' },
      { id: 'a2', artistName: 'Artist 2' },
    ];

    vi.mocked(prisma.$queryRaw)
      .mockResolvedValueOnce(trackRows)
      .mockResolvedValueOnce(playlistRows)
      .mockResolvedValueOnce(artistRows);

    const result = await recommendService.getRecommendations(
      {
        tracksLimit: 2,
        playlistsLimit: 2,
        artistsLimit: 1,
        tracksOffset: 4,
        playlistsOffset: 0,
        artistsOffset: 1,
        seed: 'page-seed',
      },
      null,
    );

    expect(result.tracks).toHaveLength(2);
    expect(result.pagination.tracks).toEqual({
      offset: 4,
      limit: 2,
      hasMore: true,
      nextOffset: 6,
    });
    expect(result.playlists).toHaveLength(1);
    expect(result.pagination.playlists).toEqual({
      offset: 0,
      limit: 2,
      hasMore: false,
      nextOffset: null,
    });
    expect(result.artists).toHaveLength(1);
    expect(result.pagination.artists).toEqual({
      offset: 1,
      limit: 1,
      hasMore: true,
      nextOffset: 2,
    });
  });

  it('should skip DB queries for sections with limit === 0', async () => {
    vi.mocked(cacheRedis.get).mockResolvedValueOnce(null);
    vi.mocked(prisma.$queryRaw).mockResolvedValueOnce([
      { id: 't1', title: 'Track 1' },
    ]);

    const result = await recommendService.getRecommendations(
      {
        tracksLimit: 10,
        playlistsLimit: 0,
        artistsLimit: 0,
        tracksOffset: 10,
        playlistsOffset: 0,
        artistsOffset: 0,
        seed: 'scroll-seed',
      },
      null,
    );

    expect(prisma.$queryRaw).toHaveBeenCalledTimes(1);
    expect(result.playlists).toEqual([]);
    expect(result.artists).toEqual([]);
    expect(result.pagination.playlists).toEqual({
      offset: 0,
      limit: 0,
      hasMore: false,
      nextOffset: null,
    });
    expect(result.pagination.artists).toEqual({
      offset: 0,
      limit: 0,
      hasMore: false,
      nextOffset: null,
    });
  });

  it('should default seed to current UTC YYYY-MM-DD when omitted', async () => {
    const today = new Date().toISOString().slice(0, 10);
    vi.mocked(cacheRedis.get).mockResolvedValueOnce(null);
    vi.mocked(prisma.$queryRaw)
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([]);

    const result = await recommendService.getRecommendations(
      defaultQuery,
      null,
    );

    expect(result.seed).toBe(today);
    expect(cacheRedis.get).toHaveBeenCalledWith(
      `recommend:raw:v2:${today}:0:10:0:5:0:5`,
    );
  });

  it('should gracefully handle Redis read and write errors', async () => {
    vi.mocked(cacheRedis.get).mockRejectedValueOnce(new Error('Redis down'));
    vi.mocked(cacheRedis.set).mockRejectedValueOnce(new Error('Redis down'));
    vi.mocked(prisma.$queryRaw)
      .mockResolvedValueOnce([{ id: 't1', title: 'Track 1' }])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([]);

    const result = await recommendService.getRecommendations(
      { ...defaultQuery, seed: 'resilient' },
      null,
    );

    expect(result.tracks).toHaveLength(1);
  });

  it('should bypass Redis when CACHE_ENABLED is false', async () => {
    env.CACHE_ENABLED = false;
    vi.mocked(prisma.$queryRaw)
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([]);

    await recommendService.getRecommendations(
      { ...defaultQuery, seed: 'no-cache' },
      null,
    );

    expect(cacheRedis.get).not.toHaveBeenCalled();
    expect(cacheRedis.set).not.toHaveBeenCalled();
    expect(prisma.$queryRaw).toHaveBeenCalledTimes(3);
  });
});
