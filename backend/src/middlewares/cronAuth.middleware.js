import crypto from 'node:crypto';
import { ApiError } from '../utils/apiError.util.js';
import env from '../config/env.config.js';

/**
 * Protect external cron endpoints with GOOGLE_SHEETS_CRON_SECRET.
 * Accepts `X-Cron-Key` header or `?key=` query param.
 */
export const requireCronKey = (req, _res, next) => {
  const expected = String(env.GOOGLE_SHEETS_CRON_SECRET || '').trim();
  if (!expected) {
    throw new ApiError(
      503,
      'Cron sync is not configured — set GOOGLE_SHEETS_CRON_SECRET'
    );
  }

  const provided = String(
    req.get('x-cron-key') || req.query?.key || ''
  ).trim();

  if (!provided) {
    throw new ApiError(401, 'Missing cron key');
  }

  const a = Buffer.from(provided);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    throw new ApiError(403, 'Invalid cron key');
  }

  next();
};

export default requireCronKey;
