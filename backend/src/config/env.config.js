import 'dotenv/config';
import { cleanEnv, port, str, email } from 'envalid';

const env = cleanEnv(process.env, {
  PORT: port(),
  NODE_ENV: str({ choices: ['development', 'production', 'test'] }),
  MONGO_URI: str(),
  JWT_SECRET: str(),
  JWT_EXPIRES_IN: str(),
  ADMIN_NAME: str(),
  /** Login username for the seeded Super Admin (case-insensitive). */
  ADMIN_USERNAME: str({ default: 'admin' }),
  /** Legacy seed lookup only — auth no longer uses email. */
  ADMIN_EMAIL: email({ default: 'admin@flashdigital.com' }),
  ADMIN_PASSWORD: str(),
  /**
   * Tech Head — env-provisioned only (never public register).
   * Prefer TECH_HEAD_USERNAME; TECH_HEAD_EMAIL local-part used as fallback username.
   */
  TECH_HEAD_NAME: str({ default: 'Tech Head' }),
  TECH_HEAD_USERNAME: str({ default: '' }),
  TECH_HEAD_EMAIL: str({ default: '' }),
  TECH_HEAD_PASSWORD: str(),
  CORS_ORIGIN: str(),
  /**
   * Google Sheets sync (optional — skipped when blank).
   * Share the target spreadsheet with GOOGLE_SERVICE_ACCOUNT_EMAIL as Editor.
   * Private key: paste PEM with literal \n newlines if needed.
   */
  GOOGLE_SHEETS_SPREADSHEET_ID: str({ default: '' }),
  GOOGLE_SERVICE_ACCOUNT_EMAIL: str({ default: '' }),
  GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY: str({ default: '' }),
  /** Shared secret for Render / external cron: X-Cron-Key or ?key= */
  GOOGLE_SHEETS_CRON_SECRET: str({ default: '' }),
});

export default env;
