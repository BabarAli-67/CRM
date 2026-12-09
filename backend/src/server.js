import http from 'node:http';
import cron from 'node-cron';
import app from './app.js';
import connectDB from './config/db.config.js';
import env from './config/env.config.js';
import seedAdmin from './seeders/seedAdmin.js';
import runAutoCheckoutSweep from './jobs/autoCheckout.job.js';
import runLeadEscalationSweep from './jobs/leadEscalation.job.js';
import runGoogleSheetsSyncJob from './jobs/googleSheetsSync.job.js';
import initSocketServer from './sockets/socket.server.js';
import { backfillTechProjectNumbers } from './utils/projectNumber.util.js';

const startServer = async () => {
  try {
    await connectDB();
    await seedAdmin();
    await backfillTechProjectNumbers();

    const httpServer = http.createServer(app);
    initSocketServer(httpServer);

    httpServer.listen(env.PORT, () => {
      console.log(`Server running in ${env.NODE_ENV} mode on port ${env.PORT}`);

      cron.schedule('*/30 * * * * *', async () => {
        try {
          await runAutoCheckoutSweep();
        } catch (error) {
          console.error('Auto-checkout sweep failed:', error);
        }
      });

      // Every minute: auto-move leads past the 24h agent window (+ linked callbacks)
      cron.schedule('* * * * *', async () => {
        try {
          const result = await runLeadEscalationSweep();
          if (result?.escalated) {
            console.log(
              `24h escalation: moved ${result.escalated} lead(s) to closer`
            );
          }
        } catch (error) {
          console.error('Lead escalation sweep failed:', error);
        }
      });

      // Daily Mongo → Google Sheets exact mirror at 4:00 AM PKT (23:00 UTC)
      // Also triggerable via Super Admin or cron-key endpoint
      cron.schedule(
        '0 4 * * *',
        async () => {
          await runGoogleSheetsSyncJob('node-cron-24h');
        },
        { timezone: 'Asia/Karachi' }
      );
    });
  } catch (error) {
    console.error(error.message);
    process.exit(1);
  }
};

startServer();
