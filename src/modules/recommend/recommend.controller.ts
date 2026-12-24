import type { Request, Response } from 'express';
import type { User } from '@prisma/client';
import * as recommendService from './recommend.service';
import type { RecommendQueryInput } from './recommend.schema';

export const recommend = async (req: Request, res: Response) => {
  const query = req.query as unknown as RecommendQueryInput;
  const user = req.user as User | undefined;
  const userId = user ? user.id : null;

  const results = await recommendService.getRecommendations(query, userId);
  return res.json(results);
};
