import { prisma } from '../../lib/prisma';
import { cacheRedis } from '../../lib/cacheRedis.client';
import { env } from '../../config/env_setup/env';
import type { RecommendQueryInput } from './recommend.schema';

export interface RecommendedTrack {
  id: string;
  artistId: string;
  albumId: string | null;
  title: string;
  durationSeconds: number;
  audioUrl: string;
  state: string;
  createdAt: Date | string;
  playCount: number;
  likeCount: number;
  artistName: string;
  albumTitle: string | null;
  coverArtUrl: string | null;
  isLiked: boolean;
}

export interface RecommendedPlaylist {
  id: string;
  userId: string;
  name: string;
  thumbnailUrl: string | null;
  isPublic: boolean;
  createdAt: Date | string;
  creatorName: string;
  trackCount: number;
}

export interface RecommendedArtist {
  id: string;
  artistName: string;
  bio: string | null;
  verified: boolean;
  createdAt: Date | string;
  followerCount: number;
  trackCount: number;
}

export interface SectionPagination {
  offset: number;
  limit: number;
  hasMore: boolean;
  nextOffset: number | null;
}

export interface RecommendResults {
  seed: string;
  tracks: RecommendedTrack[];
  playlists: RecommendedPlaylist[];
  artists: RecommendedArtist[];
  pagination: {
    tracks: SectionPagination;
    playlists: SectionPagination;
    artists: SectionPagination;
  };
}

type RawRecommendPayload = Omit<RecommendResults, 'tracks'> & {
  tracks: Omit<RecommendedTrack, 'isLiked'>[];
};

const CACHE_TTL_SECONDS = 300;

const slicePage = <T>(
  rows: T[],
  offset: number,
  limit: number,
): { items: T[]; pagination: SectionPagination } => {
  if (limit === 0) {
    return {
      items: [],
      pagination: {
        offset,
        limit,
        hasMore: false,
        nextOffset: null,
      },
    };
  }

  const hasMore = rows.length > limit;
  const items = hasMore ? rows.slice(0, limit) : rows;
  return {
    items,
    pagination: {
      offset,
      limit,
      hasMore,
      nextOffset: hasMore ? offset + limit : null,
    },
  };
};

