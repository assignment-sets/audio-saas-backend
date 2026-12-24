import { registry } from '../../config/openapi/openapiRegistry';
import { z } from 'zod';
import { recommendQuerySchema } from './recommend.schema';

const RecommendQuerySchema = registry.register(
  'RecommendQuery',
  recommendQuerySchema,
);

const SectionPaginationSchema = z.object({
  offset: z.number().int().nonnegative(),
  limit: z.number().int().nonnegative(),
  hasMore: z.boolean(),
  nextOffset: z.number().int().nonnegative().nullable(),
});

const RecommendResultsResponseSchema = registry.register(
  'RecommendResultsResponse',
  z.object({
    seed: z.string(),
    tracks: z.array(
      z.object({
        id: z.string().uuid(),
        artistId: z.string().uuid(),
        albumId: z.string().uuid().nullable(),
        title: z.string(),
        durationSeconds: z.number().int(),
        audioUrl: z.string().url(),
        state: z.string(),
        createdAt: z.coerce.date(),
        playCount: z.number().int(),
        likeCount: z.number().int(),
        artistName: z.string(),
        albumTitle: z.string().nullable(),
        coverArtUrl: z.string().url().nullable(),
        isLiked: z.boolean(),
      }),
    ),
    playlists: z.array(
      z.object({
        id: z.string().uuid(),
        userId: z.string(),
        name: z.string(),
        thumbnailUrl: z.string().url().nullable(),
        isPublic: z.boolean(),
        createdAt: z.coerce.date(),
        creatorName: z.string(),
        trackCount: z.number().int(),
      }),
    ),
    artists: z.array(
      z.object({
        id: z.string().uuid(),
        artistName: z.string(),
        bio: z.string().nullable(),
        verified: z.boolean(),
        createdAt: z.coerce.date(),
        followerCount: z.number().int(),
        trackCount: z.number().int(),
      }),
    ),
    pagination: z.object({
      tracks: SectionPaginationSchema,
      playlists: SectionPaginationSchema,
      artists: SectionPaginationSchema,
    }),
  }),
);

registry.registerPath({
  method: 'get',
  path: '/api/v1/recommend',
  summary: 'Heuristic catalog recommendations',
  description:
    'Returns recommended ready tracks (default 10), public playlists (default 5), and artists (default 5) ranked by a deterministic weighted engagement, recency, and seeded jitter heuristic. Pass the returned seed with incremented offsets for duplicate-free infinite scrolling.',
  security: [{ bearerAuth: [] }, { apiKeyHeader: [] }],
  request: {
    query: RecommendQuerySchema,
  },
  responses: {
    200: {
      description: 'Recommendations returned successfully',
      content: {
        'application/json': {
          schema: RecommendResultsResponseSchema,
        },
      },
    },
    400: { description: 'Validation error in query parameters' },
    429: { description: 'Too many requests' },
  },
});
