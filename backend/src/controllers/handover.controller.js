import path from 'path';
import fs from 'fs';
import asyncHandler from '../utils/asyncHandler.util.js';
import { ApiError } from '../utils/apiError.util.js';
import { ApiResponse } from '../utils/apiResponse.util.js';
import Lead from '../models/lead.model.js';
import User from '../models/user.model.js';
import {
  appendSavedCard,
  buildSavedCardEntry,
  syncLegacyCardsIntoVault,
} from '../utils/savedCard.util.js';
import { emitToUser } from '../sockets/ioInstance.util.js';
import { computeRetentionAlertAt } from '../utils/contract.util.js';
import {
  appendInternActivityIfNeeded,
  appendSilentInternTaskActivity,
  applyDeveloperToSeoHandover,
  emitToAllTechHeads,
  emitTechProjectSync,
  ensureAssignedTechsPopulated,
  filterCommentsForViewerRole,
  getAssignedTechIdList,
  isSeoWaitingForDeveloper,
  isUserAssignedTech,
  resolveTechWorkspaceJd,
  SEO_WAITING_FOR_DEVELOPER_MSG,
  TECH_CST_ACTIVE_CLAUSE,
  TECH_NON_EXPIRED_CLAUSE,
  toTechSafeClient,
  canUseSeoPortfolioTools,
} from '../utils/techTeam.util.js';
import { ensureLeadProjectNumber } from '../utils/projectNumber.util.js';
import {
  findMonthlyReportGridFile,
  monthlyReportMissingMessage,
  openMonthlyReportGridStream,
  stripMonthlyReportBinaries,
  uploadMonthlyReportToGridFs,
} from '../utils/monthlyReportStorage.util.js';
import { randomUUID } from 'crypto';

const CHANGE_REQUEST_CATEGORIES = new Set([
  'seo',
  'web',
  'citation_pages',
  'others',
  // Legacy values still accepted on read/normalize
  'other',
  'social_media',
]);

const UPSELL_SERVICES = new Set(['seo', 'web', 'citation_pages', 'other']);
const UPSELL_PAYMENT_OPTIONS = new Set([
  'new_card',
  'old_card',
  'others',
]);

const UPSELL_SERVICE_LABEL = {
  seo: 'SEO',
  web: 'Web',
  citation_pages: 'Citation Pages',
  other: 'Other',
};
const CHANGE_REQUEST_STATUSES = new Set([
  'pending',
  'in_progress',
  'completed',
]);

const refId = (ref) => {
  if (!ref) return null;
  if (typeof ref === 'object' && ref._id != null) return String(ref._id);
  return String(ref);
};

const normalizeKeywords = (raw) => {
  if (!Array.isArray(raw)) return [];
  return raw
    .map((row, index) => {
      // Legacy plain-string keywords still supported
      if (typeof row === 'string') {
        const text = row.trim();
        if (!text) return null;
        return {
          keywordId: `kw-${index + 1}`,
          text,
          position: null,
          note: null,
          at: new Date(),
        };
      }
      if (!row || typeof row !== 'object') return null;
      const text = String(row.text || row.keyword || '').trim();
      if (!text) return null;
      const positionRaw = row.position ?? row.rank ?? null;
      const position =
        typeof positionRaw === 'string' && positionRaw.trim()
          ? positionRaw.trim()
          : positionRaw != null && positionRaw !== ''
            ? String(positionRaw).trim()
            : null;
      return {
        keywordId: String(row.keywordId || `kw-${index + 1}`).trim(),
        text,
        position,
        note:
          typeof row.note === 'string' && row.note.trim()
            ? row.note.trim()
            : null,
        at: row.at ? new Date(row.at) : new Date(),
        updatedBy: row.updatedBy || null,
        updatedByName:
          typeof row.updatedByName === 'string' && row.updatedByName.trim()
            ? row.updatedByName.trim()
            : null,
      };
    })
    .filter(Boolean);
};

const normalizeChangeRequests = (raw, userId) => {
  if (!Array.isArray(raw)) return [];
  return raw
    .map((row, index) => {
      if (!row || typeof row !== 'object') return null;
      const category = String(row.category || '')
        .trim()
        .toLowerCase();
      const description = String(row.description || '').trim();
      if (!CHANGE_REQUEST_CATEGORIES.has(category) || !description) {
        return null;
      }
      const status = CHANGE_REQUEST_STATUSES.has(row.status)
        ? row.status
        : 'pending';
      return {
        requestId: String(row.requestId || `cr-${index + 1}`).trim(),
        category,
        description,
        status,
        loggedAt: row.loggedAt ? new Date(row.loggedAt) : new Date(),
        loggedBy: row.loggedBy || userId || null,
        statusUpdatedAt: row.statusUpdatedAt
          ? new Date(row.statusUpdatedAt)
          : null,
        statusUpdatedBy: row.statusUpdatedBy || null,
      };
    })
    .filter(Boolean);
};

/** Mongo clause: CST Active clients (legacy rows without field count as Active). */
const CST_ACTIVE_CLIENT_CLAUSE = TECH_CST_ACTIVE_CLAUSE;

export const getHandoverQueue = asyncHandler(async (req, res) => {
  // Pending Review + Onboard tabs share this feed; frontend filters by cstStatus
  const leads = await Lead.find({
    stage: 'closed_sale',
    'handover.cstStatus': { $in: ['pending_review', 'onboarded'] },
    ...CST_ACTIVE_CLIENT_CLAUSE,
  })
    .select(
      'stage status clientName businessName personalPhone businessPhone businessEmail personalEmail yelpLink websiteLink gmbLink serviceAreas servicesOffered niche locationAddress leadSource salesAmount paymentOffered paymentReceived paymentPending payment savedCards handover closedAt closedBy agentId closerId notes createdAt updatedAt'
    )
    .populate('agentId', 'fullName username role')
    .populate('closerId', 'fullName username role')
    .populate('closedBy', 'fullName username role')
    .sort({ closedAt: 1 });

  res.status(200).json(
    new ApiResponse(
      200,
      {
        leads: attachUnreadCommentCount(
          leads,
          req.user._id,
          req.user.role === 'cst_manager' ? 'cst_manager' : null
        ),
      },
      'Handover queue retrieved'
    )
  );
});

/**
 * CST moves a pending_review client into the Onboard tab (no tech assign yet).
 * Locks the automatic 30-day retention alert at closedAt + 30 days (same PKT clock).
 */
export const markClientOnboarded = asyncHandler(async (req, res) => {
  const now = new Date();

  const existing = await Lead.findOne({
    _id: req.params.id,
    stage: 'closed_sale',
    'handover.cstStatus': 'pending_review',
  }).select(
    '_id closedAt contractEnabled contractMonths contractAmount servicesOffered'
  );

  if (!existing) {
    throw new ApiError(
      409,
      'This lead is no longer pending review — it may already be onboarded.'
    );
  }

  // Defer by contract months when Multi-Month Contract is active; else +30 days
  const retentionAt = computeRetentionAlertAt(existing.closedAt || now, existing);

  const lead = await Lead.findOneAndUpdate(
    {
      _id: existing._id,
      stage: 'closed_sale',
      'handover.cstStatus': 'pending_review',
    },
    {
      $set: {
        'handover.cstStatus': 'onboarded',
        'handover.onboardedAt': now,
        // Clear tech execution until Assign Tech — keeps Tech board tag as Onboarded
        'handover.techStatus': null,
        // Operational tracker default once onboarded (Tech Head can change anytime)
        'handover.clientOpsStatus': 'Running',
        // Auto 30-day retention (exact-time only; skip 5-min early warning)
        'handover.retention.at': retentionAt,
        'handover.retention.status': 'scheduled',
        'handover.retention.alerts.fiveMinFired': true,
        'handover.retention.alerts.exactTimeFired': false,
        'handover.retention.doneAt': null,
      },
    },
    {
      new: true,
      runValidators: true,
    }
  )
    .populate('agentId', 'fullName username role')
    .populate('closerId', 'fullName username role')
    .populate('closedBy', 'fullName username role')
    .populate({
      path: 'handover.assignedTechId',
      select: 'fullName username role',
    });

  if (!lead) {
    throw new ApiError(
      409,
      'This lead is no longer pending review — it may already be onboarded.'
    );
  }

  await ensureLeadProjectNumber(lead);

  // Incoming Handover Alert → Tech Head Unassigned / Incoming Queue
  await emitToAllTechHeads(User, 'tech:queue-new', {
    leadId: String(lead._id),
    businessName: lead.businessName || 'Client',
    projectNumber: lead.handover?.projectNumber || null,
    onboardedAt: lead.handover?.onboardedAt || now,
    at: now,
  });
  await emitTechProjectSync(User, lead, {
    reason: 'queue-new',
    actorId: req.user._id,
  });

  res
    .status(200)
    .json(new ApiResponse(200, { lead }, 'Client moved to Onboard'));
});

/**
 * CST Client Detail — save Activation Call Yes/No.
 * Yes → records exact timestamp (PKT display on Handover Queue).
 * No → clears timestamp. Only touches activationCall paths.
 */
export const setActivationCall = asyncHandler(async (req, res) => {
  const { done } = req.body;

  if (typeof done !== 'boolean') {
    throw new ApiError(400, 'done must be a boolean (true = Yes, false = No)');
  }

  const lead = await Lead.findOne({
    _id: req.params.id,
    stage: 'closed_sale',
    'handover.cstStatus': {
      $in: ['pending_review', 'onboarded', 'assigned', 'in_progress', 'completed'],
    },
  });

  if (!lead) {
    throw new ApiError(404, 'Client not found in CST handover pipeline');
  }

  const now = new Date();
  const $set = {
    'handover.activationCall.done': done,
    'handover.activationCall.at': done ? now : null,
  };

  const updated = await Lead.findByIdAndUpdate(
    lead._id,
    { $set },
    { new: true, runValidators: true }
  )
    .populate('agentId', 'fullName username role')
    .populate('closerId', 'fullName username role')
    .populate('closedBy', 'fullName username role')
    .populate({
      path: 'handover.assignedTechId',
      select: 'fullName username role',
    });

  res
    .status(200)
    .json(
      new ApiResponse(
        200,
        { lead: updated },
        done ? 'Activation Call saved as Yes' : 'Activation Call saved as No'
      )
    );
});

/**
 * CST Client Detail — record Onboarding Welcome Email send (after EmailJS success).
 * Persists sent flag, recipient, and timestamp. Only touches welcomeEmail paths.
 */
export const setWelcomeEmail = asyncHandler(async (req, res) => {
  const { sent, toEmail } = req.body;

  if (typeof sent !== 'boolean') {
    throw new ApiError(400, 'sent must be a boolean');
  }

  const lead = await Lead.findOne({
    _id: req.params.id,
    stage: 'closed_sale',
    'handover.cstStatus': {
      $in: ['pending_review', 'onboarded', 'assigned', 'in_progress', 'completed'],
    },
  });

  if (!lead) {
    throw new ApiError(404, 'Client not found in CST handover pipeline');
  }

  const email =
    typeof toEmail === 'string' ? toEmail.trim().toLowerCase() : '';

  if (sent) {
    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      throw new ApiError(400, 'A valid recipient email is required');
    }
  }

  const now = new Date();
  const $set = sent
    ? {
        'handover.welcomeEmail.sent': true,
        'handover.welcomeEmail.at': now,
        'handover.welcomeEmail.toEmail': email,
      }
    : {
        'handover.welcomeEmail.sent': false,
        'handover.welcomeEmail.at': null,
        'handover.welcomeEmail.toEmail': null,
      };

  const updated = await Lead.findByIdAndUpdate(
    lead._id,
    { $set },
    { new: true, runValidators: true }
  )
    .populate('agentId', 'fullName username role')
    .populate('closerId', 'fullName username role')
    .populate('closedBy', 'fullName username role')
    .populate({
      path: 'handover.assignedTechId',
      select: 'fullName username role',
    });

  res
    .status(200)
    .json(
      new ApiResponse(
        200,
        { lead: updated },
        sent
          ? 'Onboarding welcome email status saved'
          : 'Onboarding welcome email cleared'
      )
    );
});

const CST_PIPELINE_STATUSES = [
  'pending_review',
  'onboarded',
  'assigned',
  'in_progress',
  'ongoing_seo',
  'completed',
];

const TECH_ACTIVE_STATUSES = [
  'assigned',
  'in_progress',
  'ongoing_seo',
  'completed',
];

/** Client comments are CST Manager ↔ Tech Team only. */
const CLIENT_COMMENT_ROLES = new Set([
  'cst_manager',
  'tech_team',
  'tech_head',
]);

const commentAuthorId = (comment) => {
  const by = comment?.createdBy;
  if (!by) return null;
  if (typeof by === 'object' && by._id != null) return String(by._id);
  return String(by);
};

const unreadCommentCountForUser = (lead, userId, viewerRole = null) => {
  const raw = Array.isArray(lead?.handover?.comments)
    ? lead.handover.comments
    : [];
  const comments = viewerRole
    ? filterCommentsForViewerRole(raw, viewerRole)
    : raw;
  if (!comments.length || !userId) return 0;
  const uid = String(userId);
  const reads = Array.isArray(lead?.handover?.commentReads)
    ? lead.handover.commentReads
    : [];
  const entry = reads.find((r) => String(r.userId) === uid);
  const lastReadMs = entry?.lastReadAt
    ? new Date(entry.lastReadAt).getTime()
    : 0;
  const watermark = Number.isNaN(lastReadMs) ? 0 : lastReadMs;

  return comments.filter((c) => {
    if (commentAuthorId(c) === uid) return false;
    const at = new Date(c.createdAt || 0).getTime();
    return !Number.isNaN(at) && at > watermark;
  }).length;
};

const attachUnreadCommentCount = (leads, userId, viewerRole = null) =>
  (Array.isArray(leads) ? leads : []).map((lead) => {
    const obj = typeof lead?.toObject === 'function' ? lead.toObject() : { ...lead };
    obj.unreadCommentCount = unreadCommentCountForUser(
      obj,
      userId,
      viewerRole
    );
    if (viewerRole && obj.handover) {
      obj.handover = {
        ...obj.handover,
        comments: filterCommentsForViewerRole(
          obj.handover.comments,
          viewerRole
        ),
      };
    }
    return obj;
  });

const populateCstLead = (query) =>
  query
    .populate('agentId', 'fullName username role')
    .populate('closerId', 'fullName username role')
    .populate('closedBy', 'fullName username role')
    .populate({
      path: 'handover.assignedTechId',
      select: 'fullName username role',
    })
    .populate({
      path: 'handover.comments.createdBy',
      select: 'fullName username role',
    });

/**
 * Active retention schedules for CST Manager dashboard alerts.
 * Exact-time only — client bridge skips the 5-minute early warning.
 */
export const getRetentionReminders = asyncHandler(async (req, res) => {
  const leads = await Lead.find({
    stage: 'closed_sale',
    // Active onboarded (or further) clients only — not Pending Review
    'handover.cstStatus': {
      $in: [
        'onboarded',
        'assigned',
        'in_progress',
        'ongoing_seo',
        'completed',
      ],
    },
    'handover.retention.at': { $ne: null },
    'handover.retention.status': 'scheduled',
    // Still waiting for CST dismiss / mark-done (not yet acknowledged)
    $or: [
      { 'handover.retention.alerts.exactTimeFired': { $ne: true } },
      { 'handover.retention.alerts.exactTimeFired': { $exists: false } },
    ],
  })
    .select(
      'clientName businessName personalPhone businessPhone handover.retention handover.cstStatus createdAt updatedAt'
    )
    .sort({ 'handover.retention.at': 1 });

  res
    .status(200)
    .json(
      new ApiResponse(200, { leads }, 'Retention reminders retrieved')
    );
});

/**
 * CST Client Detail — schedule / update / clear retention callback.
 * Body: { at: ISO string } to save, or { at: null } to clear.
 * Always arms exact-time only (fiveMinFired=true skips early warning).
 */
export const setRetention = asyncHandler(async (req, res) => {
  const { at } = req.body;

  const lead = await Lead.findOne({
    _id: req.params.id,
    stage: 'closed_sale',
    'handover.cstStatus': { $in: CST_PIPELINE_STATUSES },
  });

  if (!lead) {
    throw new ApiError(404, 'Client not found in CST handover pipeline');
  }

  let update;
  if (at === null || at === '' || at === undefined) {
    update = {
      $set: {
        'handover.retention.at': null,
        'handover.retention.alerts.fiveMinFired': true,
        'handover.retention.alerts.exactTimeFired': true,
        'handover.retention.doneAt': null,
      },
      $unset: {
        'handover.retention.status': 1,
      },
    };
  } else {
    const when = new Date(at);
    if (Number.isNaN(when.getTime())) {
      throw new ApiError(400, 'Invalid retention date/time');
    }
    const prevMs = lead.handover?.retention?.at
      ? new Date(lead.handover.retention.at).getTime()
      : null;
    const nextMs = when.getTime();
    const timeChanged = prevMs !== nextMs;
    update = {
      $set: {
        'handover.retention.at': when,
        'handover.retention.status': 'scheduled',
        // Exact-time only — never arm the 5-minute early warning
        'handover.retention.alerts.fiveMinFired': true,
        ...(timeChanged
          ? {
              'handover.retention.alerts.exactTimeFired': false,
              'handover.retention.doneAt': null,
            }
          : {}),
      },
    };
  }

  const updated = await populateCstLead(
    Lead.findByIdAndUpdate(lead._id, update, {
      new: true,
      runValidators: true,
    })
  );

  res
    .status(200)
    .json(
      new ApiResponse(
        200,
        { lead: updated },
        at === null || at === '' || at === undefined
          ? 'Retention schedule cleared'
          : 'Retention schedule saved'
      )
    );
});

/**
 * Persist retention exact-time alert flag (fires once; dismiss / OK also calls this).
 */
export const markRetentionAlert = asyncHandler(async (req, res) => {
  const { exactTimeFired } = req.body;

  if (typeof exactTimeFired !== 'boolean') {
    throw new ApiError(400, 'exactTimeFired must be a boolean');
  }

  const lead = await Lead.findOne({
    _id: req.params.id,
    stage: 'closed_sale',
    'handover.retention.at': { $ne: null },
  });

  if (!lead) {
    throw new ApiError(404, 'Retention schedule not found for this client');
  }

  if (!lead.handover.retention.alerts) {
    lead.handover.retention.alerts = {
      fiveMinFired: true,
      exactTimeFired: false,
    };
  }

  if (exactTimeFired === true) {
    lead.handover.retention.alerts.exactTimeFired = true;
  }
  // Always keep five-min skipped for retention
  lead.handover.retention.alerts.fiveMinFired = true;

  await lead.save();

  const updated = await populateCstLead(Lead.findById(lead._id));

  res
    .status(200)
    .json(new ApiResponse(200, { lead: updated }, 'Retention alert updated'));
});

/**
 * Mark retention callback done (stops future alerts for this schedule).
 */
export const markRetentionDone = asyncHandler(async (req, res) => {
  const lead = await Lead.findOne({
    _id: req.params.id,
    stage: 'closed_sale',
    'handover.retention.at': { $ne: null },
  });

  if (!lead) {
    throw new ApiError(404, 'Retention schedule not found for this client');
  }

  const now = new Date();
  const updated = await populateCstLead(
    Lead.findByIdAndUpdate(
      lead._id,
      {
        $set: {
          'handover.retention.status': 'done',
          'handover.retention.doneAt': now,
          'handover.retention.alerts.fiveMinFired': true,
          'handover.retention.alerts.exactTimeFired': true,
        },
      },
      { new: true, runValidators: true }
    )
  );

  res
    .status(200)
    .json(new ApiResponse(200, { lead: updated }, 'Retention marked done'));
});

