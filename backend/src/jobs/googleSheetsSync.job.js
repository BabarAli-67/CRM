import runGoogleSheetsSync from '../services/googleSheetsSync.service.js';

/**
 * Cron / scheduler entry — never throws to the process.
 * Failures are logged; the main HTTP server keeps running.
 */
const runGoogleSheetsSyncJob = async (triggeredBy = 'cron') => {
  try {
    return await runGoogleSheetsSync({ triggeredBy });
  } catch (error) {
    console.error(
      '[google-sheets-sync] Unhandled sync failure:',
      error?.message || error
    );
    return {
      ok: false,
      skipped: false,
      triggeredBy,
      message: error?.message || 'Google Sheets sync failed',
      tabs: [],
    };
  }
};

export default runGoogleSheetsSyncJob;
