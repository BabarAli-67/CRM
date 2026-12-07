/**
 * One-shot: unset null projectNumbers and rebuild the unique partial index.
 *
 * Usage (from backend/):
 *   node src/scripts/fixProjectNumberIndex.js
 *
 * mongosh equivalent if you prefer manual:
 *   use <your-db>
 *   db.leads.updateMany(
 *     { $or: [
 *       { "handover.projectNumber": null },
 *       { "handover.projectNumber": { $lte: 0 } }
 *     ]},
 *     { $unset: { "handover.projectNumber": "" } }
 *   )
 *   db.leads.dropIndex("handover.projectNumber_1")
 *   db.leads.createIndex(
 *     { "handover.projectNumber": 1 },
 *     {
 *       unique: true,
 *       name: "handover.projectNumber_unique_partial",
 *       partialFilterExpression: {
 *         "handover.projectNumber": { $type: "number", $gt: 0 }
 *       }
 *     }
 *   )
 */
import connectDB from '../config/db.config.js';
import {
  ensureProjectNumberIndex,
  unsetInvalidProjectNumbers,
} from '../utils/projectNumber.util.js';

const run = async () => {
  await connectDB();
  const unsetCount = await unsetInvalidProjectNumbers();
  const indexResult = await ensureProjectNumberIndex();
  console.log(
    JSON.stringify(
      {
        unsetInvalid: unsetCount,
        ...indexResult,
      },
      null,
      2
    )
  );
  process.exit(0);
};

run().catch((error) => {
  console.error(error);
  process.exit(1);
});
