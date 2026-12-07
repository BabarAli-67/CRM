import Counter from '../models/counter.model.js';
import Lead from '../models/lead.model.js';

const COUNTER_ID = 'techProjectNumber';
const LEGACY_PROJECT_NUMBER_INDEX = 'handover.projectNumber_1';
const PARTIAL_PROJECT_NUMBER_INDEX = 'handover.projectNumber_unique_partial';

const TECH_PIPELINE_STATUSES = [
  'onboarded',
  'assigned',
  'in_progress',
  'ongoing_seo',
  'completed',
];

/** Atomically allocate the next Tech project number (#1, #2, …). */
export const allocateTechProjectNumber = async () => {
  const doc = await Counter.findByIdAndUpdate(
    COUNTER_ID,
    { $inc: { seq: 1 } },
    { upsert: true, new: true, setDefaultsOnInsert: true }
  );
  return Number(doc.seq) || 1;
};

/**
 * Strip explicit null / invalid projectNumber values so they are not indexed.
 */
export const unsetInvalidProjectNumbers = async () => {
  const result = await Lead.updateMany(
    {
      $or: [
        { 'handover.projectNumber': null },
        { 'handover.projectNumber': { $lte: 0 } },
        { 'handover.projectNumber': { $type: 'string' } },
      ],
    },
    { $unset: { 'handover.projectNumber': 1 } }
  );
  const modified = result.modifiedCount ?? result.nModified ?? 0;
  if (modified > 0) {
    console.log(
      `Tech project numbers: unset invalid/null projectNumber on ${modified} lead(s).`
    );
  }
  return modified;
};

/**
 * Drop the legacy unique index (indexes null) and ensure the partial unique index.
 *
 * Manual equivalent in mongosh:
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
export const ensureProjectNumberIndex = async () => {
  const collection = Lead.collection;
  let indexes = [];
  try {
    indexes = await collection.indexes();
  } catch (error) {
    console.warn('Could not list leads indexes:', error.message);
    return { droppedLegacy: false, ensuredPartial: false };
  }

  const legacy = indexes.find((idx) => idx.name === LEGACY_PROJECT_NUMBER_INDEX);
  let droppedLegacy = false;
  if (legacy) {
    try {
      await collection.dropIndex(LEGACY_PROJECT_NUMBER_INDEX);
      droppedLegacy = true;
      console.log(
        `Dropped legacy index ${LEGACY_PROJECT_NUMBER_INDEX} (unique-on-null).`
      );
    } catch (error) {
      // Index may already be gone between list and drop.
      if (!/index not found/i.test(String(error.message || ''))) {
        console.warn(
          `Could not drop ${LEGACY_PROJECT_NUMBER_INDEX}:`,
          error.message
        );
      }
    }
  }

  const hasPartial = indexes.some(
    (idx) => idx.name === PARTIAL_PROJECT_NUMBER_INDEX
  );
  let ensuredPartial = hasPartial;
  if (!hasPartial) {
    try {
      await collection.createIndex(
        { 'handover.projectNumber': 1 },
        {
          unique: true,
          name: PARTIAL_PROJECT_NUMBER_INDEX,
          partialFilterExpression: {
            'handover.projectNumber': { $type: 'number', $gt: 0 },
          },
        }
      );
      ensuredPartial = true;
      console.log(`Ensured index ${PARTIAL_PROJECT_NUMBER_INDEX}.`);
    } catch (error) {
      console.warn(
        `Could not create ${PARTIAL_PROJECT_NUMBER_INDEX}:`,
        error.message
      );
    }
  }

  return { droppedLegacy, ensuredPartial };
};

/**
 * Ensure a lead in the Tech pipeline has a permanent projectNumber.
 * Safe to call repeatedly — never renumbers an existing value.
 */
export const ensureLeadProjectNumber = async (lead) => {
  if (!lead) return null;
  if (!lead.handover) lead.handover = {};
  if (
    typeof lead.handover.projectNumber === 'number' &&
    lead.handover.projectNumber > 0
  ) {
    return lead.handover.projectNumber;
  }
  // Clear accidental null before assigning so unique index stays clean.
  if (
    lead.handover.projectNumber == null ||
    Number(lead.handover.projectNumber) <= 0
  ) {
    lead.set?.('handover.projectNumber', undefined);
    delete lead.handover.projectNumber;
  }
  const next = await allocateTechProjectNumber();
  lead.handover.projectNumber = next;
  await lead.save();
  return next;
};

/**
 * Backfill sequential project numbers for existing Tech clients (oldest first).
 * Syncs the counter to the highest assigned number first.
 */
export const backfillTechProjectNumbers = async () => {
  await unsetInvalidProjectNumbers();
  await ensureProjectNumberIndex();

  const maxDoc = await Lead.findOne({
    'handover.projectNumber': { $type: 'number', $gt: 0 },
  })
    .sort({ 'handover.projectNumber': -1 })
    .select('handover.projectNumber')
    .lean();

  const currentMax = Number(maxDoc?.handover?.projectNumber) || 0;
  const existing = await Counter.findById(COUNTER_ID).lean();
  const counterSeq = Number(existing?.seq) || 0;

  if (!existing) {
    try {
      await Counter.create({ _id: COUNTER_ID, seq: currentMax });
    } catch {
      if (currentMax > 0) {
        await Counter.findByIdAndUpdate(COUNTER_ID, {
          $max: { seq: currentMax },
        });
      }
    }
  } else if (currentMax > counterSeq) {
    await Counter.findByIdAndUpdate(COUNTER_ID, {
      $max: { seq: currentMax },
    });
  }

  const missing = await Lead.find({
    stage: 'closed_sale',
    'handover.cstStatus': { $in: TECH_PIPELINE_STATUSES },
    $or: [
      { 'handover.projectNumber': { $exists: false } },
      { 'handover.projectNumber': null },
      { 'handover.projectNumber': { $lte: 0 } },
    ],
  })
    .sort({ 'handover.onboardedAt': 1, createdAt: 1 })
    .select('_id handover');

  let assigned = 0;
  for (const lead of missing) {
    await ensureLeadProjectNumber(lead);
    assigned += 1;
  }

  if (assigned > 0) {
    console.log(
      `Tech project numbers: backfilled ${assigned} client(s) (prior max #${currentMax}).`
    );
  }

  return { backfilled: assigned, priorMax: currentMax };
};