const THIRTY_DAYS_MS = 30 * 24 * 60 * 60 * 1000;

const formatPktMonthLabel = (date) =>
  new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Karachi',
    month: 'long',
    year: 'numeric',
  }).format(date);

/**
 * CST — Mark Retention Paid for the current billing cycle.
 * Body: { amount, serviceName?, note?, paidAt? }
 * - Appends retentionHistory entry (monthLabel, serviceName, amount, paidAt, previousAmount, delta)
 * - Rolls amount into totalCollected / contract via retention history (base untouched)
 * - Advances retention.at by +30 days and re-arms the exact-time alert
 */
export const markRetentionPaid = asyncHandler(async (req, res) => {
  const amount = Number(req.body?.amount);
  if (!Number.isFinite(amount) || amount < 0) {
    throw new ApiError(400, 'amount must be a non-negative number');
  }

  const serviceNameRaw =
    typeof req.body?.serviceName === 'string'
      ? req.body.serviceName.trim()
      : typeof req.body?.product === 'string'
        ? req.body.product.trim()
        : '';
  if (!serviceNameRaw) {
    throw new ApiError(400, 'Product / Service is required');
  }

  const lead = await Lead.findOne({
    _id: req.params.id,
    stage: 'closed_sale',
    'handover.cstStatus': { $in: CST_PIPELINE_STATUSES },
  });

  if (!lead) {
    throw new ApiError(404, 'Client not found in CST handover pipeline');
  }

  if (!lead.handover) lead.handover = {};
  if (!lead.handover.retention) {
    lead.handover.retention = {
      at: null,
      status: null,
      alerts: { fiveMinFired: true, exactTimeFired: false },
      doneAt: null,
      history: [],
    };
  }

  const retention = lead.handover.retention;
  if (!Array.isArray(retention.history)) retention.history = [];

  let paidAt = req.body?.paidAt ? new Date(req.body.paidAt) : new Date();
  if (Number.isNaN(paidAt.getTime())) {
    throw new ApiError(400, 'Invalid paidAt date/time');
  }

  const history = retention.history;
  const previousAmount =
    history.length > 0
      ? Math.max(0, Number(history[history.length - 1]?.amount) || 0)
      : Math.max(
          0,
          Number(lead.paymentReceived ?? lead.paymentOffered ?? lead.salesAmount) ||
            0
        );
  const delta = amount - previousAmount;
  const note =
    typeof req.body?.note === 'string' ? req.body.note.trim() : '';

  const entry = {
    entryId: randomUUID(),
    monthLabel: formatPktMonthLabel(paidAt),
    serviceName: serviceNameRaw,
    amount,
    paidAt,
    previousAmount,
    delta,
    note: note || null,
    createdBy: req.user._id,
  };
  retention.history.push(entry);
  retention.lastPaidAt = paidAt;
  retention.lastPaidAmount = amount;

  // Advance next alert by +30 days from the later of schedule / payment
  // (keeps cadence when paid early; avoids a past next-date when overdue)
  const atMs = retention.at ? new Date(retention.at).getTime() : NaN;
  const paidMs = paidAt.getTime();
  const baseMs =
    Number.isFinite(atMs) && atMs > paidMs ? atMs : paidMs;
  const nextAt = new Date(baseMs + THIRTY_DAYS_MS);
  retention.at = nextAt;
  retention.status = 'scheduled';
  retention.doneAt = null;
  if (!retention.alerts) {
    retention.alerts = { fiveMinFired: true, exactTimeFired: false };
  } else {
    retention.alerts.fiveMinFired = true;
    retention.alerts.exactTimeFired = false;
  }

  recomputeClientTotals(lead);
  lead.markModified('handover');
  await lead.save();

  const updated = await populateCstLead(Lead.findById(lead._id));

  res.status(200).json(
    new ApiResponse(
      200,
      { lead: updated, entry },
      'Retention marked paid — next alert scheduled +30 days'
    )
  );
});

const SERVICE_SCOPE_OPTIONS = new Set([
  'seo',
  'web',
  'social_media',
  'other',
]);

/**
 * CST Client Detail — save Products / Services & Custom Scope (Section D).
 * Body: { selected: string[], otherNote?: string }
 */
export const setServiceScope = asyncHandler(async (req, res) => {
  const rawSelected = Array.isArray(req.body?.selected)
    ? req.body.selected
    : [];
  const selected = [
    ...new Set(
      rawSelected
        .map((v) => String(v || '').trim().toLowerCase())
        .filter((v) => SERVICE_SCOPE_OPTIONS.has(v))
    ),
  ];

  const includeOther = selected.includes('other');
  const otherNote = includeOther
    ? typeof req.body?.otherNote === 'string'
      ? req.body.otherNote.trim()
      : ''
    : null;

  const lead = await Lead.findOne({
    _id: req.params.id,
    stage: 'closed_sale',
    'handover.cstStatus': { $in: CST_PIPELINE_STATUSES },
  });

  if (!lead) {
    throw new ApiError(404, 'Client not found in CST handover pipeline');
  }

  const updated = await populateCstLead(
    Lead.findByIdAndUpdate(
      lead._id,
      {
        $set: {
          'handover.serviceScope.selected': selected,
          'handover.serviceScope.otherNote': otherNote || null,
        },
      },
      { new: true, runValidators: true }
    )
  );

  res
    .status(200)
    .json(
      new ApiResponse(200, { lead: updated }, 'Services & scope saved')
    );
});

const normalizeUpsellRow = (row, index) => {
  if (!row || typeof row !== 'object') return null;
  const entryId = String(row.entryId || `upsell-${index + 1}`).trim();
  if (!entryId) return null;
  const totalAmount = Math.max(0, Number(row.totalAmount) || 0);
  let paidAmount = Math.max(0, Number(row.paidAmount) || 0);
  if (paidAmount > totalAmount) paidAmount = totalAmount;

  const serviceRaw = String(row.service || '')
    .trim()
    .toLowerCase();
  const service = UPSELL_SERVICES.has(serviceRaw) ? serviceRaw : null;
  const serviceOther =
    service === 'other'
      ? String(row.serviceOther || row.title || '').trim() || null
      : null;

  const titleFromService =
    service === 'other'
      ? serviceOther || 'Other'
      : service
        ? UPSELL_SERVICE_LABEL[service] || service
        : '';

  const paymentOptionRaw = String(row.paymentOption || '')
    .trim()
    .toLowerCase();
  const paymentOption = UPSELL_PAYMENT_OPTIONS.has(paymentOptionRaw)
    ? paymentOptionRaw
    : null;

  const createdAtRaw = row.createdAt ? new Date(row.createdAt) : new Date();
  const createdAt = Number.isNaN(createdAtRaw.getTime())
    ? new Date()
    : createdAtRaw;

  let paymentEvents = Array.isArray(row.paymentEvents)
    ? row.paymentEvents
        .map((ev) => {
          const amount = Math.max(0, Number(ev?.amount) || 0);
          if (amount <= 0) return null;
          const atRaw = ev?.at ? new Date(ev.at) : createdAt;
          const at = Number.isNaN(atRaw.getTime()) ? createdAt : atRaw;
          return { amount, at };
        })
        .filter(Boolean)
    : [];

  // New row with an initial payment and no events yet — seed one.
  if (paymentEvents.length === 0 && paidAmount > 0 && !row.createdAt) {
    paymentEvents = [{ amount: paidAmount, at: createdAt }];
  }

  let paidAt = null;
  if (row.paidAt) {
    const d = new Date(row.paidAt);
    if (!Number.isNaN(d.getTime())) paidAt = d;
  } else if (paymentEvents.length > 0) {
    paidAt = paymentEvents[paymentEvents.length - 1].at;
  } else if (paidAmount > 0) {
    paidAt = createdAt;
  }

  return {
    entryId,
    title:
      typeof row.title === 'string' && row.title.trim()
        ? row.title.trim()
        : titleFromService,
    service,
    serviceOther,
    totalAmount,
    paidAmount,
    paymentOption,
    selectedCardId: row.selectedCardId
      ? String(row.selectedCardId).trim()
      : null,
    paymentReference:
      typeof row.paymentReference === 'string' && row.paymentReference.trim()
        ? row.paymentReference.trim()
        : null,
    notes:
      typeof row.notes === 'string' && row.notes.trim()
        ? row.notes.trim()
        : null,
    createdAt,
    paidAt,
    paymentEvents,
  };
};

/**
 * CST Client Detail — unified portfolio save (single request).
 * Accepts any combination of section payloads; unknown future keys can be
 * added the same way (splitPayment, keywords, monthlyReports, …).
 *
 * Body shape (all optional):
 * {
 *   activationCall?: { done: boolean },
 *   retention?: { at: ISO string | null },  // null clears; omit to leave
 *   serviceScope?: { selected: string[], otherNote?: string },
 *   upsellLedger?: Array<{ entryId, title, totalAmount, paidAmount, … }>,
 *   portfolioKeywords?: Array<{ keywordId, text, note? }>,
 *   changeRequests?: Array<{ requestId, category, description, status? }>,
 *   profileContext?: { …agent/closer/CST tier fields… }
 * }
 */
export const saveClientPortfolio = asyncHandler(async (req, res) => {
  const {
    activationCall,
    retention,
    serviceScope,
    upsellLedger,
    portfolioKeywords,
    changeRequests,
    profileContext,
  } = req.body || {};

  const lead = await Lead.findOne({
    _id: req.params.id,
    stage: 'closed_sale',
    'handover.cstStatus': { $in: CST_PIPELINE_STATUSES },
  });

  if (!lead) {
    throw new ApiError(404, 'Client not found in CST handover pipeline');
  }

  const $set = {};
  const $unset = {};
  const now = new Date();

  // Section A — Activation Call
  if (activationCall && typeof activationCall.done === 'boolean') {
    const done = activationCall.done;
    $set['handover.activationCall.done'] = done;
    if (done) {
      const alreadyDone = Boolean(lead.handover?.activationCall?.done);
      const existingAt = lead.handover?.activationCall?.at;
      $set['handover.activationCall.at'] =
        alreadyDone && existingAt ? existingAt : now;
    } else {
      $set['handover.activationCall.at'] = null;
    }
  }

  // Section C — Retention (null clears; omit key to leave unchanged)
  if (retention && Object.prototype.hasOwnProperty.call(retention, 'at')) {
    if (retention.at === null || retention.at === '') {
      $set['handover.retention.at'] = null;
      $set['handover.retention.alerts.fiveMinFired'] = true;
      $set['handover.retention.alerts.exactTimeFired'] = true;
      $set['handover.retention.doneAt'] = null;
      $unset['handover.retention.status'] = 1;
    } else {
      const when = new Date(retention.at);
      if (Number.isNaN(when.getTime())) {
        throw new ApiError(400, 'Invalid retention date/time');
      }
      const prevMs = lead.handover?.retention?.at
        ? new Date(lead.handover.retention.at).getTime()
        : null;
      const nextMs = when.getTime();
      const timeChanged = prevMs !== nextMs;
      $set['handover.retention.at'] = when;
      $set['handover.retention.status'] = 'scheduled';
      // Exact-time only — skip 5-min warning
      $set['handover.retention.alerts.fiveMinFired'] = true;
      // Re-arm ring only when the PKT schedule actually changes (or first arm)
      if (timeChanged) {
        $set['handover.retention.alerts.exactTimeFired'] = false;
        $set['handover.retention.doneAt'] = null;
      }
    }
  }

  // Section D — Products / Services & Custom Scope
  if (serviceScope && typeof serviceScope === 'object') {
    const rawSelected = Array.isArray(serviceScope.selected)
      ? serviceScope.selected
      : [];
    const selected = [
      ...new Set(
        rawSelected
          .map((v) => String(v || '').trim().toLowerCase())
          .filter((v) => SERVICE_SCOPE_OPTIONS.has(v))
      ),
    ];
    const includeOther = selected.includes('other');
    const otherNote = includeOther
      ? typeof serviceScope.otherNote === 'string'
        ? serviceScope.otherNote.trim()
        : ''
      : null;
    $set['handover.serviceScope.selected'] = selected;
    $set['handover.serviceScope.otherNote'] = otherNote || null;
  }

  // Section E — Upselling & Split Payment Ledger (never overwrites base payment fields)
  if (Array.isArray(upsellLedger)) {
    const normalized = upsellLedger
      .map((row, index) => normalizeUpsellRow(row, index))
      .filter(Boolean);
    $set['handover.upsellLedger'] = normalized;
  }

  // Section F — Keywords (shared CST/Tech live portfolio)
  if (Array.isArray(portfolioKeywords)) {
    $set['handover.portfolioKeywords'] = normalizeKeywords(portfolioKeywords);
  }

  // Section F — Change request log
  if (Array.isArray(changeRequests)) {
    $set['handover.changeRequests'] = normalizeChangeRequests(
      changeRequests,
      req.user._id
    );
  }

  // Full Agent / Closer / CST context — never wipe omitted keys; only set provided paths
  if (profileContext && typeof profileContext === 'object') {
    const strOrNull = (v) => {
      if (v === undefined) return undefined;
      if (v === null) return null;
      const s = String(v).trim();
      return s === '' ? null : s;
    };

    const topLevelStrings = [
      'clientName',
      'businessName',
      'personalPhone',
      'businessPhone',
      'businessEmail',
      'personalEmail',
      'websiteLink',
      'yelpLink',
      'gmbLink',
      'socialLinks',
      'serviceAreas',
      'servicesOffered',
      'niche',
      'locationAddress',
      'leadSource',
      'notes',
    ];
    for (const key of topLevelStrings) {
      if (!Object.prototype.hasOwnProperty.call(profileContext, key)) continue;
      const next = strOrNull(profileContext[key]);
      if (next === undefined) continue;
      if (key === 'businessName') {
        if (!next) {
          throw new ApiError(400, `${key} cannot be empty`);
        }
      }
      $set[key] = next;
    }

    if (
      Object.prototype.hasOwnProperty.call(profileContext, 'personalPhone') ||
      Object.prototype.hasOwnProperty.call(profileContext, 'businessPhone')
    ) {
      const nextPersonal = Object.prototype.hasOwnProperty.call(
        $set,
        'personalPhone'
      )
        ? $set.personalPhone
        : lead.personalPhone;
      const nextBusiness = Object.prototype.hasOwnProperty.call(
        $set,
        'businessPhone'
      )
        ? $set.businessPhone
        : lead.businessPhone;
      const derived =
        strOrNull(nextBusiness) || strOrNull(nextPersonal) || null;
      if (!derived) {
        throw new ApiError(
          400,
          'At least one of businessPhone or personalPhone is required'
        );
      }
    }

    const parsePaymentNumber = (raw, fieldName, { allowNull = false } = {}) => {
      if (raw === '' || raw === null) {
        if (allowNull) return null;
        throw new ApiError(400, `${fieldName} is required`);
      }
      const n = Number(raw);
      if (Number.isNaN(n) || n < 0) {
        throw new ApiError(400, `${fieldName} must be a non-negative number`);
      }
      return n;
    };

    if (Object.prototype.hasOwnProperty.call(profileContext, 'paymentOffered')) {
      $set.paymentOffered = parsePaymentNumber(
        profileContext.paymentOffered,
        'paymentOffered'
      );
    }
    if (Object.prototype.hasOwnProperty.call(profileContext, 'paymentReceived')) {
      $set.paymentReceived = parsePaymentNumber(
        profileContext.paymentReceived,
        'paymentReceived'
      );
    }
    if (
      Object.prototype.hasOwnProperty.call($set, 'paymentOffered') ||
      Object.prototype.hasOwnProperty.call($set, 'paymentReceived')
    ) {
      const offered = Math.max(
        0,
        Number(
          Object.prototype.hasOwnProperty.call($set, 'paymentOffered')
            ? $set.paymentOffered
            : lead.paymentOffered
        ) || 0
      );
      const received = Math.max(
        0,
        Number(
          Object.prototype.hasOwnProperty.call($set, 'paymentReceived')
            ? $set.paymentReceived
            : lead.paymentReceived
        ) || 0
      );
      $set.paymentOffered = offered;
      $set.paymentReceived = received;
      $set.paymentPending = Math.max(0, offered - received);
    }

    if (Object.prototype.hasOwnProperty.call(profileContext, 'closedAt')) {
      const raw = profileContext.closedAt;
      if (raw === null || raw === '') {
        $set.closedAt = null;
      } else {
        const d = new Date(raw);
        if (Number.isNaN(d.getTime())) {
          throw new ApiError(400, 'Invalid closedAt date');
        }
        $set.closedAt = d;
      }
    }

    if (profileContext.payment && typeof profileContext.payment === 'object') {
      const p = profileContext.payment;
      if (Object.prototype.hasOwnProperty.call(p, 'method')) {
        const method = p.method === '' || p.method == null ? null : String(p.method);
        if (
          method != null &&
          !['via_card', 'other'].includes(method)
        ) {
          throw new ApiError(400, 'Invalid payment method');
        }
        $set['payment.method'] = method;
        if (method !== 'via_card') {
          $set['payment.linkUrl'] = null;
        }
      }
      if (Object.prototype.hasOwnProperty.call(p, 'cardLast4')) {
        $set['payment.cardLast4'] = strOrNull(p.cardLast4) ?? null;
      }
      if (Object.prototype.hasOwnProperty.call(p, 'cardNumber')) {
        const digits = String(p.cardNumber || '').replace(/\D/g, '');
        $set['payment.cardNumber'] = digits.length >= 12 ? digits : null;
      }
      if (
        Object.prototype.hasOwnProperty.call(p, 'cvc') ||
        Object.prototype.hasOwnProperty.call(p, 'cvv')
      ) {
        const cvc = String(p.cvc || p.cvv || '').replace(/\D/g, '');
        $set['payment.cvc'] = cvc.length >= 3 ? cvc : null;
      }
      if (Object.prototype.hasOwnProperty.call(p, 'cardBrand')) {
        $set['payment.cardBrand'] = strOrNull(p.cardBrand) ?? null;
      }
      if (Object.prototype.hasOwnProperty.call(p, 'otherDetails')) {
        $set['payment.otherDetails'] = strOrNull(p.otherDetails) ?? null;
      }
    }

    if (Object.prototype.hasOwnProperty.call(profileContext, 'documentSigned')) {
      const ds = profileContext.documentSigned;
      if (ds === '' || ds === null || ds === 'unknown') {
        $set['handover.documentSigned'] = null;
      } else if (ds === true || ds === 'true' || ds === 'yes') {
        $set['handover.documentSigned'] = true;
      } else if (ds === false || ds === 'false' || ds === 'no') {
        $set['handover.documentSigned'] = false;
      }
    }

    if (Object.prototype.hasOwnProperty.call(profileContext, 'upscaleNotes')) {
      $set['handover.upscaleNotes'] =
        strOrNull(profileContext.upscaleNotes) ?? null;
    }
    if (Object.prototype.hasOwnProperty.call(profileContext, 'onboardingNotes')) {
      $set['handover.onboardingNotes'] =
        strOrNull(profileContext.onboardingNotes) ?? null;
    }
  }

  // Recompute cumulative totals after base payment and/or upsell ledger updates
  if (
    Array.isArray(upsellLedger) ||
    Object.prototype.hasOwnProperty.call($set, 'paymentOffered') ||
    Object.prototype.hasOwnProperty.call($set, 'paymentReceived')
  ) {
    const baseOffered = Math.max(
      0,
      Number(
        Object.prototype.hasOwnProperty.call($set, 'paymentOffered')
          ? $set.paymentOffered
          : lead.paymentOffered ?? lead.salesAmount
      ) || 0
    );
    const baseReceived = Math.max(
      0,
      Number(
        Object.prototype.hasOwnProperty.call($set, 'paymentReceived')
          ? $set.paymentReceived
          : lead.paymentReceived
      ) || 0
    );
    const ledgerRows = Array.isArray(upsellLedger)
      ? $set['handover.upsellLedger'] || []
      : Array.isArray(lead.handover?.upsellLedger)
        ? lead.handover.upsellLedger
        : [];
    let upsellTotal = 0;
    let upsellPaid = 0;
    for (const row of ledgerRows) {
      upsellTotal += Math.max(0, Number(row?.totalAmount) || 0);
      upsellPaid += Math.max(0, Number(row?.paidAmount) || 0);
    }
    $set['handover.totalCollectedAmount'] = baseReceived + upsellPaid;
    $set['handover.totalContractValue'] = baseOffered + upsellTotal;
  }

  if (Object.keys($set).length === 0 && Object.keys($unset).length === 0) {
    throw new ApiError(400, 'No portfolio fields provided to save');
  }

  const update = { $set };
  if (Object.keys($unset).length > 0) update.$unset = $unset;

  const updated = await populateCstLead(
    Lead.findByIdAndUpdate(lead._id, update, {
      new: true,
      runValidators: true,
    })
  );

  res
    .status(200)
    .json(new ApiResponse(200, { lead: updated }, 'Client details saved'));
});

