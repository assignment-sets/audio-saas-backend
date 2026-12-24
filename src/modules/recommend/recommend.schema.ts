import { z } from 'zod';

export const recommendQuerySchema = z.object({
  tracksLimit: z.coerce.number().int().min(0).max(50).default(10),
  playlistsLimit: z.coerce.number().int().min(0).max(50).default(5),
  artistsLimit: z.coerce.number().int().min(0).max(50).default(5),
  tracksOffset: z.coerce.number().int().min(0).default(0),
  playlistsOffset: z.coerce.number().int().min(0).default(0),
  artistsOffset: z.coerce.number().int().min(0).default(0),
  seed: z.string().trim().min(1).max(64).optional(),
});

export type RecommendQueryInput = z.infer<typeof recommendQuerySchema>;
