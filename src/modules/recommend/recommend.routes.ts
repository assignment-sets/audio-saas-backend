import './recommend.openapi';
import { Router } from 'express';
import * as recommendController from './recommend.controller';
import { recommendQuerySchema } from './recommend.schema';
import { validate } from '../../middleware/validation/validate.middleware';
import { optionalAuth } from '../../middleware/auth/optionalAuth.middleware';
import { catchAsync } from '../../middleware/errorHandling/asyncWrapper';
import { createRateLimiter } from '../../middleware/rateLimit/rateLimiter.middleware';
import { UserTier } from '../users/user.service';

const router = Router();

const recommendRateLimiter = createRateLimiter({
  windowMs: 60 * 1000, // 1 minute
  max: (req) => {
    const tier = req.user?.tier;
    if (tier === UserTier.PRO) return 1000;
    if (tier === UserTier.LITE) return 200;
    return 60; // FREE / GUEST
  },
  keyPrefix: 'recommend',
});

router.get(
  '/',
  catchAsync(optionalAuth),
  catchAsync(recommendRateLimiter),
  validate(recommendQuerySchema, 'query'),
  catchAsync(recommendController.recommend),
);

export default router;