const recomputeClientTotals = (lead) => {
  const baseOffered = Math.max(
    0,
    Number(lead.paymentOffered ?? lead.salesAmount) || 0
  );
  const baseReceived = Math.max(0, Number(lead.paymentReceived) || 0);
  lead.paymentOffered = baseOffered;
  lead.paymentReceived = baseReceived;
  lead.paymentPending = Math.max(0, baseOffered - baseReceived);

  const ledger = Array.isArray(lead.handover?.upsellLedger)
    ? lead.handover.upsellLedger
    : [];
  let upsellTotal = 0;
  let upsellPaid = 0;
  for (const row of ledger) {
    const total = Math.max(0, Number(row?.totalAmount) || 0);
    let paid = Math.max(0, Number(row?.paidAmount) || 0);
    if (paid > total) paid = total;
    row.totalAmount = total;
    row.paidAmount = paid;
    upsellTotal += total;
    upsellPaid += paid;
  }

  const upscale = lead.handover?.upscale;
  if (upscale?.enabled) {
    const offered = Math.max(0, Number(upscale.offered ?? upscale.price) || 0);
    let received = Math.max(0, Number(upscale.received) || 0);
    if (received > offered) received = offered;
    const pending = Math.max(0, offered - received);
    upscale.offered = offered;
    upscale.price = offered;
    upscale.received = received;
    upscale.pending = pending;

    const title = String(upscale.itemName || '').trim().toLowerCase();
    const mirrored = ledger.some((r) => {
      const sameTitle =
        String(r.title || '')
          .trim()
          .toLowerCase() === title;
      const sameTotal = Math.abs((Number(r.totalAmount) || 0) - offered) < 0.009;
      return sameTitle && sameTotal;
    });
    if (!mirrored) {
      upsellTotal += offered;
      upsellPaid += received;
    }
  }

  // Retention recurring payments live in history — never touch paymentReceived
  let retentionPaid = 0;
  const history = Array.isArray(lead.handover?.retention?.history)
    ? lead.handover.retention.history
    : [];
  for (const row of history) {
    retentionPaid += Math.max(0, Number(row?.amount) || 0);
  }

  if (!lead.handover) lead.handover = {};
  lead.handover.totalCollectedAmount =
    baseReceived + upsellPaid + retentionPaid;
  lead.handover.totalContractValue =
    baseOffered + upsellTotal + retentionPaid;
};

/**
 * CST — update Document Sign Yes/No + optional signed file upload.
 * multipart: documentSigned (yes|no|true|false), signedDocument (file)
 */
export const updateClientSignedDocument = asyncHandler(async (req, res) => {
  const lead = await Lead.findOne({
    _id: req.params.id,
    stage: 'closed_sale',
    'handover.cstStatus': { $in: CST_PIPELINE_STATUSES },
  });
  if (!lead) {
    throw new ApiError(404, 'Client not found in CST handover pipeline');
  }

  const raw = String(req.body?.documentSigned ?? '').trim().toLowerCase();
  let documentSigned = null;
  if (['yes', 'true', '1'].includes(raw)) documentSigned = true;
  else if (['no', 'false', '0'].includes(raw)) documentSigned = false;
  else {
    throw new ApiError(400, 'documentSigned must be Yes or No');
  }

  if (!lead.handover) lead.handover = {};
  lead.handover.documentSigned = documentSigned;

  if (documentSigned) {
    if (req.file) {
      lead.handover.signedDocument = {
        originalName: req.file.originalname,
        storedFilename: req.file.filename,
        mimeType: req.file.mimetype,
        sizeBytes: req.file.size,
        relativePath: path
          .join('uploads', 'cst-handover', String(lead._id), req.file.filename)
          .replace(/\\/g, '/'),
      };
    } else if (!lead.handover.signedDocument?.storedFilename) {
      throw new ApiError(
        400,
        'Upload a signed document (.pdf, .docx, .jpg, .png) when Document Sign is Yes'
      );
    }
  } else {
    lead.handover.signedDocument = undefined;
  }

  await lead.save();
  const updated = await populateCstLead(Lead.findById(lead._id));
  res
    .status(200)
    .json(new ApiResponse(200, { lead: updated }, 'Document Sign updated'));
});

/**
 * CST / Admin — download the signed handover document.
 */
export const serveClientSignedDocument = asyncHandler(async (req, res) => {
  const lead = await Lead.findById(req.params.id).select(
    'handover.signedDocument handover.documentSigned'
  );
  if (!lead) throw new ApiError(404, 'Client not found');

  const file = lead.handover?.signedDocument;
  if (!file?.storedFilename) {
    throw new ApiError(404, 'No signed document on file');
  }

  const abs = path.join(
    process.cwd(),
    'uploads',
    'cst-handover',
    String(req.params.id),
    file.storedFilename
  );
  if (!fs.existsSync(abs)) {
    throw new ApiError(404, 'Signed document file missing on disk');
  }

  res.setHeader('Content-Type', file.mimeType || 'application/octet-stream');
  res.setHeader(
    'Content-Disposition',
    `inline; filename="${encodeURIComponent(
      file.originalName || file.storedFilename
    )}"`
  );
  fs.createReadStream(abs).pipe(res);
});

/**
 * CST — update Base / Upsell pending balances.
 * Body: { basePending?: number, upsells?: [{ entryId, pending }], totalPending?: number }
 * Collected is recalculated as Offered - Pending and persisted.
 */
export const updateClientBalances = asyncHandler(async (req, res) => {
  const lead = await Lead.findOne({
    _id: req.params.id,
    stage: 'closed_sale',
    'handover.cstStatus': { $in: CST_PIPELINE_STATUSES },
  });
  if (!lead) {
    throw new ApiError(404, 'Client not found in CST handover pipeline');
  }
  if (!lead.handover) lead.handover = {};

  const body = req.body || {};
  const hasBase = Object.prototype.hasOwnProperty.call(body, 'basePending');
  const hasTotal = Object.prototype.hasOwnProperty.call(body, 'totalPending');
  const upsells = Array.isArray(body.upsells) ? body.upsells : null;

  if (!hasBase && !hasTotal && !upsells) {
    throw new ApiError(400, 'Provide basePending, totalPending, and/or upsells');
  }

  const parsePending = (raw, label, max) => {
    const n = Number(raw);
    if (!Number.isFinite(n) || n < 0) {
      throw new ApiError(400, `${label} must be a non-negative number`);
    }
    if (n > max + 0.009) {
      throw new ApiError(400, `${label} cannot exceed ${max}`);
    }
    return Math.min(max, Math.max(0, n));
  };

  const applyBasePending = (pendingRaw) => {
    const offered = Math.max(
      0,
      Number(lead.paymentOffered ?? lead.salesAmount) || 0
    );
    const pending = parsePending(pendingRaw, 'Base Pending', offered);
    lead.paymentOffered = offered;
    lead.paymentReceived = Math.max(0, offered - pending);
    lead.paymentPending = pending;
  };

  const applyUpsellPending = (entryId, pendingRaw) => {
    const id = String(entryId || '').trim();
    if (!id) throw new ApiError(400, 'Upsell entryId is required');

    const upscale = lead.handover?.upscale;
    const isHandoverSynthetic = id === 'handover-upscale';
    let ledger = Array.isArray(lead.handover.upsellLedger)
      ? lead.handover.upsellLedger
      : [];

    if (isHandoverSynthetic || (upscale?.enabled && id === 'handover-upscale')) {
      if (!upscale?.enabled) {
        throw new ApiError(404, 'Handover upsell not found');
      }
      const offered = Math.max(0, Number(upscale.offered ?? upscale.price) || 0);
      const pending = parsePending(pendingRaw, 'Upsell Pending', offered);
      const received = Math.max(0, offered - pending);
      upscale.offered = offered;
      upscale.price = offered;
      upscale.received = received;
      upscale.pending = pending;

      const title = String(upscale.itemName || '').trim().toLowerCase();
      const matchIdx = ledger.findIndex((r) => {
        const sameTitle =
          String(r.title || '')
            .trim()
            .toLowerCase() === title;
        const sameTotal =
          Math.abs((Number(r.totalAmount) || 0) - offered) < 0.009;
        return sameTitle && sameTotal;
      });
      if (matchIdx >= 0) {
        const oldPaid = Math.max(0, Number(ledger[matchIdx].paidAmount) || 0);
        const delta = received - oldPaid;
        ledger[matchIdx].totalAmount = offered;
        ledger[matchIdx].paidAmount = received;
        if (delta > 0.009) {
          if (!Array.isArray(ledger[matchIdx].paymentEvents)) {
            ledger[matchIdx].paymentEvents = [];
          }
          if (
            ledger[matchIdx].paymentEvents.length === 0 &&
            oldPaid > 0.009
          ) {
            ledger[matchIdx].paymentEvents.push({
              amount: oldPaid,
              at:
                ledger[matchIdx].paidAt ||
                ledger[matchIdx].createdAt ||
                new Date(),
            });
          }
          const now = new Date();
          ledger[matchIdx].paymentEvents.push({ amount: delta, at: now });
          ledger[matchIdx].paidAt = now;
        }
      }
      lead.handover.upsellLedger = ledger;
      return;
    }

    const idx = ledger.findIndex((r) => String(r.entryId) === id);
    if (idx < 0) throw new ApiError(404, 'Upsell row not found');
    const total = Math.max(0, Number(ledger[idx].totalAmount) || 0);
    const pending = parsePending(pendingRaw, 'Upsell Pending', total);
    const oldPaid = Math.max(0, Number(ledger[idx].paidAmount) || 0);
    const newPaid = Math.max(0, total - pending);
    const delta = newPaid - oldPaid;
    ledger[idx].paidAmount = newPaid;
    if (delta > 0.009) {
      if (!Array.isArray(ledger[idx].paymentEvents)) {
        ledger[idx].paymentEvents = [];
      }
      if (ledger[idx].paymentEvents.length === 0 && oldPaid > 0.009) {
        ledger[idx].paymentEvents.push({
          amount: oldPaid,
          at: ledger[idx].paidAt || ledger[idx].createdAt || new Date(),
        });
      }
      const now = new Date();
      ledger[idx].paymentEvents.push({ amount: delta, at: now });
      ledger[idx].paidAt = now;
    }
    lead.handover.upsellLedger = ledger;

    // Keep mirrored handover upscale in sync when titles/totals match
    if (upscale?.enabled) {
      const offered = Math.max(0, Number(upscale.offered ?? upscale.price) || 0);
      const title = String(upscale.itemName || '').trim().toLowerCase();
      const rowTitle = String(ledger[idx].title || '')
        .trim()
        .toLowerCase();
      if (
        title &&
        title === rowTitle &&
        Math.abs(offered - total) < 0.009
      ) {
        upscale.received = ledger[idx].paidAmount;
        upscale.pending = pending;
      }
    }
  };

  if (hasBase) {
    applyBasePending(body.basePending);
  }

  if (upsells) {
    for (const row of upsells) {
      applyUpsellPending(row?.entryId, row?.pending);
    }
  }

  if (hasTotal) {
    // Apply remaining delta after explicit base/upsell updates by redistributing
    // across unpaid buckets (base first, then ledger / handover upsell).
    recomputeClientTotals(lead);
    const contract = Math.max(
      0,
      Number(lead.handover?.totalContractValue) || 0
    );
    const targetPending = parsePending(body.totalPending, 'Pending Amount', contract);
    const currentPending = Math.max(
      0,
      contract - (Number(lead.handover?.totalCollectedAmount) || 0)
    );

    const buckets = [];
    const baseOffered = Math.max(
      0,
      Number(lead.paymentOffered ?? lead.salesAmount) || 0
    );
    buckets.push({
      getPending: () => Math.max(0, baseOffered - (Number(lead.paymentReceived) || 0)),
      getOffered: () => baseOffered,
      setReceived: (received) => {
        lead.paymentReceived = received;
        lead.paymentPending = Math.max(0, baseOffered - received);
      },
    });

    const ledger = Array.isArray(lead.handover.upsellLedger)
      ? lead.handover.upsellLedger
      : [];
    for (const row of ledger) {
      const offered = Math.max(0, Number(row.totalAmount) || 0);
      buckets.push({
        getPending: () => Math.max(0, offered - (Number(row.paidAmount) || 0)),
        getOffered: () => offered,
        setReceived: (received) => {
          row.paidAmount = received;
        },
      });
    }

    const upscale = lead.handover?.upscale;
    if (upscale?.enabled) {
      const offered = Math.max(0, Number(upscale.offered ?? upscale.price) || 0);
      const title = String(upscale.itemName || '').trim().toLowerCase();
      const mirrored = ledger.some((r) => {
        const sameTitle =
          String(r.title || '')
            .trim()
            .toLowerCase() === title;
        const sameTotal = Math.abs((Number(r.totalAmount) || 0) - offered) < 0.009;
        return sameTitle && sameTotal;
      });
      if (!mirrored) {
        buckets.push({
          getPending: () => Math.max(0, offered - (Number(upscale.received) || 0)),
          getOffered: () => offered,
          setReceived: (received) => {
            upscale.received = received;
            upscale.pending = Math.max(0, offered - received);
          },
        });
      }
    }

    let remainingPay = currentPending - targetPending;
    if (remainingPay > 0) {
      for (const b of buckets) {
        if (remainingPay < 0.009) break;
        const pendingNow = b.getPending();
        const take = Math.min(pendingNow, remainingPay);
        const offered = b.getOffered();
        const receivedNow = offered - pendingNow;
        b.setReceived(receivedNow + take);
        remainingPay -= take;
      }
    } else if (remainingPay < 0) {
      let need = -remainingPay;
      for (let i = buckets.length - 1; i >= 0; i -= 1) {
        if (need < 0.009) break;
        const b = buckets[i];
        const pendingNow = b.getPending();
        const offered = b.getOffered();
        const receivedNow = offered - pendingNow;
        const give = Math.min(receivedNow, need);
        b.setReceived(receivedNow - give);
        need -= give;
      }
    }
  }

  recomputeClientTotals(lead);
  await lead.save();

  const updated = await populateCstLead(Lead.findById(lead._id));
  res
    .status(200)
    .json(new ApiResponse(200, { lead: updated }, 'Balances updated'));
});

/**
 * CST — append one upsell ledger row (+ optional new saved card).
 * Body JSON: service, serviceOther?, totalAmount, paidAmount, paymentOption,
 * selectedCardId?, paymentReference?, notes?, newCard?
 */
export const addClientUpsell = asyncHandler(async (req, res) => {
  const lead = await Lead.findOne({
    _id: req.params.id,
    stage: 'closed_sale',
    'handover.cstStatus': { $in: CST_PIPELINE_STATUSES },
  });

  if (!lead) {
    throw new ApiError(404, 'Client not found in CST handover pipeline');
  }

  // Ensure base-deal / legacy cards are in the vault before Old Card selection
  syncLegacyCardsIntoVault(lead);

  const service = String(req.body?.service || '')
    .trim()
    .toLowerCase();
  if (!UPSELL_SERVICES.has(service)) {
    throw new ApiError(
      400,
      'Services / Product must be SEO, Web, Citation Pages, or Other'
    );
  }

  const serviceOther =
    service === 'other'
      ? String(req.body?.serviceOther || '').trim()
      : '';
  if (service === 'other' && !serviceOther) {
    throw new ApiError(400, 'Specify the Other service / product');
  }

  const totalAmount = Number(req.body?.totalAmount);
  const paidAmountRaw = Number(req.body?.paidAmount);
  if (!Number.isFinite(totalAmount) || totalAmount < 0) {
    throw new ApiError(400, 'Total is required and must be a non-negative number');
  }
  if (!Number.isFinite(paidAmountRaw) || paidAmountRaw < 0) {
    throw new ApiError(400, 'Paid is required and must be a non-negative number');
  }
  let paidAmount = paidAmountRaw;
  if (paidAmount > totalAmount) paidAmount = totalAmount;

  const paymentOption = String(req.body?.paymentOption || '')
    .trim()
    .toLowerCase();
  if (!UPSELL_PAYMENT_OPTIONS.has(paymentOption)) {
    throw new ApiError(
      400,
      'Payment Option must be New Card, Old Card, Link, or Others'
    );
  }

  let selectedCardId = req.body?.selectedCardId
    ? String(req.body.selectedCardId).trim()
    : null;
  let paymentReference =
    typeof req.body?.paymentReference === 'string'
      ? req.body.paymentReference.trim()
      : '';

  if (paymentOption === 'old_card') {
    const cards = Array.isArray(lead.savedCards) ? lead.savedCards : [];
    if (!selectedCardId || !cards.some((c) => String(c.cardId) === selectedCardId)) {
      throw new ApiError(400, 'Select a saved card for Old Card payment');
    }
  } else if (paymentOption === 'new_card') {
    const newCard = req.body?.newCard || {};
    const digits = String(newCard.cardNumber || '').replace(/\D/g, '');
    const last4 = digits.slice(-4);
    if (digits.length < 13 || last4.length !== 4) {
      throw new ApiError(400, 'Enter a valid Card Number');
    }
    const expiry = String(newCard.expiry || '').trim();
    if (!/^\d{2}\/\d{2}$/.test(expiry)) {
      throw new ApiError(400, 'Expiry must be MM/YY');
    }
    const cvc = String(newCard.cvc || '').replace(/\D/g, '');
    if (cvc.length < 3) {
      throw new ApiError(400, 'CVC is required');
    }
    const nameOnCard = String(newCard.nameOnCard || '').trim();
    const billingZipCode = String(newCard.billingZipCode || '').trim();
    if (!nameOnCard || !billingZipCode) {
      throw new ApiError(400, 'Name on Card and Billing Zip Code are required');
    }

    const entry = buildSavedCardEntry({
      cardLast4: last4,
      cardNumber: digits,
      cvc,
      cardBrand: newCard.cardBrand || null,
      expiry,
      nameOnCard,
      billingZipCode,
      source: 'cst_upsell',
      cvcCollected: true,
    });
    appendSavedCard(lead, entry);
    selectedCardId = entry.cardId;
  } else if (!paymentReference) {
    throw new ApiError(400, 'Payment reference / details are required');
  }

  const notes =
    typeof req.body?.notes === 'string' ? req.body.notes.trim() : '';

  const row = normalizeUpsellRow(
    {
      entryId: randomUUID(),
      service,
      serviceOther,
      title:
        service === 'other'
          ? serviceOther
          : UPSELL_SERVICE_LABEL[service] || service,
      totalAmount,
      paidAmount,
      paymentOption,
      selectedCardId,
      paymentReference: paymentReference || null,
      notes: notes || null,
    },
    0
  );

  if (!lead.handover) lead.handover = {};
  if (!Array.isArray(lead.handover.upsellLedger)) {
    lead.handover.upsellLedger = [];
  }
  lead.handover.upsellLedger.push(row);

  const baseOffered = Math.max(
    0,
    Number(lead.paymentOffered ?? lead.salesAmount) || 0
  );
  const baseReceived = Math.max(0, Number(lead.paymentReceived) || 0);
  let upsellTotal = 0;
  let upsellPaid = 0;
  for (const r of lead.handover.upsellLedger) {
    upsellTotal += Math.max(0, Number(r?.totalAmount) || 0);
    upsellPaid += Math.max(0, Number(r?.paidAmount) || 0);
  }
  lead.handover.totalCollectedAmount = baseReceived + upsellPaid;
  lead.handover.totalContractValue = baseOffered + upsellTotal;

  await lead.save();

  const updated = await populateCstLead(Lead.findById(lead._id));

  res
    .status(200)
    .json(new ApiResponse(200, { lead: updated }, 'Upsell added'));
});

