import { Router } from 'express';
import { requireCronKey } from '../middlewares/cronAuth.middleware.js';
import { triggerGoogleSheetsSyncCron } from '../controllers/googleSheetsSync.controller.js';

const router = Router();

/**
 * External 24h scheduler / Render Cron Job entrypoint.
 * Auth: X-Cron-Key or ?key= matching GOOGLE_SHEETS_CRON_SECRET
 */
router.post('/google-sheets-sync', requireCronKey, triggerGoogleSheetsSyncCron);

export default router;
