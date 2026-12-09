import asyncHandler from '../utils/asyncHandler.util.js';
import { ApiResponse } from '../utils/apiResponse.util.js';
import { ApiError } from '../utils/apiError.util.js';
import runGoogleSheetsSyncJob from '../jobs/googleSheetsSync.job.js';
import { googleSheetsSyncConfigured } from '../services/googleSheetsSync.service.js';

/**
 * Super Admin — manually trigger Mongo → Google Sheets mirror sync.
 * POST /api/v1/admin/google-sheets-sync
 */
export const triggerGoogleSheetsSync = asyncHandler(async (req, res) => {
  if (!googleSheetsSyncConfigured()) {
    throw new ApiError(
      503,
      'Google Sheets sync is not configured. Set GOOGLE_SHEETS_SPREADSHEET_ID, GOOGLE_SERVICE_ACCOUNT_EMAIL, and GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY.'
    );
  }

  const result = await runGoogleSheetsSyncJob('super_admin');

  res.status(200).json(
    new ApiResponse(
      200,
      result,
      result.ok ? 'Google Sheets sync completed' : 'Google Sheets sync finished with errors'
    )
  );
});

/**
 * External cron / Render Cron Job — protected by shared secret header or query.
 * POST /api/v1/cron/google-sheets-sync
 * Header: X-Cron-Key: <GOOGLE_SHEETS_CRON_SECRET>
 * or query: ?key=<GOOGLE_SHEETS_CRON_SECRET>
 */
export const triggerGoogleSheetsSyncCron = asyncHandler(async (req, res) => {
  if (!googleSheetsSyncConfigured()) {
    throw new ApiError(
      503,
      'Google Sheets sync is not configured on this server'
    );
  }

  const result = await runGoogleSheetsSyncJob('external_cron');

  res.status(200).json(
    new ApiResponse(
      200,
      result,
      result.ok ? 'Google Sheets sync completed' : 'Google Sheets sync finished with errors'
    )
  );
});