/**
 * CST Manager / Tech Team — shared client comment thread
 * (@mentions between CST↔Tech + file attachments).
 * multipart: body (text), mentions (JSON array of userIds), files[]
 */
export const addClientComment = asyncHandler(async (req, res) => {
  const role = req.user.role;
  if (
    role !== 'cst_manager' &&
    role !== 'tech_team' &&
    role !== 'tech_head' &&
    role !== 'super_admin'
  ) {
    throw new ApiError(
      403,
      'Only CST Manager, Tech Head, and Tech Team can post comments'
    );
  }

  const lead = await Lead.findOne({
    _id: req.params.id,
    stage: 'closed_sale',
    'handover.cstStatus': { $in: CST_PIPELINE_STATUSES },
  });

  if (!lead) {
    throw new ApiError(404, 'Client not found in CST handover pipeline');
  }

  if (role === 'tech_team' && !isUserAssignedTech(lead, req.user._id)) {
    throw new ApiError(
      403,
      'You can only comment on clients assigned to you'
    );
  }

  const body = String(req.body?.body || '').trim();
  if (!body) {
    throw new ApiError(400, 'Comment text is required');
  }

  let mentionIds = [];
  try {
    const raw = req.body?.mentions;
    const parsed =
      typeof raw === 'string' ? JSON.parse(raw || '[]') : raw;
    if (Array.isArray(parsed)) {
      mentionIds = [
        ...new Set(
          parsed
            .map((id) => String(id || '').trim())
            .filter(Boolean)
        ),
      ];
    }
  } catch {
    throw new ApiError(400, 'Invalid mentions payload');
  }

  // Strict @mention allowlists by author role.
  const allowedMentionRoles =
    role === 'cst_manager'
      ? ['tech_head']
      : role === 'tech_team'
        ? ['tech_head']
        : ['cst_manager', 'tech_team', 'tech_head'];

  const mentionUsers =
    mentionIds.length > 0
      ? await User.find({
          _id: { $in: mentionIds },
          status: 'approved',
          role: { $in: allowedMentionRoles },
        }).select('fullName username role jd')
      : [];

  if (mentionIds.length > 0 && mentionUsers.length !== mentionIds.length) {
    if (role === 'cst_manager') {
      throw new ApiError(
        400,
        'CST Manager can only @mention Tech Head on client comments'
      );
    }
    if (role === 'tech_team') {
      throw new ApiError(
        400,
        'Tech Team can only @mention Tech Head on client comments'
      );
    }
    throw new ApiError(400, 'One or more @mentions are not allowed');
  }

  const mentions = mentionUsers.map((u) => ({
    userId: u._id,
    fullName: u.fullName || null,
    username: u.username || null,
    role: u.role || null,
  }));

  const files = Array.isArray(req.files) ? req.files : [];
  const attachments = files.map((file) => ({
    originalName: file.originalname || null,
    storedFilename: file.filename,
    mimeType: file.mimetype || null,
    sizeBytes: file.size || null,
    relativePath: path
      .join('uploads', 'client-comments', String(req.params.id), file.filename)
      .replace(/\\/g, '/'),
  }));

  // Unified project thread — every linked role sees the same Comments section.
  const visibility = 'both';

  if (!lead.handover) lead.handover = {};

  // Tech Head @mention of Tech Team grants project access so the deep link works.
  // Does not downgrade live statuses — only elevates onboarded → assigned when needed.
  let assignedViaMention = false;
  if (role === 'tech_head' || role === 'super_admin') {
    for (const u of mentionUsers) {
      if (u.role !== 'tech_team') continue;
      if (isUserAssignedTech(lead, u._id)) continue;
      if (!Array.isArray(lead.handover.assignedTechIds)) {
        lead.handover.assignedTechIds = [];
      }
      lead.handover.assignedTechIds.push(u._id);
      if (!lead.handover.assignedTechId) {
        lead.handover.assignedTechId = u._id;
      }
      if (!lead.handover.assignedAt) {
        lead.handover.assignedAt = new Date();
      }
      if (
        !lead.handover.techStatus ||
        lead.handover.techStatus === 'onboarded' ||
        lead.handover.cstStatus === 'onboarded'
      ) {
        lead.handover.techStatus = 'assigned';
        if (lead.handover.cstStatus === 'onboarded') {
          lead.handover.cstStatus = 'assigned';
        }
      }
      assignedViaMention = true;
    }
  }

  const comment = {
    commentId: randomUUID(),
    body,
    visibility,
    mentions,
    attachments,
    createdAt: new Date(),
    createdBy: req.user._id,
  };

  if (!Array.isArray(lead.handover.comments)) {
    lead.handover.comments = [];
  }
  lead.handover.comments.push(comment);

  // Author has read their own thread through the latest comment
  if (!Array.isArray(lead.handover.commentReads)) {
    lead.handover.commentReads = [];
  }
  const authorReadIdx = lead.handover.commentReads.findIndex(
    (r) => String(r.userId) === String(req.user._id)
  );
  if (authorReadIdx >= 0) {
    lead.handover.commentReads[authorReadIdx].lastReadAt = comment.createdAt;
  } else {
    lead.handover.commentReads.push({
      userId: req.user._id,
      lastReadAt: comment.createdAt,
    });
  }

  await lead.save();

  if (assignedViaMention) {
    await emitTechProjectSync(User, lead, {
      reason: 'comment-mention-assign',
      actorId: req.user._id,
      alsoNotifyUserIds: mentionUsers
        .filter((u) => u.role === 'tech_team')
        .map((u) => String(u._id)),
    });
  }

  const businessName = lead.businessName || 'Client';
  const authorName =
    req.user.fullName ||
    req.user.username ||
    (role === 'tech_team'
      ? 'Tech Team'
      : role === 'tech_head'
        ? 'Tech Head'
        : 'CST Manager');
  const authorRole = role === 'super_admin' ? 'cst_manager' : role;
  const bodyPreview = body.slice(0, 140);
  const payloadBase = {
    leadId: String(lead._id),
    commentId: comment.commentId,
    businessName,
    authorName,
    authorRole,
    bodyPreview,
    at: comment.createdAt,
  };

  // Notify everyone linked to the project (even without @mention).
  const recipientIds = new Set();
  for (const m of mentions) {
    if (String(m.userId) !== String(req.user._id)) {
      recipientIds.add(String(m.userId));
    }
  }

  const [techHeads, cstManagers] = await Promise.all([
    User.find({ role: 'tech_head', status: 'approved' }).select('_id'),
    User.find({ role: 'cst_manager', status: 'approved' }).select('_id'),
  ]);
  for (const u of techHeads) {
    if (String(u._id) !== String(req.user._id)) {
      recipientIds.add(String(u._id));
    }
  }
  for (const u of cstManagers) {
    if (String(u._id) !== String(req.user._id)) {
      recipientIds.add(String(u._id));
    }
  }

  const assignedIds = getAssignedTechIdList(lead);
  for (const techId of assignedIds) {
    if (techId !== String(req.user._id)) {
      recipientIds.add(techId);
    }
  }

  // Mentors of assigned Interns also get project comment alerts.
  if (assignedIds.length) {
    const assignedUsers = await User.find({
      _id: { $in: assignedIds },
      role: 'tech_team',
      status: 'approved',
    }).select('_id jd assignedMentorId');
    for (const u of assignedUsers) {
      if (u.jd !== 'Intern') continue;
      const mentorId = String(u.assignedMentorId || '');
      if (mentorId && mentorId !== String(req.user._id)) {
        recipientIds.add(mentorId);
      }
    }
  }

  const mentionIdSet = new Set(mentions.map((m) => String(m.userId)));
  for (const uid of recipientIds) {
    const isMention = mentionIdSet.has(uid);
    const eventPayload = { ...payloadBase, isMention };
    emitToUser(uid, 'client:comment-new', eventPayload);
    if (isMention) {
      emitToUser(uid, 'client:comment-mention', eventPayload);
    }
  }

  const updated = await populateCstLead(Lead.findById(lead._id));
  const leadObj =
    typeof updated?.toObject === 'function' ? updated.toObject() : updated;
  if (leadObj) {
    leadObj.unreadCommentCount = 0;
    if (leadObj.handover) {
      leadObj.handover.comments = filterCommentsForViewerRole(
        leadObj.handover.comments,
        role === 'super_admin' ? 'tech_head' : role
      );
    }
  }

  res
    .status(200)
    .json(new ApiResponse(200, { lead: leadObj }, 'Comment added'));
});

/**
 * Mark all client comments as read for the current CST / Tech user.
 */
export const markClientCommentsRead = asyncHandler(async (req, res) => {
  const role = req.user.role;
  if (
    role !== 'cst_manager' &&
    role !== 'tech_team' &&
    role !== 'tech_head' &&
    role !== 'super_admin'
  ) {
    throw new ApiError(
      403,
      'Only CST Manager, Tech Head, and Tech Team can mark comments read'
    );
  }

  const lead = await Lead.findOne({
    _id: req.params.id,
    stage: 'closed_sale',
    'handover.cstStatus': { $in: CST_PIPELINE_STATUSES },
  });

  if (!lead) {
    throw new ApiError(404, 'Client not found in CST handover pipeline');
  }

  if (role === 'tech_team' && !isUserAssignedTech(lead, req.user._id)) {
    throw new ApiError(
      403,
      'You can only mark comments read on clients assigned to you'
    );
  }

  if (!lead.handover) lead.handover = {};
  if (!Array.isArray(lead.handover.commentReads)) {
    lead.handover.commentReads = [];
  }

  const now = new Date();
  const idx = lead.handover.commentReads.findIndex(
    (r) => String(r.userId) === String(req.user._id)
  );
  if (idx >= 0) {
    lead.handover.commentReads[idx].lastReadAt = now;
  } else {
    lead.handover.commentReads.push({
      userId: req.user._id,
      lastReadAt: now,
    });
  }

  await lead.save();

  res.status(200).json(
    new ApiResponse(
      200,
      { leadId: String(lead._id), unreadCommentCount: 0, lastReadAt: now },
      'Comments marked as read'
    )
  );
});

/**
 * Unread client-comment inbox for CST Manager / Tech Team notification bell.
 */
export const getCommentNotifications = asyncHandler(async (req, res) => {
  const role = req.user.role;
  if (
    role !== 'cst_manager' &&
    role !== 'tech_team' &&
    role !== 'tech_head' &&
    role !== 'super_admin'
  ) {
    throw new ApiError(
      403,
      'Only CST Manager, Tech Head, and Tech Team can view comment notifications'
    );
  }

  const filter =
    role === 'tech_team'
      ? {
          stage: 'closed_sale',
          ...TECH_NON_EXPIRED_CLAUSE,
    ...TECH_CST_ACTIVE_CLAUSE,
          'handover.cstStatus': { $in: TECH_ACTIVE_STATUSES },
          $or: [
            { 'handover.assignedTechIds': req.user._id },
            { 'handover.assignedTechId': req.user._id },
          ],
          'handover.comments.0': { $exists: true },
        }
      : role === 'tech_head'
        ? {
            stage: 'closed_sale',
            ...TECH_NON_EXPIRED_CLAUSE,
    ...TECH_CST_ACTIVE_CLAUSE,
            'handover.cstStatus': { $in: CST_PIPELINE_STATUSES },
            'handover.comments.0': { $exists: true },
          }
        : {
            stage: 'closed_sale',
            'handover.cstStatus': { $in: CST_PIPELINE_STATUSES },
            'handover.comments.0': { $exists: true },
          };

  const leads = await Lead.find(filter)
    .select('businessName clientName handover.comments handover.commentReads')
    .populate({
      path: 'handover.comments.createdBy',
      select: 'fullName username role',
    })
    .sort({ updatedAt: -1 })
    .limit(100);

  const uid = String(req.user._id);
  const viewerRole = role === 'super_admin' ? 'tech_head' : role;
  const notifications = [];

  for (const lead of leads) {
    const unread = unreadCommentCountForUser(lead, uid, viewerRole);
    if (unread <= 0) continue;

    const comments = filterCommentsForViewerRole(
      Array.isArray(lead.handover?.comments) ? lead.handover.comments : [],
      viewerRole
    );
    const reads = Array.isArray(lead.handover?.commentReads)
      ? lead.handover.commentReads
      : [];
    const entry = reads.find((r) => String(r.userId) === uid);
    const lastReadMs = entry?.lastReadAt
      ? new Date(entry.lastReadAt).getTime()
      : 0;
    const watermark = Number.isNaN(lastReadMs) ? 0 : lastReadMs;

    const unreadRows = comments
      .filter((c) => {
        if (commentAuthorId(c) === uid) return false;
        const at = new Date(c.createdAt || 0).getTime();
        return !Number.isNaN(at) && at > watermark;
      })
      .sort(
        (a, b) =>
          new Date(b.createdAt || 0).getTime() -
          new Date(a.createdAt || 0).getTime()
      );

    const latest = unreadRows[0];
    if (!latest) continue;

    const author =
      latest.createdBy?.fullName ||
      latest.createdBy?.username ||
      (latest.createdBy?.role === 'tech_team' ? 'Tech Team' : 'CST Manager');
    const isMention = (latest.mentions || []).some(
      (m) => String(m.userId) === uid
    );

    notifications.push({
      leadId: String(lead._id),
      businessName: lead.businessName || 'Client',
      clientName: lead.clientName || null,
      unreadCount: unread,
      isMention,
      latestComment: {
        commentId: latest.commentId,
        body: latest.body,
        authorName: author,
        authorRole: latest.createdBy?.role || null,
        createdAt: latest.createdAt,
      },
    });
  }

  notifications.sort((a, b) => {
    const aAt = new Date(a.latestComment?.createdAt || 0).getTime();
    const bAt = new Date(b.latestComment?.createdAt || 0).getTime();
    return bAt - aAt;
  });

  res.status(200).json(
    new ApiResponse(
      200,
      {
        notifications,
        totalUnread: notifications.reduce(
          (sum, n) => sum + (n.unreadCount || 0),
          0
        ),
      },
      'Comment notifications retrieved'
    )
  );
});

/**
 * Serve a client-comment attachment (CST Manager / Tech Team / admin).
 */
export const serveClientCommentAttachment = asyncHandler(async (req, res) => {
  const lead = await Lead.findById(req.params.id).select(
    'handover.comments handover.assignedTechId handover.assignedTechIds businessName'
  );
  if (!lead) throw new ApiError(404, 'Client not found');

  const role = req.user.role;
  if (role === 'tech_team') {
    if (!isUserAssignedTech(lead, req.user._id)) {
      throw new ApiError(
        403,
        'You can only open attachments on your assigned clients'
      );
    }
  } else if (
    role !== 'cst_manager' &&
    role !== 'tech_head' &&
    role !== 'super_admin' &&
    role !== 'admin'
  ) {
    throw new ApiError(
      403,
      'Attachments are limited to CST Manager, Tech Head, and Tech Team'
    );
  }

  const comment = (lead.handover?.comments || []).find(
    (c) => String(c.commentId) === String(req.params.commentId)
  );
  if (!comment) throw new ApiError(404, 'Comment not found');

  const file = (comment.attachments || []).find(
    (a) => String(a.storedFilename) === String(req.params.filename)
  );
  if (!file) throw new ApiError(404, 'Attachment not found');

  const abs = path.join(
    process.cwd(),
    'uploads',
    'client-comments',
    String(req.params.id),
    file.storedFilename
  );
  if (!fs.existsSync(abs)) {
    throw new ApiError(404, 'Attachment file missing on disk');
  }

  res.setHeader(
    'Content-Type',
    file.mimeType || 'application/octet-stream'
  );
  res.setHeader(
    'Content-Disposition',
    `inline; filename="${encodeURIComponent(file.originalName || file.storedFilename)}"`
  );
  fs.createReadStream(abs).pipe(res);
});

/**
 * DELETE /handover/:id/comments/:commentId/files/:filename
 * Remove any comment attachment (author, CST, Tech Head, or admin).
 */
export const deleteClientCommentAttachment = asyncHandler(async (req, res) => {
  const lead = await Lead.findById(req.params.id).select(
    'handover.comments handover.assignedTechId handover.assignedTechIds businessName'
  );
  if (!lead) throw new ApiError(404, 'Client not found');

  const role = req.user.role;
  if (role === 'tech_team') {
    if (!isUserAssignedTech(lead, req.user._id)) {
      throw new ApiError(
        403,
        'You can only manage attachments on your assigned clients'
      );
    }
  } else if (
    role !== 'cst_manager' &&
    role !== 'tech_head' &&
    role !== 'super_admin' &&
    role !== 'admin'
  ) {
    throw new ApiError(
      403,
      'Attachments are limited to CST Manager, Tech Head, and Tech Team'
    );
  }

  if (!lead.handover) lead.handover = {};
  const comments = Array.isArray(lead.handover.comments)
    ? lead.handover.comments
    : [];
  const comment = comments.find(
    (c) => String(c.commentId) === String(req.params.commentId)
  );
  if (!comment) throw new ApiError(404, 'Comment not found');

  const authorId = comment.createdBy
    ? String(comment.createdBy._id || comment.createdBy)
    : '';
  const isAuthor = authorId && authorId === String(req.user._id);
  // Tech specialists (all JDs), Tech Head, CST, and admins may remove attachments
  const canModerate =
    role === 'cst_manager' ||
    role === 'tech_head' ||
    role === 'tech_team' ||
    role === 'super_admin' ||
    role === 'admin';
  if (!isAuthor && !canModerate) {
    throw new ApiError(403, 'Not allowed to delete this attachment');
  }

  const attachments = Array.isArray(comment.attachments)
    ? comment.attachments
    : [];
  const fileIndex = attachments.findIndex(
    (a) => String(a.storedFilename) === String(req.params.filename)
  );
  if (fileIndex < 0) throw new ApiError(404, 'Attachment not found');

  const file = attachments[fileIndex];

  const abs = path.join(
    process.cwd(),
    'uploads',
    'client-comments',
    String(req.params.id),
    file.storedFilename
  );
  try {
    if (fs.existsSync(abs)) fs.unlinkSync(abs);
  } catch {
    // Continue — DB entry still removed even if disk file is already gone
  }

  attachments.splice(fileIndex, 1);
  comment.attachments = attachments;
  lead.markModified('handover.comments');
  await lead.save();

  await emitTechProjectSync(User, lead, {
    reason: 'comment-image-deleted',
    actorId: req.user._id,
  });

  const updated = await populateCstLead(Lead.findById(lead._id));
  const leadObj =
    typeof updated?.toObject === 'function' ? updated.toObject() : updated;
  if (leadObj?.handover) {
    leadObj.handover.comments = filterCommentsForViewerRole(
      leadObj.handover.comments,
      role === 'super_admin' ? 'tech_head' : role
    );
  }

  res.status(200).json(
    new ApiResponse(
      200,
      { lead: leadObj, commentId: comment.commentId },
      'Comment attachment deleted'
    )
  );
});

