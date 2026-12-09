import { google } from 'googleapis';
import mongoose from 'mongoose';
import env from '../config/env.config.js';
import User from '../models/user.model.js';
import Lead from '../models/lead.model.js';
import Callback from '../models/callback.model.js';
import Attendance from '../models/attendance.model.js';
import SalesTarget from '../models/salesTarget.model.js';
import Shift from '../models/shift.model.js';

/** Nested / leaf keys that must never leave Mongo for Sheets. */
const SENSITIVE_KEYS = new Set([
  'password',
  'cardNumber',
  'cvc',
  'cardReferenceToken',
  'savedCards',
]);

const SHEET_TABS = [
  {
    title: 'Users',
    model: User,
    /** password is select:false; still force-exclude if ever selected. */
    query: () => User.find().select('-password').lean(),
  },
  {
    title: 'Leads',
    model: Lead,
    query: () => Lead.find().lean(),
  },
  {
    title: 'Callbacks',
    model: Callback,
    query: () => Callback.find().lean(),
  },
  {
    title: 'Attendances',
    model: Attendance,
    query: () => Attendance.find().lean(),
  },
  {
    title: 'SalesTargets',
    model: SalesTarget,
    query: () => SalesTarget.find().lean(),
  },
  {
    title: 'Shifts',
    model: Shift,
    query: () => Shift.find().lean(),
  },
];

let syncInFlight = null;

const isConfigured = () =>
  Boolean(
    env.GOOGLE_SHEETS_SPREADSHEET_ID &&
      env.GOOGLE_SERVICE_ACCOUNT_EMAIL &&
      env.GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY
  );

const normalizePrivateKey = (raw) => {
  const key = String(raw || '').trim();
  if (!key) return '';
  // Render / .env often store newlines as literal \n
  return key.replace(/\\n/g, '\n');
};

const createSheetsClient = () => {
  const auth = new google.auth.JWT({
    email: env.GOOGLE_SERVICE_ACCOUNT_EMAIL,
    key: normalizePrivateKey(env.GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY),
    scopes: ['https://www.googleapis.com/auth/spreadsheets'],
  });
  return google.sheets({ version: 'v4', auth });
};

const toCellValue = (value) => {
  if (value === null || value === undefined) return '';
  if (value instanceof Date) return value.toISOString();
  if (value instanceof mongoose.Types.ObjectId) return String(value);
  if (typeof value === 'object' && value._bsontype === 'ObjectId') {
    return String(value);
  }
  if (Buffer.isBuffer(value)) return value.toString('base64');
  if (typeof value === 'boolean' || typeof value === 'number') return value;
  if (typeof value === 'string') return value;
  try {
    return JSON.stringify(value);
  } catch {
    return String(value);
  }
};

/**
 * Flatten a document into readable sheet columns.
 * - `_id` always first when present
 * - ObjectIds / Dates → strings
 * - Nested objects → dot-path columns (depth-capped); deeper nests → JSON
 * - Sensitive keys stripped at every level
 */
const flattenDocument = (doc, { maxDepth = 3 } = {}) => {
  const out = {};

  const walk = (node, prefix, depth) => {
    if (node === null || node === undefined) {
      if (prefix) out[prefix] = '';
      return;
    }

    if (node instanceof Date || node instanceof mongoose.Types.ObjectId) {
      out[prefix] = toCellValue(node);
      return;
    }

    if (Array.isArray(node)) {
      if (
        node.length === 0 ||
        node.every(
          (item) =>
            item === null ||
            ['string', 'number', 'boolean'].includes(typeof item) ||
            item instanceof mongoose.Types.ObjectId ||
            item instanceof Date
        )
      ) {
        out[prefix] = node.map((item) => toCellValue(item)).join(', ');
        return;
      }
      out[prefix] = toCellValue(
        node.map((item) => {
          if (item && typeof item === 'object' && !Array.isArray(item)) {
            const cleaned = { ...item };
            for (const key of SENSITIVE_KEYS) delete cleaned[key];
            return cleaned;
          }
          return item;
        })
      );
      return;
    }

    if (typeof node === 'object') {
      const entries = Object.entries(node).filter(
        ([key]) => !SENSITIVE_KEYS.has(key) && key !== '__v'
      );

      if (depth >= maxDepth) {
        if (prefix) out[prefix] = toCellValue(Object.fromEntries(entries));
        return;
      }

      if (!entries.length) {
        if (prefix) out[prefix] = '';
        return;
      }

      for (const [key, value] of entries) {
        const next = prefix ? `${prefix}.${key}` : key;
        walk(value, next, depth + 1);
      }
      return;
    }

    out[prefix] = toCellValue(node);
  };

  walk(doc, '', 0);

  // Prefer stable column order: _id first
  if (Object.prototype.hasOwnProperty.call(out, '_id')) {
    const { _id, ...rest } = out;
    return { _id, ...rest };
  }
  return out;
};