export const getRecommendations = async (
  query: RecommendQueryInput,
  userId: string | null,
): Promise<RecommendResults> => {
  const {
    tracksLimit,
    playlistsLimit,
    artistsLimit,
    tracksOffset,
    playlistsOffset,
    artistsOffset,
  } = query;

  const seed = query.seed ?? new Date().toISOString().slice(0, 10);
  const cacheKey = `recommend:raw:v2:${seed}:${tracksOffset}:${tracksLimit}:${playlistsOffset}:${playlistsLimit}:${artistsOffset}:${artistsLimit}`;

  let rawResults: RawRecommendPayload | null = null;

  if (env.CACHE_ENABLED) {
    try {
      const cached = await cacheRedis.get(cacheKey);
      if (cached) {
        rawResults = JSON.parse(cached) as RawRecommendPayload;
      }
    } catch {
      // Fail silently on cache read error
    }
  }

  if (!rawResults) {
    const [trackRows, playlistRows, artistRows] = await Promise.all([
      tracksLimit > 0
        ? prisma.$queryRaw<Omit<RecommendedTrack, 'isLiked'>[]>`
            SELECT
              t.id,
              t.artist_id AS "artistId",
              t.album_id AS "albumId",
              t.title,
              t.duration_seconds AS "durationSeconds",
              t.audio_url AS "audioUrl",
              t.state,
              t.created_at AS "createdAt",
              t.play_count AS "playCount",
              t.like_count AS "likeCount",
              ap.artist_name AS "artistName",
              a.title AS "albumTitle",
              a.cover_art_url AS "coverArtUrl"
            FROM tracks t
            JOIN artist_profiles ap ON t.artist_id = ap.id
            JOIN users u ON ap.user_id = u.id
            LEFT JOIN albums a ON t.album_id = a.id AND a.status = 'PUBLISHED' AND a.deleted_at IS NULL
            WHERE t.state = 'ready'
              AND u.is_blocked = false
              AND u.deleted_at IS NULL
            ORDER BY (
              ln(1 + GREATEST(t.play_count, 0)) * 1.0
              + ln(1 + GREATEST(t.like_count, 0)) * 2.0
              + (1.0 / (1.0 + GREATEST(EXTRACT(EPOCH FROM (NOW() - COALESCE(t.published_at, t.created_at))) / 86400.0, 0.0) / 14.0)) * 1.5
              + (('x' || lpad(substr(md5(t.id::text || ':' || ${seed}), 1, 7), 8, '0'))::bit(32)::int / 268435455.0) * 0.75
            ) DESC, t.id ASC
            LIMIT ${tracksLimit + 1} OFFSET ${tracksOffset};
          `
        : Promise.resolve([]),
      playlistsLimit > 0
        ? prisma.$queryRaw<RecommendedPlaylist[]>`
            SELECT
              p.id,
              p.user_id AS "userId",
              p.name,
              p.thumbnail_url AS "thumbnailUrl",
              p.is_public AS "isPublic",
              p.created_at AS "createdAt",
              u.display_name AS "creatorName",
              COUNT(t.id)::int AS "trackCount"
            FROM playlists p
            JOIN users u ON p.user_id = u.id
            LEFT JOIN playlist_tracks pt ON p.id = pt.playlist_id
            LEFT JOIN tracks t ON pt.track_id = t.id AND t.state = 'ready'
            WHERE p.is_public = true
              AND u.is_blocked = false
              AND u.deleted_at IS NULL
            GROUP BY p.id, u.display_name
            ORDER BY (
              ln(1 + COUNT(t.id)) * 1.5
              + ln(1 + COALESCE(SUM(t.play_count), 0)) * 0.5
              + (CASE WHEN COUNT(t.id) > 0 THEN 1.0 ELSE 0.0 END)
              + (1.0 / (1.0 + GREATEST(EXTRACT(EPOCH FROM (NOW() - p.created_at)) / 86400.0, 0.0) / 30.0)) * 1.0
              + (('x' || lpad(substr(md5(p.id::text || ':' || ${seed}), 1, 7), 8, '0'))::bit(32)::int / 268435455.0) * 0.75
            ) DESC, p.id ASC
            LIMIT ${playlistsLimit + 1} OFFSET ${playlistsOffset};
          `
        : Promise.resolve([]),
      artistsLimit > 0
        ? prisma.$queryRaw<RecommendedArtist[]>`
            SELECT
              ap.id,
              ap.artist_name AS "artistName",
              ap.bio,
              ap.verified,
              ap.created_at AS "createdAt",
              COALESCE(fc.follower_count, 0)::int AS "followerCount",
              COALESCE(ts.track_count, 0)::int AS "trackCount"
            FROM artist_profiles ap
            JOIN users u ON ap.user_id = u.id
            LEFT JOIN (
              SELECT artist_id, COUNT(*)::int AS follower_count
              FROM artist_followers
              GROUP BY artist_id
            ) fc ON fc.artist_id = ap.id
            LEFT JOIN (
              SELECT artist_id, COUNT(*)::int AS track_count, COALESCE(SUM(play_count), 0)::bigint AS total_plays
              FROM tracks
              WHERE state = 'ready'
              GROUP BY artist_id
            ) ts ON ts.artist_id = ap.id
            WHERE u.is_blocked = false
              AND u.deleted_at IS NULL
            ORDER BY (
              ln(1 + COALESCE(fc.follower_count, 0)) * 2.0
              + ln(1 + COALESCE(ts.total_plays, 0)) * 0.8
              + (CASE WHEN COALESCE(ts.track_count, 0) > 0 THEN 1.0 ELSE 0.0 END)
              + (CASE WHEN ap.verified THEN 0.5 ELSE 0.0 END)
              + (1.0 / (1.0 + GREATEST(EXTRACT(EPOCH FROM (NOW() - ap.created_at)) / 86400.0, 0.0) / 30.0)) * 1.0
              + (('x' || lpad(substr(md5(ap.id::text || ':' || ${seed}), 1, 7), 8, '0'))::bit(32)::int / 268435455.0) * 0.75
            ) DESC, ap.id ASC
            LIMIT ${artistsLimit + 1} OFFSET ${artistsOffset};
          `
        : Promise.resolve([]),
    ]);

    const tracksPage = slicePage(trackRows, tracksOffset, tracksLimit);
    const playlistsPage = slicePage(
      playlistRows,
      playlistsOffset,
      playlistsLimit,
    );
    const artistsPage = slicePage(artistRows, artistsOffset, artistsLimit);

    rawResults = {
      seed,
      tracks: tracksPage.items,
      playlists: playlistsPage.items,
      artists: artistsPage.items,
      pagination: {
        tracks: tracksPage.pagination,
        playlists: playlistsPage.pagination,
        artists: artistsPage.pagination,
      },
    };

    if (env.CACHE_ENABLED) {
      try {
        await cacheRedis.set(
          cacheKey,
          JSON.stringify(rawResults),
          'EX',
          CACHE_TTL_SECONDS,
        );
      } catch {
        // Fail silently on cache write error
      }
    }
  }

  let tracks: RecommendedTrack[];
  if (userId && rawResults.tracks.length > 0) {
    const trackIds = rawResults.tracks.map((t) => t.id);
    const likedTrackIds = await prisma.trackLike
      .findMany({
        where: { userId, trackId: { in: trackIds } },
        select: { trackId: true },
      })
      .then((likes) => new Set(likes.map((l) => l.trackId)));

    tracks = rawResults.tracks.map((t) => ({
      ...t,
      isLiked: likedTrackIds.has(t.id),
    }));
  } else {
    tracks = rawResults.tracks.map((t) => ({
      ...t,
      isLiked: false,
    }));
  }

  return {
    seed: rawResults.seed,
    tracks,
    playlists: rawResults.playlists,
    artists: rawResults.artists,
    pagination: rawResults.pagination,
  };
};