/**
 * Tech (assigned) or CST — save live portfolio keywords + change requests only.
 */
export const saveLivePortfolio = asyncHandler(async (req, res) => {
  const { portfolioKeywords, changeRequests, removeKeywordIds } =
    req.body || {};

  const lead = await Lead.findOne({
    _id: req.params.id,
    stage: 'closed_sale',
  });

  if (!lead) {
    throw new ApiError(404, 'Client not found');
  }

  const role = req.user.role;
  const isCst = role === 'cst_manager' || role === 'super_admin' || role === 'admin';
  const isAssignedTech =
    role === 'tech_team' && isUserAssignedTech(lead, req.user._id);
  const isTechHead = role === 'tech_head';

  if (!isCst && !isAssignedTech && !isTechHead) {
    throw new ApiError(403, 'Not allowed to update this client portfolio');
  }

  if (!lead.handover) lead.handover = {};

  const hasKeywordOps =
    Array.isArray(portfolioKeywords) || Array.isArray(removeKeywordIds);

  // Tech specialists: only SEO Expert workspace (incl. Interns under SEO mentors).
  if (isAssignedTech && hasKeywordOps) {
    let actor = req.user;
    if (req.user.jd === 'Intern') {
      actor = await User.findById(req.user._id)
        .select('role jd assignedMentorId')
        .populate('assignedMentorId', 'jd fullName username');
    }
    if (!canUseSeoPortfolioTools(actor || req.user)) {
      throw new ApiError(
        403,
        'Portfolio Keywords are restricted to SEO Expert specialists'
      );
    }
    await ensureAssignedTechsPopulated(lead, User);
    if (
      resolveTechWorkspaceJd(actor || req.user) === 'SEO Expert' &&
      isSeoWaitingForDeveloper(lead)
    ) {
      throw new ApiError(403, SEO_WAITING_FOR_DEVELOPER_MSG);
    }
  }

  if (hasKeywordOps) {
    // Multi-specialist safe merge: upsert by keywordId; never wipe peers' rows.
    // Removals only via explicit removeKeywordIds.
    const prev = Array.isArray(lead.handover.portfolioKeywords)
      ? lead.handover.portfolioKeywords
      : [];
    const merged = new Map(
      prev.map((row) => [String(row.keywordId), row.toObject?.() || { ...row }])
    );

    const removeSet = new Set(
      (Array.isArray(removeKeywordIds) ? removeKeywordIds : [])
        .map((id) => String(id || '').trim())
        .filter(Boolean)
    );
    for (const id of removeSet) {
      merged.delete(id);
    }

    const actorName = req.user.fullName || req.user.username || 'Tech';
    if (Array.isArray(portfolioKeywords)) {
      for (const row of normalizeKeywords(portfolioKeywords)) {
        const id = String(row.keywordId);
        const prior = merged.get(id);
        const changed =
          !prior ||
          String(prior.text || '') !== String(row.text || '') ||
          String(prior.position || '') !== String(row.position || '') ||
          String(prior.note || '') !== String(row.note || '');
        if (changed && (isAssignedTech || isTechHead)) {
          merged.set(id, {
            ...row,
            updatedBy: req.user._id,
            updatedByName: actorName,
            at: new Date(),
          });
        } else {
          merged.set(id, {
            ...row,
            updatedBy: row.updatedBy || prior?.updatedBy || null,
            updatedByName:
              row.updatedByName || prior?.updatedByName || null,
            at: row.at || prior?.at || new Date(),
          });
        }
      }
    }

    lead.handover.portfolioKeywords = [...merged.values()];

    if (isAssignedTech) {
      const actor = await User.findById(req.user._id).select(
        'fullName username role jd assignedMentorId'
      );
      await appendInternActivityIfNeeded({
        lead,
        actor: actor || req.user,
        type: 'keyword',
        summary: `Updated portfolio keywords (${merged.size})`,
        User,
      });
    }
  }

  if (Array.isArray(changeRequests)) {
    // Upsert change requests by requestId; keep peers' rows unless omitted intentionally
    // (CST/Tech log UI owns the full list for this client).
    lead.handover.changeRequests = normalizeChangeRequests(
      changeRequests,
      req.user._id
    );
  }

  if (!hasKeywordOps && !Array.isArray(changeRequests)) {
    throw new ApiError(400, 'No live portfolio fields provided');
  }

  await lead.save();
  const updatedDoc = await populateCstLead(Lead.findById(lead._id));
  const updated =
    isAssignedTech || isTechHead
      ? toTechSafeClient(updatedDoc)
      : updatedDoc;

  if (isAssignedTech || isTechHead) {
    await emitTechProjectSync(User, lead, {
      reason: 'portfolio',
      actorId: req.user._id,
    });
  }

  res
    .status(200)
    .json(new ApiResponse(200, { lead: updated }, 'Live portfolio saved'));
});

/**
 * Tech uploads a monthly report PDF.
 * Bytes are persisted in MongoDB GridFS (and optionally mirrored to local disk cache).
 */
