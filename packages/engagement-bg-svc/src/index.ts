import dotenv from 'dotenv';
import path from 'path';
dotenv.config({ path: path.resolve(process.cwd(), '../../observability.env') });
dotenv.config();
import '../lib/datadog.tracer.js';
import { logger } from '../lib/logger.js';
import { processTrackPlays } from './jobs/trackPlays.js';

const INTERVAL_MS = parseInt(process.env.INTERVAL_MS || '30000', 10);

logger.info(
  `🚀 Engagement background service started. Polling interval: ${INTERVAL_MS}ms`,
);

async function tick(): Promise<void> {
  try {
    await processTrackPlays();
    // Future additions (e.g., likes, comments, follows) can be invoked here:
    // await processTrackLikes();
  } catch (error) {
    logger.error('Unhandled error in aggregator tick:', error);
  } finally {
    setTimeout(tick, INTERVAL_MS);
  }
}

// Start the loop
tick();