const buildSheetMatrix = (docs) => {
  const rows = docs.map((doc) => flattenDocument(doc));
  const headerSet = new Set();
  for (const row of rows) {
    for (const key of Object.keys(row)) headerSet.add(key);
  }

  const headers = Array.from(headerSet);
  // Keep _id as the first column for upsert / mirror semantics
  headers.sort((a, b) => {
    if (a === '_id') return -1;
    if (b === '_id') return 1;
    return a.localeCompare(b);
  });

  const values = [
    headers,
    ...rows.map((row) => headers.map((h) => {
      const cell = row[h];
      if (cell === null || cell === undefined) return '';
      if (typeof cell === 'object') return toCellValue(cell);
      return cell;
    })),
  ];

  return { headers, values, rowCount: rows.length };
};

const listSheetTitles = async (sheets, spreadsheetId) => {
  const meta = await sheets.spreadsheets.get({
    spreadsheetId,
    fields: 'sheets.properties.title',
  });
  return (meta.data.sheets || [])
    .map((s) => s.properties?.title)
    .filter(Boolean);
};

const ensureSheetTab = async (sheets, spreadsheetId, title) => {
  const titles = await listSheetTitles(sheets, spreadsheetId);
  if (titles.includes(title)) return;

  await sheets.spreadsheets.batchUpdate({
    spreadsheetId,
    requestBody: {
      requests: [
        {
          addSheet: {
            properties: { title },
          },
        },
      ],
    },
  });
};

/**
 * Exact DB mirror for one tab:
 * clear the worksheet, then write header + one row per Mongo doc (keyed by _id).
 * Deleted DB records disappear; updates overwrite; new docs appear once.
 */
const syncCollectionTab = async (sheets, spreadsheetId, tab) => {
  await ensureSheetTab(sheets, spreadsheetId, tab.title);

  const docs = await tab.query();
  const { values, rowCount } = buildSheetMatrix(Array.isArray(docs) ? docs : []);

  // Clear entire tab so removals / prior appends cannot leave duplicates.
  await sheets.spreadsheets.values.clear({
    spreadsheetId,
    range: tab.title,
  });

  if (!values.length) {
    return { tab: tab.title, rows: 0 };
  }

  // Sheets API rejects fully empty write; always send at least headers.
  await sheets.spreadsheets.values.update({
    spreadsheetId,
    range: `${tab.title}!A1`,
    valueInputOption: 'RAW',
    requestBody: { values },
  });

  return { tab: tab.title, rows: rowCount };
};

/**
 * Full Mongo → Google Sheets sync. Safe to call from cron or HTTP.
 * Never throws past the job wrapper when used via runGoogleSheetsSyncJob.
 */
export const runGoogleSheetsSync = async ({ triggeredBy = 'scheduler' } = {}) => {
  if (!isConfigured()) {
    const message =
      'Google Sheets sync skipped — GOOGLE_SHEETS_* / service account env not configured';
    console.warn(`[google-sheets-sync] ${message}`);
    return {
      ok: false,
      skipped: true,
      triggeredBy,
      message,
      tabs: [],
    };
  }

  if (syncInFlight) {
    console.warn(
      '[google-sheets-sync] Sync already in progress — awaiting existing run'
    );
    return syncInFlight;
  }

  syncInFlight = (async () => {
    const startedAt = new Date();
    const spreadsheetId = env.GOOGLE_SHEETS_SPREADSHEET_ID;
    const sheets = createSheetsClient();
    const tabResults = [];

    console.log(
      `[google-sheets-sync] Starting (${triggeredBy}) → spreadsheet ${spreadsheetId}`
    );

    for (const tab of SHEET_TABS) {
      try {
        const result = await syncCollectionTab(sheets, spreadsheetId, tab);
        tabResults.push({ ...result, ok: true });
        console.log(
          `[google-sheets-sync] ${result.tab}: mirrored ${result.rows} row(s)`
        );
      } catch (err) {
        const message = err?.message || String(err);
        tabResults.push({ tab: tab.title, rows: 0, ok: false, error: message });
        console.error(
          `[google-sheets-sync] ${tab.title} failed:`,
          message
        );
      }
    }

    const failed = tabResults.filter((t) => !t.ok);
    const finishedAt = new Date();
    const summary = {
      ok: failed.length === 0,
      skipped: false,
      triggeredBy,
      spreadsheetId,
      startedAt: startedAt.toISOString(),
      finishedAt: finishedAt.toISOString(),
      durationMs: finishedAt - startedAt,
      tabs: tabResults,
      message:
        failed.length === 0
          ? `Synced ${tabResults.length} tab(s) successfully`
          : `Synced with ${failed.length} tab failure(s)`,
    };

    if (summary.ok) {
      console.log(`[google-sheets-sync] Success in ${summary.durationMs}ms`);
    } else {
      console.error(`[google-sheets-sync] Completed with errors: ${summary.message}`);
    }

    return summary;
  })();

  try {
    return await syncInFlight;
  } finally {
    syncInFlight = null;
  }
};

export const googleSheetsSyncConfigured = isConfigured;

export default runGoogleSheetsSync;