export const uploadMonthlyReport = asyncHandler(async (req, res) => {
  const lead = await Lead.findOne({
    _id: req.params.id,
    stage: 'closed_sale',
  });

  if (!lead) {
    throw new ApiError(404, 'Client not found');
  }

  const isAssignedTech =
    req.user.role === 'tech_team' && isUserAssignedTech(lead, req.user._id);
  const isCst =
    req.user.role === 'cst_manager' ||
    req.user.role === 'super_admin';
  const isTechHead = req.user.role === 'tech_head';

  if (!isAssignedTech && !isCst && !isTechHead) {
    throw new ApiError(403, 'Not allowed to upload reports for this client');
  }

  if (isAssignedTech) {
    let actor = req.user;
    if (req.user.jd === 'Intern') {
      actor = await User.findById(req.user._id)
        .select('role jd assignedMentorId')
        .populate('assignedMentorId', 'jd fullName username');
    }
    if (!canUseSeoPortfolioTools(actor || req.user)) {
      throw new ApiError(
        403,
        'Monthly SEO Reports are restricted to SEO Expert specialists'
      );
    }
    await ensureAssignedTechsPopulated(lead, User);
    if (
      resolveTechWorkspaceJd(actor || req.user) === 'SEO Expert' &&
      isSeoWaitingForDeveloper(lead)
    ) {
      throw new ApiError(403, SEO_WAITING_FOR_DEVELOPER_MSG);
    }
  }

  if (!req.file?.buffer?.length) {
    throw new ApiError(400, 'PDF file is required');
  }

  const title =
    typeof req.body?.title === 'string' && req.body.title.trim()
      ? req.body.title.trim()
      : req.file.originalname || 'Monthly Report';

  const reportMonth =
    typeof req.body?.reportMonth === 'string' && req.body.reportMonth.trim()
      ? req.body.reportMonth.trim()
      : null;

  const uploaderName =
    req.user.fullName || req.user.username || 'Tech';

  const storedFilename = `${randomUUID()}.pdf`;
  const mimeType = req.file.mimetype || 'application/pdf';
  const sizeBytes = req.file.size || req.file.buffer.length;

  let gridFsFileId = null;
  try {
    gridFsFileId = await uploadMonthlyReportToGridFs({
      buffer: req.file.buffer,
      filename: `${lead._id}-${storedFilename}`,
      contentType: mimeType,
      metadata: {
        leadId: String(lead._id),
        storedFilename,
        originalName: req.file.originalname || null,
        uploadedBy: String(req.user._id),
      },
    });
  } catch (err) {
    throw new ApiError(
      500,
      err?.message || 'Failed to persist monthly report PDF'
    );
  }

  // Optional local cache — not the source of truth (ephemeral on many hosts).
  const relativePath = path
    .join('uploads', 'monthly-reports', String(lead._id), storedFilename)
    .replace(/\\/g, '/');
  try {
    const absoluteDir = path.join(
      process.cwd(),
      'uploads',
      'monthly-reports',
      String(lead._id)
    );
    fs.mkdirSync(absoluteDir, { recursive: true });
    fs.writeFileSync(path.join(absoluteDir, storedFilename), req.file.buffer);
  } catch {
    // GridFS already holds the durable copy
  }

  // Durable bytes live in GridFS (MongoDB). Optional contentBase64 is reserved for
  // small migrations only — not written on upload to avoid Lead BSON size blowups.
  const report = {
    reportId: `rpt-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    title,
    reportMonth,
    originalName: req.file.originalname,
    storedFilename,
    mimeType,
    sizeBytes,
    relativePath,
    gridFsFileId,
    contentBase64: null,
    storage: 'gridfs',
    uploadedBy: req.user._id,
    uploadedByName: uploaderName,
    at: new Date(),
  };

  if (!lead.handover) lead.handover = {};
  if (!Array.isArray(lead.handover.monthlyReports)) {
    lead.handover.monthlyReports = [];
  }
  lead.handover.monthlyReports.push(report);

  if (isAssignedTech) {
    const actor = await User.findById(req.user._id).select(
      'fullName username role jd assignedMentorId'
    );
    await appendInternActivityIfNeeded({
      lead,
      actor: actor || req.user,
      type: 'report',
      summary: `Uploaded monthly report: ${title}${
        reportMonth ? ` (${reportMonth})` : ''
      }`,
      User,
    });
  }

  await lead.save();
  const updatedDoc = await populateCstLead(Lead.findById(lead._id));
  const updated =
    typeof updatedDoc?.toObject === 'function'
      ? stripMonthlyReportBinaries(updatedDoc.toObject())
      : stripMonthlyReportBinaries(updatedDoc);

  if (isAssignedTech || isTechHead) {
    await emitTechProjectSync(User, lead, {
      reason: 'monthly-report',
      actorId: req.user._id,
    });
  }

  const safeReport = {
    ...report,
    hasPersistentFile: Boolean(gridFsFileId),
  };
  delete safeReport.contentBase64;

  res
    .status(201)
    .json(
      new ApiResponse(
        201,
        { lead: updated, report: safeReport },
        'Monthly report uploaded'
      )
    );
});

/**
 * CST / Tech / Super Admin / Auditor — download / view a monthly report PDF.
 * Prefer persistent GridFS (or embedded base64), then legacy local disk.
 */
export const serveMonthlyReport = asyncHandler(async (req, res) => {
  const { filename } = req.params;
  if (
    !filename ||
    filename.includes('..') ||
    filename.includes('/') ||
    filename.includes('\\')
  ) {
    throw new ApiError(400, 'Invalid filename');
  }

  const lead = await Lead.findOne({
    _id: req.params.id,
    stage: 'closed_sale',
  });

  if (!lead) {
    throw new ApiError(404, 'Client not found');
  }

  const role = req.user.role;
  const isCst =
    role === 'cst_manager' || role === 'super_admin' || role === 'admin';
  const isAssignedTech =
    role === 'tech_team' && isUserAssignedTech(lead, req.user._id);
  const isTechHead = role === 'tech_head';

  if (!isCst && !isAssignedTech && !isTechHead) {
    throw new ApiError(403, 'Not allowed to access this report');
  }

  const reports = Array.isArray(lead.handover?.monthlyReports)
    ? lead.handover.monthlyReports
    : [];
  const match = reports.find((r) => r.storedFilename === filename);
  if (!match) {
    throw new ApiError(404, 'Report not found on this client');
  }

  const contentType = match.mimeType || 'application/pdf';
  const downloadName = match.originalName || filename;
  const setPdfHeaders = () => {
    res.setHeader('Content-Type', contentType);
    res.setHeader(
      'Content-Disposition',
      `inline; filename="${encodeURIComponent(downloadName)}"`
    );
  };

  // 1) Persistent GridFS
  if (match.gridFsFileId) {
    try {
      const gridFile = await findMonthlyReportGridFile(match.gridFsFileId);
      if (gridFile) {
        setPdfHeaders();
        const stream = openMonthlyReportGridStream(match.gridFsFileId);
        stream.on('error', () => {
          if (!res.headersSent) {
            res
              .status(500)
              .json({
                success: false,
                message: 'Failed to stream monthly report PDF.',
              });
          } else {
            res.end();
          }
        });
        return stream.pipe(res);
      }
    } catch {
      // fall through to base64 / disk
    }
  }

  // 2) Embedded base64 backup on the lead document
  if (
    typeof match.contentBase64 === 'string' &&
    match.contentBase64.trim()
  ) {
    try {
      const buffer = Buffer.from(match.contentBase64.trim(), 'base64');
      if (buffer.length > 0) {
        setPdfHeaders();
        return res.send(buffer);
      }
    } catch {
      // fall through
    }
  }

  // 3) Legacy ephemeral disk path
  const absolutePath = path.join(
    process.cwd(),
    'uploads',
    'monthly-reports',
    String(lead._id),
    filename
  );

  if (fs.existsSync(absolutePath)) {
    setPdfHeaders();
    return res.sendFile(absolutePath);
  }

  throw new ApiError(404, monthlyReportMissingMessage());
});

/**
 * Tech updates a change-request status (Pending → In Progress → Completed).
 */
export const updateChangeRequestStatus = asyncHandler(async (req, res) => {
  const { status } = req.body || {};
  if (!CHANGE_REQUEST_STATUSES.has(status)) {
    throw new ApiError(
      400,
      'status must be pending, in_progress, or completed'
    );
  }

  const lead = await Lead.findOne({
    _id: req.params.id,
    stage: 'closed_sale',
  });

  if (!lead) {
    throw new ApiError(404, 'Client not found');
  }

  const isAssignedTech =
    req.user.role === 'tech_team' && isUserAssignedTech(lead, req.user._id);
  const isCst =
    req.user.role === 'cst_manager' || req.user.role === 'super_admin';

  if (!isAssignedTech && !isCst) {
    throw new ApiError(403, 'Not allowed to update this change request');
  }

  const requests = Array.isArray(lead.handover?.changeRequests)
    ? [...lead.handover.changeRequests.map((r) => r.toObject?.() || r)]
    : [];
  const idx = requests.findIndex(
    (r) => String(r.requestId) === String(req.params.requestId)
  );
  if (idx < 0) {
    throw new ApiError(404, 'Change request not found');
  }

  requests[idx] = {
    ...requests[idx],
    status,
    statusUpdatedAt: new Date(),
    statusUpdatedBy: req.user._id,
  };

  const updated = await populateCstLead(
    Lead.findByIdAndUpdate(
      lead._id,
      { $set: { 'handover.changeRequests': requests } },
      { new: true, runValidators: true }
    )
  );

  res
    .status(200)
    .json(
      new ApiResponse(200, { lead: updated }, 'Change request status updated')
    );
});

/**
 * CST Tech Status board — Onboarded (active, awaiting tech) + live Tech delivery.
 */
export const getTechPipeline = asyncHandler(async (req, res) => {
  // $and required — spreading two top-level $or clauses would overwrite Active filter
  const leads = await Lead.find({
    stage: 'closed_sale',
    $and: [
      CST_ACTIVE_CLIENT_CLAUSE,
      {
        $or: [
          // Freshly onboarded — visible as Onboarded / Active before tech assign
          { 'handover.cstStatus': 'onboarded' },
          {
            'handover.assignedTechId': { $ne: null },
            'handover.cstStatus': {
              $in: ['assigned', 'in_progress', 'ongoing_seo', 'completed'],
            },
          },
          {
            'handover.assignedTechIds.0': { $exists: true },
            'handover.cstStatus': {
              $in: ['assigned', 'in_progress', 'ongoing_seo', 'completed'],
            },
          },
        ],
      },
    ],
  })
    .select(
      'stage status clientName businessName personalPhone businessPhone businessEmail personalEmail yelpLink websiteLink gmbLink serviceAreas servicesOffered niche locationAddress leadSource paymentOffered paymentReceived paymentPending payment handover closedAt closedBy agentId closerId notes createdAt updatedAt'
    )
    .populate('agentId', 'fullName username role')
    .populate('closerId', 'fullName username role')
    .populate('closedBy', 'fullName username role')
    .populate('handover.assignedTechId', 'fullName username role')
    .sort({
      'handover.onboardedAt': -1,
      'handover.assignedAt': -1,
    });

  res.status(200).json(
    new ApiResponse(
      200,
      {
        leads: attachUnreadCommentCount(
          leads,
          req.user._id,
          req.user.role === 'cst_manager' ? 'cst_manager' : null
        ),
      },
      'Tech pipeline retrieved'
    )
  );
});

/** Onboarded + assigned tech pipeline (Non-Active board + state toggles). */
const CST_CLIENT_PIPELINE_CLAUSE = {
  $or: [
    { 'handover.cstStatus': 'onboarded' },
    {
      'handover.assignedTechId': { $ne: null },
      'handover.cstStatus': {
        $in: ['assigned', 'in_progress', 'ongoing_seo', 'completed'],
      },
    },
    {
      'handover.assignedTechIds.0': { $exists: true },
      'handover.cstStatus': {
        $in: ['assigned', 'in_progress', 'ongoing_seo', 'completed'],
      },
    },
  ],
};

/**
 * Client → Active: only after Tech Head assigns (not still sitting in Onboard).
 */
const CST_CLIENT_ACTIVE_BOARD_CLAUSE = {
  $or: [
    {
      'handover.assignedTechId': { $ne: null },
      'handover.cstStatus': {
        $in: ['assigned', 'in_progress', 'ongoing_seo', 'completed'],
      },
    },
    {
      'handover.assignedTechIds.0': { $exists: true },
      'handover.cstStatus': {
        $in: ['assigned', 'in_progress', 'ongoing_seo', 'completed'],
      },
    },
  ],
};

const CST_CLIENT_SELECT =
  'stage status clientName businessName personalPhone businessPhone businessEmail personalEmail yelpLink websiteLink gmbLink serviceAreas servicesOffered niche locationAddress leadSource salesAmount paymentOffered paymentReceived paymentPending payment savedCards handover closedAt closedBy agentId closerId notes createdAt updatedAt';

/**
 * GET /handover/cst-clients — CST Client board (Active / Non-Active).
 * Query: ?state=active|non-active (default active)
 */
export const getCstClients = asyncHandler(async (req, res) => {
  const stateRaw = String(req.query?.state || 'active')
    .trim()
    .toLowerCase();
  const isNonActive = stateRaw === 'non-active' || stateRaw === 'nonactive';

  const leads = await Lead.find({
    stage: 'closed_sale',
    $and: [
      isNonActive
        ? CST_CLIENT_PIPELINE_CLAUSE
        : CST_CLIENT_ACTIVE_BOARD_CLAUSE,
      isNonActive
        ? { 'handover.isNonActive': true }
        : CST_ACTIVE_CLIENT_CLAUSE,
    ],
  })
    .select(CST_CLIENT_SELECT)
    .populate('agentId', 'fullName username role')
    .populate('closerId', 'fullName username role')
    .populate('closedBy', 'fullName username role')
    .populate('handover.assignedTechId', 'fullName username role')
    .sort(
      isNonActive
        ? { 'handover.nonActiveAt': -1, updatedAt: -1 }
        : { 'handover.onboardedAt': -1, 'handover.assignedAt': -1 }
    );

  res.status(200).json(
    new ApiResponse(
      200,
      {
        leads: attachUnreadCommentCount(
          leads,
          req.user._id,
          req.user.role === 'cst_manager' ? 'cst_manager' : null
        ),
      },
      isNonActive
        ? 'Non-Active clients retrieved'
        : 'Active clients retrieved'
    )
  );
});

/**
 * PATCH /handover/:id/cst-client-state — mark Active / Non-Active (CST).
 * Non-Active → hidden from all Tech Head / Tech Team boards + toast notify.
 * Restore Active → returns client to CST Onboard (clears tech assignment).
 */
export const setCstClientState = asyncHandler(async (req, res) => {
  const nextRaw = String(
    req.body?.cstClientState || (req.body?.isNonActive ? 'Non-Active' : '')
  ).trim();
  const next =
    nextRaw === 'Non-Active' || nextRaw === 'non-active'
      ? 'Non-Active'
      : nextRaw === 'Active' || nextRaw === 'active'
        ? 'Active'
        : null;

  if (!next) {
    throw new ApiError(400, "cstClientState must be 'Active' or 'Non-Active'");
  }

  const lead = await Lead.findOne({
    _id: req.params.id,
    stage: 'closed_sale',
    $or: [
      ...(Array.isArray(CST_CLIENT_PIPELINE_CLAUSE.$or)
        ? CST_CLIENT_PIPELINE_CLAUSE.$or
        : [CST_CLIENT_PIPELINE_CLAUSE]),
      { 'handover.isNonActive': true },
    ],
  });

  if (!lead) {
    throw new ApiError(404, 'Client not found in CST pipeline');
  }
  if (!lead.handover) lead.handover = {};

  const becomingNonActive = next === 'Non-Active';
  const priorTechIds = getAssignedTechIdList(lead);
  const now = new Date();

  lead.handover.cstClientState = next;
  lead.handover.isNonActive = becomingNonActive;
  lead.handover.nonActiveAt = becomingNonActive ? now : null;

  if (!becomingNonActive) {
    // Restore → CST Onboard tab (fresh awaiting Tech Head assign)
    lead.handover.cstStatus = 'onboarded';
    lead.handover.techStatus = null;
    lead.handover.assignedTechId = null;
    lead.handover.assignedTechIds = [];
    lead.handover.assignedAt = null;
    lead.handover.isPriority = false;
    lead.handover.priorityAssignedAt = null;
    if (!lead.handover.onboardedAt) lead.handover.onboardedAt = now;
  }

  await lead.save();
  await lead.populate([
    { path: 'agentId', select: 'fullName username role' },
    { path: 'closerId', select: 'fullName username role' },
    { path: 'closedBy', select: 'fullName username role' },
    { path: 'handover.assignedTechId', select: 'fullName username role' },
    { path: 'handover.assignedTechIds', select: 'fullName username role' },
  ]);

  const payload = {
    leadId: String(lead._id),
    businessName: lead.businessName || 'Client',
    projectNumber: lead.handover?.projectNumber || null,
    cstClientState: next,
    isNonActive: becomingNonActive,
    cstStatus: lead.handover?.cstStatus || null,
    at: now,
  };

  const recipientIds = new Set(priorTechIds);
  const [cstManagers, techHeads] = await Promise.all([
    User.find({ role: 'cst_manager', status: 'approved' }).select('_id'),
    User.find({ role: 'tech_head', status: 'approved' }).select('_id'),
  ]);
  for (const u of cstManagers) recipientIds.add(String(u._id));
  for (const u of techHeads) recipientIds.add(String(u._id));

  for (const uid of recipientIds) {
    emitToUser(uid, 'cst:client-state', payload);
  }

  await emitTechProjectSync(User, lead, {
    reason: becomingNonActive ? 'cst-non-active' : 'cst-restored-onboard',
    actorId: req.user._id,
    alsoNotifyUserIds: priorTechIds,
  });

  if (!becomingNonActive) {
    // Surface again on Tech Head Incoming Queue
    await emitToAllTechHeads(User, 'tech:queue-new', {
      leadId: String(lead._id),
      businessName: lead.businessName || 'Client',
      projectNumber: lead.handover?.projectNumber || null,
      onboardedAt: lead.handover?.onboardedAt || now,
      at: now,
      restored: true,
    });
  }

  res.status(200).json(
    new ApiResponse(
      200,
      { lead },
      becomingNonActive
        ? 'Client marked Non-Active'
        : 'Client restored to Onboard'
    )
  );
});

export const getTechList = asyncHandler(async (req, res) => {
  const techs = await User.find({
    role: 'tech_team',
    status: 'approved',
  })
    .select('fullName username')
    .sort({ fullName: 1 });

  res
    .status(200)
    .json(new ApiResponse(200, { techs }, 'Tech team list retrieved'));
});

export const assignHandover = asyncHandler(async (req, res) => {
  const {
    techId,
    clientName,
    businessEmail,
    personalEmail,
    paymentOffered,
    paymentReceived,
    servicesOffered,
    serviceAreas,
    gmbLink,
    yelpLink,
    onboardingNotes,
  } = req.body;

  if (!techId) {
    throw new ApiError(400, 'techId is required');
  }

  const tech = await User.findById(techId);

  if (!tech || tech.role !== 'tech_team' || tech.status !== 'approved') {
    throw new ApiError(400, 'techId must be an approved tech_team user');
  }

  const lead = await Lead.findOne({
    _id: req.params.id,
    stage: 'closed_sale',
    'handover.cstStatus': { $in: ['pending_review', 'onboarded'] },
  });

  if (!lead) {
    throw new ApiError(
      409,
      'This lead has already been assigned to a Tech Team member.'
    );
  }

  const setIfProvided = (field, value) => {
    if (value === undefined) return;
    lead[field] = value === '' || value === null ? null : value;
  };

  setIfProvided('clientName', clientName);
  setIfProvided('businessEmail', businessEmail);
  setIfProvided('personalEmail', personalEmail);
  setIfProvided('servicesOffered', servicesOffered);
  setIfProvided('serviceAreas', serviceAreas);
  setIfProvided('gmbLink', gmbLink);
  setIfProvided('yelpLink', yelpLink);

  if (paymentOffered !== undefined && paymentOffered !== '' && paymentOffered !== null) {
    const n = Number(paymentOffered);
    if (Number.isNaN(n) || n < 0) {
      throw new ApiError(400, 'paymentOffered must be a non-negative number');
    }
    lead.paymentOffered = n;
  }
  if (paymentReceived !== undefined) {
    const n = Number(
      paymentReceived === '' || paymentReceived === null ? 0 : paymentReceived
    );
    if (Number.isNaN(n) || n < 0) {
      throw new ApiError(400, 'paymentReceived must be a non-negative number');
    }
    lead.paymentReceived = n;
  }
  // Keep pending in sync whenever either amount is touched
  if (paymentOffered !== undefined || paymentReceived !== undefined) {
    const offered = Math.max(0, Number(lead.paymentOffered) || 0);
    const received = Math.max(0, Number(lead.paymentReceived) || 0);
    lead.paymentOffered = offered;
    lead.paymentReceived = received;
    lead.paymentPending = Math.max(0, offered - received);
  }

  if (!lead.handover) {
    lead.handover = {};
  }

  lead.handover.assignedTechId = tech._id;
  lead.handover.cstStatus = 'assigned';
  lead.handover.techStatus = 'assigned';
  lead.handover.assignedAt = new Date();
  if (!lead.handover.clientOpsStatus) {
    lead.handover.clientOpsStatus = 'Running';
  }

  if (onboardingNotes !== undefined) {
    lead.handover.onboardingNotes =
      onboardingNotes === '' || onboardingNotes === null
        ? null
        : String(onboardingNotes).trim();
  }

  await lead.save();
  await ensureLeadProjectNumber(lead);

  await lead.populate([
    { path: 'agentId', select: 'fullName username role' },
    { path: 'closerId', select: 'fullName username role' },
    { path: 'closedBy', select: 'fullName username role' },
    { path: 'handover.assignedTechId', select: 'fullName username role' },
  ]);

  res
    .status(200)
    .json(
      new ApiResponse(200, { lead }, 'Client onboarded and assigned to tech')
    );
});

const MY_PROJECTS_SELECT =
  'businessName serviceAreas clientServices websiteLink servicesOffered socialLinks gmbLink handover.onboardingNotes handover.cstStatus handover.techStatus handover.clientOpsStatus handover.clientStatus handover.isPriority handover.priorityAssignedAt handover.developedWebsiteUrl handover.gmbOpsStatus handover.websiteSeoOpsStatus handover.projectNumber handover.assignedAt handover.completedAt handover.assignedTechId handover.assignedTechIds handover.upsellLedger handover.upscale handover.upscaleNotes handover.comments handover.portfolioKeywords handover.monthlyReports handover.techTaskNotes handover.creativeRequests handover.internTasks handover.keywordsRankedConfirmation handover.developerHandoffs createdAt updatedAt';

const normalizeDevelopedWebsiteUrl = (raw) => {
  const trimmed = String(raw || '').trim();
  if (!trimmed) return null;
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  return `https://${trimmed}`;
};

/**
 * PATCH /handover/:id/developed-website-url — Developer saves built-site URL.
 */
export const saveDevelopedWebsiteUrl = asyncHandler(async (req, res) => {
  const lead = await Lead.findOne({
    _id: req.params.id,
    stage: 'closed_sale',
    ...TECH_NON_EXPIRED_CLAUSE,
    ...TECH_CST_ACTIVE_CLAUSE,
  });
  if (!lead) throw new ApiError(404, 'Client not found');

  const role = req.user.role;
  if (role === 'tech_team') {
    if (!isUserAssignedTech(lead, req.user._id)) {
      throw new ApiError(403, 'You can only update your assigned projects');
    }
    let actor = req.user;
    if (req.user.jd === 'Intern') {
      actor = await User.findById(req.user._id)
        .select('fullName username role jd assignedMentorId')
        .populate('assignedMentorId', 'jd fullName');
    }
    if (resolveTechWorkspaceJd(actor) !== 'Developer') {
      throw new ApiError(403, 'Only Developers can set the developed website URL');
    }
  } else if (role !== 'tech_head' && role !== 'super_admin') {
    throw new ApiError(403, 'Not allowed to update developed website URL');
  }

  const normalizedUrl = normalizeDevelopedWebsiteUrl(
    req.body?.developedWebsiteUrl
  );
  // Developers cannot clear/save an empty Website URL (required for SEO handoff)
  if (role === 'tech_team' && !normalizedUrl) {
    throw new ApiError(400, 'Website URL is required');
  }

  if (!lead.handover) lead.handover = {};
  lead.handover.developedWebsiteUrl = normalizedUrl;
  await lead.save();

  await emitTechProjectSync(User, lead, {
    reason: 'developed-website-url',
    actorId: req.user._id,
  });

  res.status(200).json(
    new ApiResponse(
      200,
      { lead: toTechSafeClient(lead) },
      'Developed website URL saved'
    )
  );
});

const CREATIVE_REQUEST_DEPARTMENTS = new Set([
  'Content Writer',
  'Graphic Designer',
  'Social Media Manager',
]);

/**
 * GET /handover/creative-team — Content / Design / Social members for SEO requests.
 */
export const getCreativeTeam = asyncHandler(async (req, res) => {
  const members = await User.find({
    role: 'tech_team',
    status: 'approved',
    jd: { $in: [...CREATIVE_REQUEST_DEPARTMENTS] },
  })
    .select('fullName username jd')
    .sort({ jd: 1, fullName: 1 });

  res.status(200).json(
    new ApiResponse(200, { members }, 'Creative team retrieved')
  );
});

/**
 * POST /handover/:id/creative-requests — SEO Expert requests Content / Creative help.
 */
export const createCreativeRequest = asyncHandler(async (req, res) => {
  const department = String(req.body?.department || '').trim();
  const assignToUserId = String(req.body?.assignToUserId || '').trim();
  const notes = String(req.body?.notes || '').trim();
  const driveFolderLink = String(req.body?.driveFolderLink || '').trim();

  if (!CREATIVE_REQUEST_DEPARTMENTS.has(department)) {
    throw new ApiError(
      400,
      'department must be Content Writer, Graphic Designer, or Social Media Manager'
    );
  }
  if (!assignToUserId) {
    throw new ApiError(400, 'Select a team member');
  }
  if (!notes) {
    throw new ApiError(400, 'Instructions / notes are required');
  }

  const lead = await Lead.findOne({
    _id: req.params.id,
    stage: 'closed_sale',
    ...TECH_NON_EXPIRED_CLAUSE,
    ...TECH_CST_ACTIVE_CLAUSE,
  });
  if (!lead) throw new ApiError(404, 'Client not found');

  if (req.user.role !== 'tech_team') {
    throw new ApiError(403, 'Only SEO Experts can create creative requests');
  }
  if (!isUserAssignedTech(lead, req.user._id)) {
    throw new ApiError(403, 'You can only request help on your assigned projects');
  }

  let actor = req.user;
  if (req.user.jd === 'Intern') {
    actor = await User.findById(req.user._id)
      .select('fullName username role jd assignedMentorId')
      .populate('assignedMentorId', 'jd fullName');
  }
  if (resolveTechWorkspaceJd(actor) !== 'SEO Expert') {
    throw new ApiError(403, 'Only SEO Experts can create creative requests');
  }

  const assignee = await User.findOne({
    _id: assignToUserId,
    role: 'tech_team',
    status: 'approved',
    jd: department,
  }).select('_id fullName username jd');
  if (!assignee) {
    throw new ApiError(
      400,
      `Assignee must be an approved ${department}`
    );
  }

  if (!lead.handover) lead.handover = {};

  // Ensure assignee can open the project
  if (!isUserAssignedTech(lead, assignee._id)) {
    if (!Array.isArray(lead.handover.assignedTechIds)) {
      lead.handover.assignedTechIds = [];
    }
    lead.handover.assignedTechIds.push(assignee._id);
    if (!lead.handover.assignedTechId) {
      lead.handover.assignedTechId = assignee._id;
    }
  }

  let keywords = [];
  if (department === 'Content Writer') {
    const rows = Array.isArray(lead.handover.portfolioKeywords)
      ? lead.handover.portfolioKeywords
      : [];
    keywords = rows
      .map((row) => ({
        keywordId: row.keywordId || null,
        text: String(row.text || '').trim(),
        note: row.note ? String(row.note).trim() : null,
      }))
      .filter((row) => row.text);
  }

  const request = {
    requestId: randomUUID(),
    department,
    assignedToUserId: assignee._id,
    assignedToName: assignee.fullName || assignee.username || department,
    notes,
    driveFolderLink: driveFolderLink || null,
    keywords: keywords.length ? keywords : undefined,
    createdBy: req.user._id,
    createdByName: req.user.fullName || req.user.username || 'SEO Expert',
    createdAt: new Date(),
    status: 'Pending',
  };

  if (!Array.isArray(lead.handover.creativeRequests)) {
    lead.handover.creativeRequests = [];
  }
  lead.handover.creativeRequests.push(request);
  await lead.save();

  const payload = {
    leadId: String(lead._id),
    requestId: request.requestId,
    businessName: lead.businessName || 'Client',
    projectNumber: lead.handover?.projectNumber || null,
    department,
    notesPreview: notes.slice(0, 140),
    driveFolderLink: request.driveFolderLink,
    keywordCount: keywords.length,
    status: request.status,
    fromName: request.createdByName,
    at: request.createdAt,
  };
  emitToUser(String(assignee._id), 'tech:creative-request', payload);

  await emitTechProjectSync(User, lead, {
    reason: 'creative-request',
    actorId: req.user._id,
    alsoNotifyUserIds: [String(assignee._id)],
  });

  res.status(201).json(
    new ApiResponse(
      201,
      { lead: toTechSafeClient(lead), request },
      'Creative / Content request sent'
    )
  );
});

const CREATIVE_REQUEST_STATUSES = new Set([
  'Pending',
  'In Progress',
  'Submitted',
]);

const normalizeCreativeRequestStatus = (raw) => {
  const value = String(raw || '').trim();
  if (CREATIVE_REQUEST_STATUSES.has(value)) return value;
  if (value === 'open') return 'Pending';
  if (value === 'done') return 'Submitted';
  return null;
};

/**
 * PATCH /handover/:id/creative-requests/:requestId/status
 * Assignee: Start Work (In Progress) → Submit Work (Submitted + link/note).
 */
export const updateCreativeRequestStatus = asyncHandler(async (req, res) => {
  const next = normalizeCreativeRequestStatus(req.body?.status);
  if (!next) {
    throw new ApiError(
      400,
      "status must be 'Pending', 'In Progress', or 'Submitted'"
    );
  }

  const submissionLink = String(req.body?.submissionLink || '').trim();
  const submissionNote = String(req.body?.submissionNote || '').trim();

  const lead = await Lead.findOne({
    _id: req.params.id,
    stage: 'closed_sale',
    ...TECH_NON_EXPIRED_CLAUSE,
    ...TECH_CST_ACTIVE_CLAUSE,
  });
  if (!lead) throw new ApiError(404, 'Client not found');
  if (!lead.handover) lead.handover = {};

  const requests = Array.isArray(lead.handover.creativeRequests)
    ? lead.handover.creativeRequests
    : [];
  const request = requests.find(
    (row) => String(row.requestId) === String(req.params.requestId)
  );
  if (!request) throw new ApiError(404, 'Creative request not found');

  const assigneeId = String(request.assignedToUserId || '');
  const isAssignee =
    req.user.role === 'tech_team' && assigneeId === String(req.user._id);

  let workspaceJd = null;
  if (req.user.role === 'tech_team') {
    let actor = req.user;
    if (req.user.jd === 'Intern') {
      actor = await User.findById(req.user._id)
        .select('fullName username role jd assignedMentorId')
        .populate('assignedMentorId', 'jd fullName');
    }
    workspaceJd = resolveTechWorkspaceJd(actor);
  }
  const isSeoOnProject =
    req.user.role === 'tech_team' &&
    isUserAssignedTech(lead, req.user._id) &&
    workspaceJd === 'SEO Expert';

  if (!isAssignee && !isSeoOnProject && req.user.role !== 'tech_head') {
    throw new ApiError(403, 'Not allowed to update this request status');
  }

  const current =
    request.status === 'open'
      ? 'Pending'
      : request.status === 'done'
        ? 'Submitted'
        : request.status || 'Pending';

  if (isAssignee) {
    if (next === 'In Progress' && current !== 'Pending' && current !== 'In Progress') {
      throw new ApiError(400, 'Can only start work from Pending');
    }
    if (next === 'Submitted') {
      if (current === 'Pending') {
        throw new ApiError(400, 'Start work before submitting');
      }
      const link = submissionLink || String(request.submissionLink || '').trim();
      if (!link) {
        throw new ApiError(
          400,
          'Paste your finished work link before submitting'
        );
      }
      request.submissionLink = link;
      request.submissionNote = submissionNote || null;
      request.submittedAt = new Date();
    }
    if (next === 'Pending') {
      throw new ApiError(400, 'Cannot move status back to Pending');
    }
  } else if (next === 'Submitted') {
    if (submissionLink) request.submissionLink = submissionLink;
    if (submissionNote) request.submissionNote = submissionNote;
    if (submissionLink || submissionNote) {
      request.submittedAt = request.submittedAt || new Date();
    }
  }

  request.status = next;
  lead.markModified('handover.creativeRequests');
  await lead.save();

  const notifyIds = new Set([assigneeId].filter(Boolean));
  if (request.createdBy) notifyIds.add(String(request.createdBy));

  await emitTechProjectSync(User, lead, {
    reason:
      next === 'Submitted'
        ? 'creative-request-submitted'
        : 'creative-request-status',
    actorId: req.user._id,
    alsoNotifyUserIds: [...notifyIds],
  });

  const fromName = req.user.fullName || req.user.username || 'Tech';
  const at = new Date();

  for (const uid of notifyIds) {
    if (uid === String(req.user._id)) continue;
    const isSeoCreator =
      request.createdBy && uid === String(request.createdBy);
    const isSubmissionNotify =
      next === 'Submitted' && isAssignee && isSeoCreator;

    emitToUser(uid, 'tech:creative-request', {
      leadId: String(lead._id),
      requestId: request.requestId,
      businessName: lead.businessName || 'Client',
      projectNumber: lead.handover?.projectNumber || null,
      department: request.department,
      status: next,
      fromName,
      at,
      statusUpdate: true,
      submitted: Boolean(isSubmissionNotify),
      submissionLink: request.submissionLink || null,
      notesPreview: isSubmissionNotify
        ? `${request.department || 'Specialist'} submitted work`
        : undefined,
    });
  }

  res.status(200).json(
    new ApiResponse(
      200,
      { lead: toTechSafeClient(lead), request },
      next === 'Submitted'
        ? 'Work submitted'
        : 'Creative request status updated'
    )
  );
});

const toMyProjectClient = (lead, uid) => {
  const client = toTechSafeClient(lead);
  const notes = Array.isArray(lead?.handover?.techTaskNotes)
    ? lead.handover.techTaskNotes
    : [];
  if (client.handover) {
    client.handover.techTaskNotes = notes.filter(
      (n) => String(n.assignedToUserId) === String(uid)
    );
  }
  return client;
};

/**
 * GET /handover/my-creative-requests
 * Content Writer / Graphic Designer / Social Media Manager — SEO tasks only.
 * Returns privacy-safe cards (no billing, phones, or emails).
 */
export const getMyCreativeRequests = asyncHandler(async (req, res) => {
  const uid = req.user._id;
  const allowedJd = new Set([
    'Content Writer',
    'Graphic Designer',
    'Social Media Manager',
  ]);

  let actor = req.user;
  if (req.user.jd === 'Intern' && req.user.assignedMentorId) {
    actor = await User.findById(req.user._id)
      .populate('assignedMentorId', 'jd fullName')
      .select('fullName username role jd assignedMentorId');
  }
  const workspaceJd = resolveTechWorkspaceJd(actor);
  if (!allowedJd.has(workspaceJd)) {
    throw new ApiError(
      403,
      'Creative requests are only available to Content, Design, and Social roles'
    );
  }

  const leads = await Lead.find({
    stage: 'closed_sale',
    ...TECH_NON_EXPIRED_CLAUSE,
    ...TECH_CST_ACTIVE_CLAUSE,
    'handover.creativeRequests.assignedToUserId': uid,
  })
    .select(
      'businessName handover.projectNumber handover.creativeRequests handover.cstStatus handover.techStatus'
    )
    .sort({ updatedAt: -1 });

  const tasks = [];
  for (const lead of leads) {
    const requests = Array.isArray(lead.handover?.creativeRequests)
      ? lead.handover.creativeRequests
      : [];
    for (const row of requests) {
      if (String(row.assignedToUserId) !== String(uid)) continue;
      const status =
        row.status === 'open'
          ? 'Pending'
          : row.status === 'done'
            ? 'Submitted'
            : row.status || 'Pending';
      tasks.push({
        requestId: row.requestId,
        leadId: String(lead._id),
        businessName: lead.businessName || 'Client',
        projectNumber:
          typeof lead.handover?.projectNumber === 'number' &&
          lead.handover.projectNumber > 0
            ? lead.handover.projectNumber
            : null,
        department: row.department || workspaceJd,
        notes: row.notes || '',
        driveFolderLink: row.driveFolderLink || null,
        keywords: Array.isArray(row.keywords)
          ? row.keywords.map((k) => ({
              keywordId: k.keywordId || null,
              text: k.text || '',
              note: k.note || null,
            }))
          : [],
        status,
        createdByName: row.createdByName || 'SEO Expert',
        createdAt: row.createdAt || null,
        submissionLink: row.submissionLink || null,
        submissionNote: row.submissionNote || null,
        submittedAt: row.submittedAt || null,
      });
    }
  }

  tasks.sort(
    (a, b) =>
      new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime()
  );

  res.status(200).json(
    new ApiResponse(200, { tasks }, 'My creative requests retrieved')
  );
});

const MENTOR_ELIGIBLE_JDS = new Set([
  'Developer',
  'SEO Expert',
  'Content Writer',
  'Graphic Designer',
  'Social Media Manager',
]);

const INTERN_TASK_STATUSES = new Set(['Pending', 'In Progress', 'Submitted']);

const normalizeInternTaskStatus = (raw) => {
  const value = String(raw || '').trim();
  return INTERN_TASK_STATUSES.has(value) ? value : null;
};

/**
 * GET /handover/my-interns — Interns assigned to the logged-in mentor.
 */
export const getMyInterns = asyncHandler(async (req, res) => {
  if (req.user.role !== 'tech_team' || req.user.jd === 'Intern') {
    throw new ApiError(403, 'Only mentors can list assigned interns');
  }
  if (!MENTOR_ELIGIBLE_JDS.has(String(req.user.jd || ''))) {
    throw new ApiError(403, 'Only tech mentors can list assigned interns');
  }

  const interns = await User.find({
    role: 'tech_team',
    status: 'approved',
    jd: 'Intern',
    assignedMentorId: req.user._id,
  })
    .select('fullName username jd assignedMentorId')
    .sort({ fullName: 1 });

  res.status(200).json(
    new ApiResponse(200, { interns }, 'Assigned interns retrieved')
  );
});

/**
 * POST /handover/:id/intern-tasks — Mentor delegates work to an assigned Intern.
 */
export const createInternTask = asyncHandler(async (req, res) => {
  const assignToUserId = String(req.body?.assignToUserId || '').trim();
  const notes = String(req.body?.notes || '').trim();
  const driveFolderLink = String(req.body?.driveFolderLink || '').trim();

  if (!assignToUserId) throw new ApiError(400, 'Select an intern');
  if (!notes) throw new ApiError(400, 'Task instructions are required');

  if (req.user.role !== 'tech_team' || req.user.jd === 'Intern') {
    throw new ApiError(403, 'Only mentors can assign intern tasks');
  }
  if (!MENTOR_ELIGIBLE_JDS.has(String(req.user.jd || ''))) {
    throw new ApiError(403, 'Only tech mentors can assign intern tasks');
  }

  const lead = await Lead.findOne({
    _id: req.params.id,
    stage: 'closed_sale',
    ...TECH_NON_EXPIRED_CLAUSE,
    ...TECH_CST_ACTIVE_CLAUSE,
  });
  if (!lead) throw new ApiError(404, 'Client not found');
  if (!isUserAssignedTech(lead, req.user._id)) {
    throw new ApiError(403, 'You can only assign interns on your projects');
  }

  const intern = await User.findOne({
    _id: assignToUserId,
    role: 'tech_team',
    status: 'approved',
    jd: 'Intern',
    assignedMentorId: req.user._id,
  }).select('_id fullName username jd assignedMentorId');
  if (!intern) {
    throw new ApiError(400, 'Assignee must be an Intern reporting to you');
  }

  if (!lead.handover) lead.handover = {};
  if (!isUserAssignedTech(lead, intern._id)) {
    if (!Array.isArray(lead.handover.assignedTechIds)) {
      lead.handover.assignedTechIds = [];
    }
    lead.handover.assignedTechIds.push(intern._id);
    if (!lead.handover.assignedTechId) {
      lead.handover.assignedTechId = intern._id;
    }
  }

  const task = {
    taskId: randomUUID(),
    assignedToUserId: intern._id,
    assignedToName: intern.fullName || intern.username || 'Intern',
    notes,
    driveFolderLink: driveFolderLink || null,
    createdBy: req.user._id,
    createdByName: req.user.fullName || req.user.username || 'Mentor',
    mentorJd: req.user.jd || null,
    createdAt: new Date(),
    status: 'Pending',
  };

  if (!Array.isArray(lead.handover.internTasks)) {
    lead.handover.internTasks = [];
  }
  lead.handover.internTasks.push(task);

  const activityRow = appendSilentInternTaskActivity({
    lead,
    intern,
    mentor: req.user,
    task,
    event: 'assigned',
    summary: `Task assigned to ${
      intern.fullName || intern.username || 'Intern'
    }`,
  });

  await lead.save();

  const payload = {
    leadId: String(lead._id),
    taskId: task.taskId,
    businessName: lead.businessName || 'Client',
    projectNumber: lead.handover?.projectNumber || null,
    notesPreview: notes.slice(0, 140),
    driveFolderLink: task.driveFolderLink,
    status: task.status,
    fromName: task.createdByName,
    mentorJd: task.mentorJd,
    at: task.createdAt,
  };
  emitToUser(String(intern._id), 'tech:intern-task', payload);

  await emitTechProjectSync(User, lead, {
    reason: 'intern-task',
    actorId: req.user._id,
    alsoNotifyUserIds: [String(intern._id)],
  });

  if (activityRow) {
    await emitToAllTechHeads(User, 'tech:intern-activity', {
      leadId: String(lead._id),
      businessName: lead.businessName || 'Client',
      projectNumber: lead.handover?.projectNumber || null,
      activityId: activityRow.activityId,
      event: 'assigned',
      status: task.status,
      internName: activityRow.internName,
      mentorName: activityRow.mentorName,
      mentorJd: activityRow.mentorJd,
      at: activityRow.createdAt,
    });
  }

  res.status(201).json(
    new ApiResponse(
      201,
      { lead: toTechSafeClient(lead), task },
      'Intern task assigned'
    )
  );
});

/**
 * PATCH /handover/:id/intern-tasks/:taskId/status
 * Intern: Start Work → In Progress; Submit Work → Submitted + link/note.
 */
export const updateInternTaskStatus = asyncHandler(async (req, res) => {
  const next = normalizeInternTaskStatus(req.body?.status);
  if (!next) {
    throw new ApiError(
      400,
      "status must be 'Pending', 'In Progress', or 'Submitted'"
    );
  }

  const submissionLink = String(req.body?.submissionLink || '').trim();
  const submissionNote = String(req.body?.submissionNote || '').trim();

  const lead = await Lead.findOne({
    _id: req.params.id,
    stage: 'closed_sale',
    ...TECH_NON_EXPIRED_CLAUSE,
    ...TECH_CST_ACTIVE_CLAUSE,
  });
  if (!lead) throw new ApiError(404, 'Client not found');
  if (!lead.handover) lead.handover = {};

  const tasks = Array.isArray(lead.handover.internTasks)
    ? lead.handover.internTasks
    : [];
  const task = tasks.find(
    (row) => String(row.taskId) === String(req.params.taskId)
  );
  if (!task) throw new ApiError(404, 'Intern task not found');

  const assigneeId = String(task.assignedToUserId || '');
  const isAssignee =
    req.user.role === 'tech_team' &&
    req.user.jd === 'Intern' &&
    assigneeId === String(req.user._id);
  const isMentor =
    req.user.role === 'tech_team' &&
    task.createdBy &&
    String(task.createdBy) === String(req.user._id);

  if (!isAssignee && !isMentor && req.user.role !== 'tech_head') {
    throw new ApiError(403, 'Not allowed to update this intern task');
  }

  const current = task.status || 'Pending';

  if (isAssignee) {
    if (
      next === 'In Progress' &&
      current !== 'Pending' &&
      current !== 'In Progress'
    ) {
      throw new ApiError(400, 'Can only start work from Pending');
    }
    if (next === 'Submitted') {
      if (current === 'Pending') {
        throw new ApiError(400, 'Start work before submitting');
      }
      const link = submissionLink || String(task.submissionLink || '').trim();
      if (!link) {
        throw new ApiError(
          400,
          'Paste your finished work link before submitting'
        );
      }
      task.submissionLink = link;
      task.submissionNote = submissionNote || null;
      task.submittedAt = new Date();
    }
    if (next === 'Pending') {
      throw new ApiError(400, 'Cannot move status back to Pending');
    }
  } else if (next === 'Submitted') {
    if (submissionLink) task.submissionLink = submissionLink;
    if (submissionNote) task.submissionNote = submissionNote;
    if (submissionLink || submissionNote) {
      task.submittedAt = task.submittedAt || new Date();
    }
  }

  task.status = next;
  lead.markModified('handover.internTasks');

  let activityRow = null;
  if (isAssignee && (next === 'In Progress' || next === 'Submitted')) {
    const event = next === 'Submitted' ? 'submitted' : 'started';
    activityRow = appendSilentInternTaskActivity({
      lead,
      intern: req.user,
      mentor: {
        _id: task.createdBy,
        fullName: task.createdByName,
        jd: task.mentorJd,
      },
      task,
      event,
      summary:
        next === 'Submitted'
          ? `${req.user.fullName || req.user.username || 'Intern'} submitted work`
          : `${req.user.fullName || req.user.username || 'Intern'} started work`,
    });
  }

  await lead.save();

  const notifyIds = new Set([assigneeId].filter(Boolean));
  if (task.createdBy) notifyIds.add(String(task.createdBy));

  await emitTechProjectSync(User, lead, {
    reason:
      next === 'Submitted' ? 'intern-task-submitted' : 'intern-task-status',
    actorId: req.user._id,
    alsoNotifyUserIds: [...notifyIds],
  });

  const fromName = req.user.fullName || req.user.username || 'Tech';
  const at = new Date();
  for (const uid of notifyIds) {
    if (uid === String(req.user._id)) continue;
    const isMentorNotify =
      next === 'Submitted' &&
      isAssignee &&
      task.createdBy &&
      uid === String(task.createdBy);
    emitToUser(uid, 'tech:intern-task', {
      leadId: String(lead._id),
      taskId: task.taskId,
      businessName: lead.businessName || 'Client',
      projectNumber: lead.handover?.projectNumber || null,
      status: next,
      fromName,
      at,
      statusUpdate: true,
      submitted: Boolean(isMentorNotify),
      submissionLink: task.submissionLink || null,
      notesPreview: isMentorNotify
        ? 'Intern submitted work'
        : undefined,
    });
  }

  if (activityRow) {
    await emitToAllTechHeads(User, 'tech:intern-activity', {
      leadId: String(lead._id),
      businessName: lead.businessName || 'Client',
      projectNumber: lead.handover?.projectNumber || null,
      activityId: activityRow.activityId,
      event: activityRow.event,
      status: task.status,
      internName: activityRow.internName,
      mentorName: activityRow.mentorName,
      mentorJd: activityRow.mentorJd,
      submissionLink: activityRow.submissionLink || null,
      at: activityRow.createdAt,
    });
  }

  res.status(200).json(
    new ApiResponse(
      200,
      { lead: toTechSafeClient(lead), task },
      next === 'Submitted' ? 'Work submitted' : 'Intern task status updated'
    )
  );
});

/**
 * GET /handover/my-intern-tasks — Intern inbox (privacy-safe).
 */
export const getMyInternTasks = asyncHandler(async (req, res) => {
  if (req.user.role !== 'tech_team' || req.user.jd !== 'Intern') {
    throw new ApiError(403, 'Intern tasks are only available to Interns');
  }

  const uid = req.user._id;
  const leads = await Lead.find({
    stage: 'closed_sale',
    ...TECH_NON_EXPIRED_CLAUSE,
    ...TECH_CST_ACTIVE_CLAUSE,
    'handover.internTasks.assignedToUserId': uid,
  })
    .select(
      'businessName handover.projectNumber handover.internTasks handover.cstStatus handover.techStatus'
    )
    .sort({ updatedAt: -1 });

  const tasks = [];
  for (const lead of leads) {
    const rows = Array.isArray(lead.handover?.internTasks)
      ? lead.handover.internTasks
      : [];
    for (const row of rows) {
      if (String(row.assignedToUserId) !== String(uid)) continue;
      tasks.push({
        taskId: row.taskId,
        leadId: String(lead._id),
        businessName: lead.businessName || 'Client',
        projectNumber:
          typeof lead.handover?.projectNumber === 'number' &&
          lead.handover.projectNumber > 0
            ? lead.handover.projectNumber
            : null,
        notes: row.notes || '',
        driveFolderLink: row.driveFolderLink || null,
        status: row.status || 'Pending',
        createdByName: row.createdByName || 'Mentor',
        mentorJd: row.mentorJd || null,
        createdAt: row.createdAt || null,
        submissionLink: row.submissionLink || null,
        submissionNote: row.submissionNote || null,
        submittedAt: row.submittedAt || null,
      });
    }
  }

  tasks.sort(
    (a, b) =>
      new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime()
  );

  res.status(200).json(
    new ApiResponse(200, { tasks }, 'My intern tasks retrieved')
  );
});

export const getMyProjects = asyncHandler(async (req, res) => {
  // Active queue: assigned + not Completed. Newest assignment first.
  const uid = req.user._id;
  let actor = req.user;
  if (req.user.jd === 'Intern' && req.user.assignedMentorId) {
    actor = await User.findById(req.user._id)
      .populate('assignedMentorId', 'jd fullName')
      .select('fullName username role jd assignedMentorId');
  }
  const workspaceJd = resolveTechWorkspaceJd(actor);

  const leads = await Lead.find({
    stage: 'closed_sale',
    ...TECH_NON_EXPIRED_CLAUSE,
    ...TECH_CST_ACTIVE_CLAUSE,
    'handover.cstStatus': {
      $in: ['assigned', 'in_progress', 'ongoing_seo'],
    },
    'handover.techStatus': { $ne: 'completed' },
    $or: [
      { 'handover.assignedTechIds': uid },
      { 'handover.assignedTechId': uid },
    ],
  })
    .select(MY_PROJECTS_SELECT)
    .populate({
      path: 'handover.assignedTechIds',
      select: 'fullName username role jd assignedMentorId',
      populate: { path: 'assignedMentorId', select: 'jd fullName' },
    })
    .populate({
      path: 'handover.assignedTechId',
      select: 'fullName username role jd assignedMentorId',
      populate: { path: 'assignedMentorId', select: 'jd fullName' },
    })
    .sort({ 'handover.assignedAt': -1, createdAt: -1 });

  const withUnread = attachUnreadCommentCount(
    leads,
    req.user._id,
    'tech_team'
  );
  const safe = withUnread.map((lead) => {
    const client = toMyProjectClient(lead, uid);
    const waiting =
      workspaceJd === 'SEO Expert' && isSeoWaitingForDeveloper(lead);
    client.waitingForDeveloper = waiting;
    client.seoActionsLocked = waiting;
    return client;
  });

  res.status(200).json(
    new ApiResponse(200, { leads: safe }, 'My projects retrieved')
  );
});

/**
 * GET /handover/my-projects/priority — active Priority Tasks for this specialist.
 */
export const getMyPriorityProjects = asyncHandler(async (req, res) => {
  const uid = req.user._id;

  const leads = await Lead.find({
    stage: 'closed_sale',
    ...TECH_NON_EXPIRED_CLAUSE,
    ...TECH_CST_ACTIVE_CLAUSE,
    'handover.isPriority': true,
    'handover.cstStatus': {
      $in: ['assigned', 'in_progress', 'ongoing_seo'],
    },
    'handover.techStatus': { $ne: 'completed' },
    $or: [
      { 'handover.assignedTechIds': uid },
      { 'handover.assignedTechId': uid },
    ],
  })
    .select(MY_PROJECTS_SELECT)
    .populate({
      path: 'handover.assignedTechIds',
      select: 'fullName username role jd assignedMentorId',
      populate: { path: 'assignedMentorId', select: 'jd fullName' },
    })
    .populate({
      path: 'handover.assignedTechId',
      select: 'fullName username role jd assignedMentorId',
      populate: { path: 'assignedMentorId', select: 'jd fullName' },
    })
    .sort({ 'handover.priorityAssignedAt': -1, 'handover.assignedAt': -1 });

  let actor = req.user;
  if (req.user.jd === 'Intern' && req.user.assignedMentorId) {
    actor = await User.findById(req.user._id)
      .populate('assignedMentorId', 'jd fullName')
      .select('fullName username role jd assignedMentorId');
  }
  const workspaceJd = resolveTechWorkspaceJd(actor);

  const withUnread = attachUnreadCommentCount(
    leads,
    req.user._id,
    'tech_team'
  );
  const safe = withUnread.map((lead) => {
    const client = toMyProjectClient(lead, uid);
    const waiting =
      workspaceJd === 'SEO Expert' && isSeoWaitingForDeveloper(lead);
    client.waitingForDeveloper = waiting;
    client.seoActionsLocked = waiting;
    return client;
  });

  res.status(200).json(
    new ApiResponse(200, { leads: safe }, 'Priority projects retrieved')
  );
});

/**
 * GET /handover/my-projects/completed — finished / handed-off work for specialists.
 */
export const getMyCompletedProjects = asyncHandler(async (req, res) => {
  const uid = req.user._id;

  const [handedOff, completedAssigned] = await Promise.all([
    Lead.find({
      stage: 'closed_sale',
      ...TECH_NON_EXPIRED_CLAUSE,
    ...TECH_CST_ACTIVE_CLAUSE,
      'handover.developerHandoffs.developerId': uid,
    })
      .select(MY_PROJECTS_SELECT)
      .sort({ 'handover.assignedAt': -1, updatedAt: -1 }),
    Lead.find({
      stage: 'closed_sale',
      ...TECH_NON_EXPIRED_CLAUSE,
    ...TECH_CST_ACTIVE_CLAUSE,
      $and: [
        {
          $or: [
            { 'handover.assignedTechIds': uid },
            { 'handover.assignedTechId': uid },
          ],
        },
        {
          $or: [
            { 'handover.techStatus': 'completed' },
            { 'handover.cstStatus': 'completed' },
          ],
        },
      ],
    })
      .select(MY_PROJECTS_SELECT)
      .sort({ 'handover.completedAt': -1, 'handover.assignedAt': -1 }),
  ]);

  const byId = new Map();
  for (const lead of [...handedOff, ...completedAssigned]) {
    byId.set(String(lead._id), lead);
  }
  const merged = [...byId.values()].sort((a, b) => {
    const aHandoffs = Array.isArray(a.handover?.developerHandoffs)
      ? a.handover.developerHandoffs
      : [];
    const bHandoffs = Array.isArray(b.handover?.developerHandoffs)
      ? b.handover.developerHandoffs
      : [];
    const aMine = aHandoffs
      .filter((h) => String(h.developerId) === String(uid))
      .map((h) => new Date(h.at || 0).getTime());
    const bMine = bHandoffs
      .filter((h) => String(h.developerId) === String(uid))
      .map((h) => new Date(h.at || 0).getTime());
    const aAt = Math.max(
      new Date(a.handover?.completedAt || 0).getTime(),
      aMine.length ? Math.max(...aMine) : 0,
      new Date(a.handover?.assignedAt || 0).getTime()
    );
    const bAt = Math.max(
      new Date(b.handover?.completedAt || 0).getTime(),
      bMine.length ? Math.max(...bMine) : 0,
      new Date(b.handover?.assignedAt || 0).getTime()
    );
    return bAt - aAt;
  });

  const withUnread = attachUnreadCommentCount(
    merged,
    req.user._id,
    'tech_team'
  );
  const safe = withUnread.map((lead) => {
    const client = toMyProjectClient(lead, uid);
    const handoffs = Array.isArray(lead.handover?.developerHandoffs)
      ? lead.handover.developerHandoffs
      : [];
    const mine = handoffs.find((h) => String(h.developerId) === String(uid));
    client.completedReason = mine
      ? 'Handed over to SEO (Ongoing SEO)'
      : 'Completed';
    client.completedAt =
      mine?.at || lead.handover?.completedAt || lead.updatedAt || null;
    return client;
  });

  res.status(200).json(
    new ApiResponse(200, { leads: safe }, 'Completed projects retrieved')
  );
});

/**
 * GET /handover/my-task-stats — Developer task history counters.
 */
export const getMyTaskStats = asyncHandler(async (req, res) => {
  const uid = req.user._id;
  const active = await Lead.find({
    stage: 'closed_sale',
    ...TECH_NON_EXPIRED_CLAUSE,
    ...TECH_CST_ACTIVE_CLAUSE,
    'handover.cstStatus': { $in: TECH_ACTIVE_STATUSES },
    $or: [
      { 'handover.assignedTechIds': uid },
      { 'handover.assignedTechId': uid },
    ],
  }).select('handover.techStatus handover.cstStatus');

  let pending = 0;
  let activeCompleted = 0;
  for (const lead of active) {
    const st = lead.handover?.techStatus || lead.handover?.cstStatus;
    if (st === 'completed') activeCompleted += 1;
    else pending += 1;
  }

  const handedOverCount = await Lead.countDocuments({
    stage: 'closed_sale',
    'handover.developerHandoffs.developerId': uid,
  });

  const totalTasks = active.length + handedOverCount;
  const tasksCompleted = activeCompleted + handedOverCount;

  res.status(200).json(
    new ApiResponse(
      200,
      {
        totalTasks,
        tasksPending: pending,
        tasksCompleted,
      },
      'Task stats retrieved'
    )
  );
});

/**
 * PATCH /handover/:id/confirm-keywords-ranked — SEO Expert check-state action.
 */
export const confirmKeywordsRanked = asyncHandler(async (req, res) => {
  const role = req.user.role;
  if (role !== 'tech_team' && role !== 'tech_head' && role !== 'super_admin') {
    throw new ApiError(403, 'Only Tech can confirm keyword rankings');
  }

  const lead = await Lead.findOne({
    _id: req.params.id,
    stage: 'closed_sale',
    ...TECH_NON_EXPIRED_CLAUSE,
    ...TECH_CST_ACTIVE_CLAUSE,
  });
  if (!lead) throw new ApiError(404, 'Client not found');

  if (role === 'tech_team') {
    if (!isUserAssignedTech(lead, req.user._id)) {
      throw new ApiError(403, 'You can only confirm keywords on your assigned clients');
    }
    // Populate mentor for Intern workspace JD resolution when available
    let actor = req.user;
    if (req.user.jd === 'Intern' && req.user.assignedMentorId) {
      actor = await User.findById(req.user._id)
        .populate('assignedMentorId', 'jd fullName')
        .select('fullName username role jd assignedMentorId');
    }
    if (resolveTechWorkspaceJd(actor) !== 'SEO Expert') {
      throw new ApiError(403, 'Only SEO Experts can confirm keywords ranked');
    }
    await ensureAssignedTechsPopulated(lead, User);
    if (isSeoWaitingForDeveloper(lead)) {
      throw new ApiError(403, SEO_WAITING_FOR_DEVELOPER_MSG);
    }
  }

  if (!lead.handover) lead.handover = {};
  const now = new Date();
  const name = req.user.fullName || req.user.username || 'SEO Expert';
  lead.handover.keywordsRankedConfirmation = {
    confirmed: true,
    confirmedAt: now,
    confirmedBy: req.user._id,
    confirmedByName: name,
  };
  // Reflect ranked state on Website SEO ops tracker
  lead.handover.websiteSeoOpsStatus = 'Completed';
  await lead.save();

  await emitToAllTechHeads(User, 'tech:keywords-ranked', {
    leadId: String(lead._id),
    businessName: lead.businessName || 'Client',
    projectNumber: lead.handover?.projectNumber || null,
    confirmedByName: name,
    at: now,
  });
  await emitTechProjectSync(User, lead, {
    reason: 'keywords-ranked',
    actorId: req.user._id,
  });

  const client = toTechSafeClient(lead);
  res.status(200).json(
    new ApiResponse(
      200,
      { lead: client },
      'Keywords ranked confirmation saved'
    )
  );
});

const MILESTONE_ORDER = {
  pending_review: 0,
  onboarded: 1,
  assigned: 2,
  in_progress: 3,
  ongoing_seo: 4,
  completed: 5,
};

/** Allowed transitions for Tech project status (role-refined below). */
const MILESTONE_NEXT = {
  // Developers: Pending → In Progress → Ongoing (SEO); others Start → In Progress
  assigned: ['in_progress', 'ongoing_seo'],
  in_progress: ['ongoing_seo', 'completed'],
  // SEO Experts may Start → In Progress after Developer handoff lands on Ongoing (SEO)
  ongoing_seo: ['in_progress', 'completed'],
};

export const updateMilestone = asyncHandler(async (req, res) => {
  const { milestone } = req.body;

  if (!['in_progress', 'ongoing_seo', 'completed'].includes(milestone)) {
    throw new ApiError(
      400,
      "milestone must be 'in_progress', 'ongoing_seo', or 'completed'"
    );
  }

  const lead = await Lead.findById(req.params.id);

  if (!lead) {
    throw new ApiError(404, 'Lead not found');
  }

  const role = req.user.role;
  const isTechHeadOrSa = role === 'tech_head' || role === 'super_admin';
  if (role === 'tech_team' && !isUserAssignedTech(lead, req.user._id)) {
    throw new ApiError(
      403,
      'You can only update milestones on your assigned projects'
    );
  }
  if (role !== 'tech_team' && !isTechHeadOrSa) {
    throw new ApiError(403, 'Not allowed to update project status');
  }

  let workspaceJd = null;
  if (role === 'tech_team') {
    let actorForJd = req.user;
    if (req.user.jd === 'Intern') {
      actorForJd = await User.findById(req.user._id)
        .select('fullName username role jd assignedMentorId')
        .populate('assignedMentorId', 'jd fullName');
    }
    workspaceJd = resolveTechWorkspaceJd(actorForJd);
  }

  const current =
    lead.handover.techStatus || lead.handover.cstStatus || 'assigned';
  let allowed = MILESTONE_NEXT[current] || [];
  // Developers: Pending → In Progress → Ongoing (SEO) only — no skip / Completed
  if (workspaceJd === 'Developer') {
    allowed =
      current === 'assigned'
        ? allowed.filter((m) => m === 'in_progress')
        : allowed.filter((m) => m === 'ongoing_seo');
  }
  // SEO Experts: Start in Progress + Task Completed only (no SEO handoff)
  if (workspaceJd === 'SEO Expert') {
    allowed = allowed.filter((m) => m === 'in_progress' || m === 'completed');
  }
  if (!allowed.includes(milestone)) {
    throw new ApiError(
      400,
      `Invalid transition: cannot move from '${current}' to '${milestone}'`
    );
  }

  // Developer must save Website URL before handing off to Ongoing (SEO)
  if (
    workspaceJd === 'Developer' &&
    milestone === 'ongoing_seo' &&
    !String(lead.handover?.developedWebsiteUrl || '').trim()
  ) {
    throw new ApiError(
      400,
      'Please enter and save the Website URL before moving to Ongoing SEO'
    );
  }

  // SEO Expert cannot advance status while a co-assigned Developer still owns build
  if (workspaceJd === 'SEO Expert') {
    await ensureAssignedTechsPopulated(lead, User);
    if (isSeoWaitingForDeveloper(lead)) {
      throw new ApiError(403, SEO_WAITING_FOR_DEVELOPER_MSG);
    }
  }

  lead.handover.cstStatus = milestone;
  lead.handover.techStatus = milestone;

  if (milestone === 'completed') {
    lead.handover.completedAt = new Date();
  }

  let actor = null;
  if (role === 'tech_team') {
    actor = await User.findById(req.user._id).select(
      'fullName username role jd assignedMentorId'
    );
    if (actor?.assignedMentorId) {
      await actor.populate('assignedMentorId', 'jd fullName username');
    }
    await appendInternActivityIfNeeded({
      lead,
      actor: actor || req.user,
      type: 'status',
      summary: `Status → ${milestone}`,
      User,
    });
  }

  const priorAssigneeIds = getAssignedTechIdList(lead);

  let seoHandover = {
    handedOver: false,
    needsTechHeadAttention: false,
    seoAssignees: [],
  };
  if (milestone === 'ongoing_seo' && role === 'tech_team') {
    seoHandover = await applyDeveloperToSeoHandover(
      lead,
      actor || req.user,
      User
    );
  }

  await lead.save();

  await lead.populate([
    { path: 'handover.assignedTechId', select: 'fullName username role jd' },
    { path: 'handover.assignedTechIds', select: 'fullName username role jd' },
  ]);

  // Real-time Tech Status sync → CST (no internal notes / intern logs)
  const statusPayload = {
    leadId: String(lead._id),
    businessName: lead.businessName || 'Client',
    cstStatus: lead.handover.cstStatus,
    techStatus: lead.handover.techStatus,
    websiteSeoOpsStatus: lead.handover.websiteSeoOpsStatus || null,
    projectNumber: lead.handover.projectNumber || null,
    at: new Date(),
  };
  const cstManagers = await User.find({
    role: 'cst_manager',
    status: 'approved',
  }).select('_id');
  for (const u of cstManagers) {
    emitToUser(u._id, 'tech:status-updated', statusPayload);
  }
  await emitToAllTechHeads(User, 'tech:status-updated', statusPayload);
  // Specialists on this project (incl. pre-handoff Developers) need live unlock
  for (const uid of new Set([...priorAssigneeIds, ...getAssignedTechIdList(lead)])) {
    emitToUser(uid, 'tech:status-updated', statusPayload);
  }

  await emitTechProjectSync(User, lead, {
    reason: seoHandover.handedOver ? 'seo-handover' : 'milestone',
    actorId: req.user._id,
    alsoNotifyUserIds: priorAssigneeIds,
  });

  if (seoHandover.handedOver) {
    const handoverPayload = {
      leadId: String(lead._id),
      businessName: lead.businessName || 'Client',
      projectNumber: lead.handover.projectNumber || null,
      websiteSeoOpsStatus: lead.handover.websiteSeoOpsStatus,
      needsTechHeadAttention: seoHandover.needsTechHeadAttention,
      seoNames: seoHandover.seoAssignees.map(
        (s) => s.fullName || s.username || 'SEO'
      ),
      fromName:
        actor?.fullName || actor?.username || req.user.fullName || 'Developer',
      at: new Date(),
    };
    await emitToAllTechHeads(User, 'tech:seo-handover', handoverPayload);
    for (const seo of seoHandover.seoAssignees) {
      emitToUser(String(seo._id), 'tech:seo-handover', handoverPayload);
    }
  }

  const message = seoHandover.handedOver
    ? seoHandover.seoAssignees.length
      ? seoHandover.needsTechHeadAttention
        ? 'Ongoing (SEO) — handed to designated SEO; Tech Head notified'
        : 'Ongoing (SEO) — project handed over to SEO Expert'
      : 'Ongoing (SEO) — Developers removed; Tech Head must assign an SEO Expert'
    : 'Milestone updated successfully';

  res.status(200).json(
    new ApiResponse(
      200,
      {
        lead: toTechSafeClient(lead),
        seoHandover: seoHandover.handedOver
          ? {
              needsTechHeadAttention: seoHandover.needsTechHeadAttention,
              seoAssigneeIds: seoHandover.seoAssignees.map((s) => String(s._id)),
            }
          : null,
      },
      message
    )
  );
});

const VALID_CST_STATUSES = [
  'awaiting_handover',
  'pending_review',
  'onboarded',
  'assigned',
  'in_progress',
  'ongoing_seo',
  'completed',
];

export const reassignHandover = asyncHandler(async (req, res) => {
  const { techId, assignedTechId, cstStatus, milestone, overrideReason } =
    req.body;

  if (!overrideReason || !String(overrideReason).trim()) {
    throw new ApiError(400, 'overrideReason is required for audit');
  }

  const nextTechId = techId || assignedTechId;
  const nextStatus = cstStatus || milestone;

  if (!nextTechId && !nextStatus) {
    throw new ApiError(
      400,
      'Provide assignedTechId (or techId) and/or cstStatus (or milestone) to override'
    );
  }

  if (nextStatus && !VALID_CST_STATUSES.includes(nextStatus)) {
    throw new ApiError(
      400,
      `cstStatus must be one of: ${VALID_CST_STATUSES.join(', ')}`
    );
  }

  const lead = await Lead.findById(req.params.id);

  if (!lead) {
    throw new ApiError(404, 'Lead not found');
  }

  if (lead.stage !== 'closed_sale') {
    throw new ApiError(400, 'Only closed sales support handover overrides');
  }

  if (!lead.handover) {
    lead.handover = {
      cstStatus: 'pending_review',
      assignedTechId: null,
      assignedAt: null,
      completedAt: null,
      overrideLog: [],
    };
  }

  if (!Array.isArray(lead.handover.overrideLog)) {
    lead.handover.overrideLog = [];
  }

  const priorOverrideAssignees = getAssignedTechIdList(lead);

  if (nextTechId) {
    const tech = await User.findById(nextTechId);

    if (!tech || tech.role !== 'tech_team' || tech.status !== 'approved') {
      throw new ApiError(400, 'techId must be an approved tech_team user');
    }

    lead.handover.assignedTechId = tech._id;
    if (!lead.handover.assignedAt) {
      lead.handover.assignedAt = new Date();
    }
  }

  if (nextStatus) {
    lead.handover.cstStatus = nextStatus;
    if (
      ['assigned', 'in_progress', 'ongoing_seo', 'completed'].includes(
        nextStatus
      )
    ) {
      lead.handover.techStatus = nextStatus;
    } else if (
      nextStatus === 'pending_review' ||
      nextStatus === 'onboarded' ||
      nextStatus === 'awaiting_handover'
    ) {
      lead.handover.techStatus = null;
    }

    if (nextStatus === 'completed') {
      lead.handover.completedAt = new Date();
    } else {
      // Forced backward / off completed clears completion timestamp
      lead.handover.completedAt = null;
    }

    if (nextStatus === 'onboarded' && !lead.handover.onboardedAt) {
      lead.handover.onboardedAt = new Date();
    }
    if (nextStatus === 'pending_review' || nextStatus === 'awaiting_handover') {
      lead.handover.onboardedAt = null;
    }
  }

  lead.handover.overrideLog.push({
    by: req.user._id,
    reason: String(overrideReason).trim(),
    at: new Date(),
  });

  await lead.save();

  if (
    lead.handover?.cstStatus &&
    ['onboarded', 'assigned', 'in_progress', 'ongoing_seo', 'completed'].includes(
      lead.handover.cstStatus
    )
  ) {
    await ensureLeadProjectNumber(lead);
  }

  await emitTechProjectSync(User, lead, {
    reason: 'override',
    actorId: req.user._id,
    alsoNotifyUserIds: priorOverrideAssignees,
  });

  res
    .status(200)
    .json(new ApiResponse(200, { lead }, 'Handover override applied'));
});
