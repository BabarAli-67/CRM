import dayjs from 'dayjs';
import utc from 'dayjs/plugin/utc.js';
import timezone from 'dayjs/plugin/timezone.js';
import asyncHandler from '../utils/asyncHandler.util.js';
import { ApiError } from '../utils/apiError.util.js';
import { ApiResponse } from '../utils/apiResponse.util.js';
import Callback from '../models/callback.model.js';
import Lead from '../models/lead.model.js';
import User from '../models/user.model.js';
import { TZ, resolvePktMonthRange } from '../utils/shiftTime.util.js';
import {
  getTargetsByUserIds,
  progressPercent,
  remainingAmount,
  upsertSalesTarget,
} from '../services/salesTarget.service.js';

dayjs.extend(utc);
dayjs.extend(timezone);

/** Admin Month-End Report — month/year ints → PKT window (shared helper). */
const resolveMonthRange = (month, year) => {
  const nowPkt = dayjs().tz(TZ);
  const m = month !== undefined && month !== '' ? Number(month) : nowPkt.month() + 1;
  const y = year !== undefined && year !== '' ? Number(year) : nowPkt.year();

  if (!Number.isInteger(m) || m < 1 || m > 12) {
    throw new ApiError(400, 'month must be an integer between 1 and 12');
  }
  if (!Number.isInteger(y) || y < 2000 || y > 2100) {
    throw new ApiError(400, 'year must be a valid 4-digit year');
  }

  const yyyyMm = `${y}-${String(m).padStart(2, '0')}`;
  let range;
  try {
    range = resolvePktMonthRange(yyyyMm);
  } catch {
    throw new ApiError(400, 'month must be a valid calendar month');
  }

  return {
    month: m,
    year: y,
    start: range.start,
    end: range.end,
  };
};

const userLookup = (localField, as) => [
  {
    $lookup: {
      from: 'users',
      localField,
      foreignField: '_id',
      as,
    },
  },
  {
    $unwind: {
      path: `$${as}`,
      preserveNullAndEmptyArrays: true,
    },
  },
];

/** Merge approved directory users with period stats so zero-activity accounts still appear. */
const mergeMonthlyDirectory = (users, statsRows, idKey, defaults) => {
  const statsMap = new Map(
    (Array.isArray(statsRows) ? statsRows : []).map((row) => [
      String(row[idKey]),
      row,
    ])
  );

  return (Array.isArray(users) ? users : [])
    .map((user) => {
      const id = String(user._id);
      const stats = statsMap.get(id) || {};
      return {
        ...defaults,
        ...stats,
        [idKey]: user._id,
        fullName: user.fullName || null,
        username: user.username || null,
        email: user.username || user.email || null,
      };
    })
    .sort((a, b) => {
      const metricKeys = Object.keys(defaults);
      for (const key of metricKeys) {
        const diff = (Number(b[key]) || 0) - (Number(a[key]) || 0);
        if (diff !== 0) return diff;
      }
      const nameA = String(a.fullName || a.username || '').toLowerCase();
      const nameB = String(b.fullName || b.username || '').toLowerCase();
      return nameA.localeCompare(nameB);
    });
};

export const getMonthlyReport = asyncHandler(async (req, res) => {
  const { start, end, month, year } = resolveMonthRange(
    req.query.month,
    req.query.year
  );

  const closedMatch = {
    stage: 'closed_sale',
    closedAt: { $gte: start, $lt: end },
  };

  const userSelect = '_id fullName username email role jd status';

  const [
    agentUsers,
    closerUsers,
    techUsers,
    techHeadUsers,
    internUsers,
    agentStats,
    closerStats,
    techStats,
    techHeadIncomingCount,
    techHeadAssignedActiveCount,
    techHeadCompletedCount,
    internStats,
  ] = await Promise.all([
    User.find({ role: 'sales_agent', status: 'approved' })
      .select(userSelect)
      .lean(),
    User.find({ role: 'closer', status: 'approved' })
      .select(userSelect)
      .lean(),
    User.find({
      role: 'tech_team',
      status: 'approved',
      jd: { $nin: ['Intern'] },
    })
      .select(userSelect)
      .lean(),
    User.find({ role: 'tech_head', status: 'approved' })
      .select(userSelect)
      .lean(),
    User.find({ role: 'tech_team', status: 'approved', jd: 'Intern' })
      .select(userSelect)
      .lean(),

    Lead.aggregate([
      { $match: { ...closedMatch, agentId: { $ne: null } } },
      {
        $group: {
          _id: '$agentId',
          closedCount: { $sum: 1 },
          totalSalesAmount: {
            $sum: {
              $ifNull: ['$paymentOffered', { $ifNull: ['$salesAmount', 0] }],
            },
          },
        },
      },
      {
        $project: {
          _id: 0,
          agentId: '$_id',
          closedCount: 1,
          totalSalesAmount: 1,
        },
      },
    ]),

    Lead.aggregate([
      { $match: { ...closedMatch, closerId: { $ne: null } } },
      {
        $group: {
          _id: '$closerId',
          closedCount: { $sum: 1 },
          totalSalesAmount: {
            $sum: {
              $ifNull: ['$paymentOffered', { $ifNull: ['$salesAmount', 0] }],
            },
          },
        },
      },
      {
        $project: {
          _id: 0,
          closerId: '$_id',
          closedCount: 1,
          totalSalesAmount: 1,
        },
      },
    ]),

    // Schema stores milestone progress on handover.cstStatus (not a separate milestone field)
    Lead.aggregate([
      {
        $match: {
          'handover.cstStatus': 'completed',
          'handover.assignedTechId': { $ne: null },
          'handover.completedAt': { $gte: start, $lt: end },
          'handover.assignedAt': { $ne: null },
        },
      },
      {
        $group: {
          _id: '$handover.assignedTechId',
          completedCount: { $sum: 1 },
          avgCompletionMs: {
            $avg: {
              $subtract: ['$handover.completedAt', '$handover.assignedAt'],
            },
          },
        },
      },
      {
        $project: {
          _id: 0,
          techId: '$_id',
          completedCount: 1,
          avgCompletionMs: { $round: ['$avgCompletionMs', 0] },
          avgCompletionHours: {
            $round: [{ $divide: ['$avgCompletionMs', 1000 * 60 * 60] }, 2],
          },
        },
      },
    ]),

    // Tech Head lifecycle (selected PKT month) — Incoming Queue:
    // closed-sale handovers that arrived for Tech review, not yet assigned to a
    // specialist, and not completed. Safe when optional timestamps are missing.
    Lead.countDocuments({
      stage: 'closed_sale',
      $and: [
        {
          $nor: [
            { 'handover.cstStatus': 'completed' },
            { 'handover.techStatus': 'completed' },
          ],
        },
        {
          $nor: [
            { 'handover.assignedTechId': { $ne: null } },
            { 'handover.assignedTechIds.0': { $exists: true } },
          ],
        },
        {
          $or: [
            { 'handover.handedOverAt': { $gte: start, $lt: end } },
            { 'handover.onboardedAt': { $gte: start, $lt: end } },
            { closedAt: { $gte: start, $lt: end } },
          ],
        },
      ],
    }),

    // Tech Head lifecycle — Assigned Projects (specialist assigned, still active).
    Lead.countDocuments({
      stage: 'closed_sale',
      $and: [
        {
          $nor: [
            { 'handover.cstStatus': 'completed' },
            { 'handover.techStatus': 'completed' },
          ],
        },
        {
          $or: [
            { 'handover.assignedTechId': { $ne: null } },
            { 'handover.assignedTechIds.0': { $exists: true } },
          ],
        },
        {
          $or: [
            {
              'handover.cstStatus': {
                $in: ['assigned', 'in_progress', 'ongoing_seo', 'onboarded'],
              },
            },
            {
              'handover.techStatus': {
                $in: ['assigned', 'in_progress', 'ongoing_seo'],
              },
            },
          ],
        },
        {
          $or: [
            { 'handover.assignedAt': { $gte: start, $lt: end } },
            {
              $and: [
                {
                  $or: [
                    { 'handover.assignedAt': null },
                    { 'handover.assignedAt': { $exists: false } },
                  ],
                },
                {
                  $or: [
                    { 'handover.handedOverAt': { $gte: start, $lt: end } },
                    { 'handover.onboardedAt': { $gte: start, $lt: end } },
                    { closedAt: { $gte: start, $lt: end } },
                  ],
                },
              ],
            },
          ],
        },
      ],
    }),

    // Tech Head lifecycle — Completed Projects in the selected PKT month.
    Lead.countDocuments({
      stage: 'closed_sale',
      $and: [
        {
          $or: [
            { 'handover.cstStatus': 'completed' },
            { 'handover.techStatus': 'completed' },
          ],
        },
        {
          $or: [
            { 'handover.completedAt': { $gte: start, $lt: end } },
            {
              $and: [
                {
                  $or: [
                    { 'handover.completedAt': null },
                    { 'handover.completedAt': { $exists: false } },
                  ],
                },
                {
                  $or: [
                    { 'handover.assignedAt': { $gte: start, $lt: end } },
                    { 'handover.handedOverAt': { $gte: start, $lt: end } },
                    { closedAt: { $gte: start, $lt: end } },
                  ],
                },
              ],
            },
          ],
        },
      ],
    }),

    // Intern mentor tasks scoped to the selected PKT month.
    Lead.aggregate([
      { $match: { 'handover.internTasks.0': { $exists: true } } },
      { $unwind: '$handover.internTasks' },
      {
        $match: {
          'handover.internTasks.assignedToUserId': { $ne: null },
          $or: [
            {
              'handover.internTasks.createdAt': { $gte: start, $lt: end },
            },
            {
              'handover.internTasks.submittedAt': { $gte: start, $lt: end },
            },
          ],
        },
      },
      {
        $group: {
          _id: '$handover.internTasks.assignedToUserId',
          assignedCount: {
            $sum: {
              $cond: [
                {
                  $and: [
                    { $gte: ['$handover.internTasks.createdAt', start] },
                    { $lt: ['$handover.internTasks.createdAt', end] },
                  ],
                },
                1,
                0,
              ],
            },
          },
          completedCount: {
            $sum: {
              $cond: [
                {
                  $and: [
                    { $eq: ['$handover.internTasks.status', 'Submitted'] },
                    {
                      $gte: ['$handover.internTasks.submittedAt', start],
                    },
                    { $lt: ['$handover.internTasks.submittedAt', end] },
                  ],
                },
                1,
                0,
              ],
            },
          },
          pendingCount: {
            $sum: {
              $cond: [
                {
                  $and: [
                    { $eq: ['$handover.internTasks.status', 'Pending'] },
                    { $gte: ['$handover.internTasks.createdAt', start] },
                    { $lt: ['$handover.internTasks.createdAt', end] },
                  ],
                },
                1,
                0,
              ],
            },
          },
          inProgressCount: {
            $sum: {
              $cond: [
                {
                  $and: [
                    {
                      $eq: ['$handover.internTasks.status', 'In Progress'],
                    },
                    { $gte: ['$handover.internTasks.createdAt', start] },
                    { $lt: ['$handover.internTasks.createdAt', end] },
                  ],
                },
                1,
                0,
              ],
            },
          },
          avgCompletionMs: {
            $avg: {
              $cond: [
                {
                  $and: [
                    { $eq: ['$handover.internTasks.status', 'Submitted'] },
                    {
                      $gte: ['$handover.internTasks.submittedAt', start],
                    },
                    { $lt: ['$handover.internTasks.submittedAt', end] },
                    { $ne: ['$handover.internTasks.createdAt', null] },
                    { $ne: ['$handover.internTasks.submittedAt', null] },
                  ],
                },
                {
                  $subtract: [
                    '$handover.internTasks.submittedAt',
                    '$handover.internTasks.createdAt',
                  ],
                },
                null,
              ],
            },
          },
        },
      },
      {
        $project: {
          _id: 0,
          internId: '$_id',
          assignedCount: 1,
          completedCount: 1,
          pendingCount: 1,
          inProgressCount: 1,
          avgCompletionMs: {
            $cond: [
              { $eq: [{ $type: '$avgCompletionMs' }, 'missing'] },
              null,
              { $round: ['$avgCompletionMs', 0] },
            ],
          },
          avgCompletionHours: {
            $cond: [
              {
                $or: [
                  { $eq: [{ $type: '$avgCompletionMs' }, 'missing'] },
                  { $eq: ['$avgCompletionMs', null] },
                ],
              },
              null,
              {
                $round: [
                  { $divide: ['$avgCompletionMs', 1000 * 60 * 60] },
                  2,
                ],
              },
            ],
          },
        },
      },
    ]),
  ]);

  const perAgent = mergeMonthlyDirectory(agentUsers, agentStats, 'agentId', {
    closedCount: 0,
    totalSalesAmount: 0,
  });
  const perCloser = mergeMonthlyDirectory(closerUsers, closerStats, 'closerId', {
    closedCount: 0,
    totalSalesAmount: 0,
  });
  const perTech = mergeMonthlyDirectory(techUsers, techStats, 'techId', {
    completedCount: 0,
    avgCompletionMs: null,
    avgCompletionHours: null,
  });
  // Tech Head section shows the department lifecycle for the selected month.
  // Counts are period-scoped and stamped onto each approved Tech Head row.
  const techHeadLifecycle = {
    incomingQueueCount: Number(techHeadIncomingCount) || 0,
    assignedProjectsCount: Number(techHeadAssignedActiveCount) || 0,
    completedProjectsCount: Number(techHeadCompletedCount) || 0,
  };
  const perTechHead = mergeMonthlyDirectory(techHeadUsers, [], 'techHeadId', {
    incomingQueueCount: 0,
    assignedProjectsCount: 0,
    completedProjectsCount: 0,
  }).map((row) => ({
    ...row,
    ...techHeadLifecycle,
  }));
  const perIntern = mergeMonthlyDirectory(internUsers, internStats, 'internId', {
    assignedCount: 0,
    completedCount: 0,
    pendingCount: 0,
    inProgressCount: 0,
    avgCompletionMs: null,
    avgCompletionHours: null,
  });

  res.status(200).json(
    new ApiResponse(
      200,
      {
        period: { month, year, timezone: TZ, start, end },
        perAgent,
        perCloser,
        perTechHead,
        perTech,
        perIntern,
      },
      'Monthly performance report retrieved'
    )
  );
});

const SALES_RANGE_PRESETS = new Set(['today', 'week', 'month', 'custom']);

/** Resolve PKT [start, end) window for Sales department filters. */
const resolveSalesDepartmentRange = (query = {}) => {
  const preset = String(query.preset || 'month').trim().toLowerCase();
  if (!SALES_RANGE_PRESETS.has(preset)) {
    throw new ApiError(
      400,
      "preset must be one of: today, week, month, custom"
    );
  }

  const nowPkt = dayjs().tz(TZ);

  if (preset === 'today') {
    const start = nowPkt.startOf('day');
    return {
      preset,
      start: start.toDate(),
      end: start.add(1, 'day').toDate(),
      label: start.format('YYYY-MM-DD'),
    };
  }

  if (preset === 'week') {
    // Monday-start week in Asia/Karachi (matches Callbacks Monitor)
    const monday = nowPkt.startOf('day').subtract((nowPkt.day() + 6) % 7, 'day');
    return {
      preset,
      start: monday.toDate(),
      end: monday.add(7, 'day').toDate(),
      label: `${monday.format('YYYY-MM-DD')} → ${monday
        .add(6, 'day')
        .format('YYYY-MM-DD')}`,
    };
  }

  if (preset === 'month') {
    const start = nowPkt.startOf('month');
    return {
      preset,
      start: start.toDate(),
      end: start.add(1, 'month').toDate(),
      label: start.format('YYYY-MM'),
    };
  }

  const fromRaw = String(query.from || '').trim();
  const toRaw = String(query.to || '').trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(fromRaw) || !/^\d{4}-\d{2}-\d{2}$/.test(toRaw)) {
    throw new ApiError(400, 'custom range requires from and to as YYYY-MM-DD');
  }
  const from = dayjs.tz(fromRaw, 'YYYY-MM-DD', TZ).startOf('day');
  const to = dayjs.tz(toRaw, 'YYYY-MM-DD', TZ).startOf('day');
  if (!from.isValid() || !to.isValid()) {
    throw new ApiError(400, 'from and to must be valid calendar dates');
  }
  if (to.isBefore(from)) {
    throw new ApiError(400, 'to must be on or after from');
  }

  return {
    preset,
    start: from.toDate(),
    end: to.add(1, 'day').toDate(),
    label: `${from.format('YYYY-MM-DD')} → ${to.format('YYYY-MM-DD')}`,
  };
};

const money = (value) => Math.max(0, Number(value) || 0);

const inRange = (value, start, end) => {
  if (!value) return false;
  const ms = new Date(value).getTime();
  if (Number.isNaN(ms)) return false;
  return ms >= start.getTime() && ms < end.getTime();
};

/** Closer handoff seed rows have no CST service; CST adds always set service. */
const isCstUpsellLedgerRow = (row) => Boolean(String(row?.service || '').trim());

const closerUpsellAmount = (upscale) => {
  if (!upscale?.enabled) return 0;
  if (upscale.offered != null) return money(upscale.offered);
  if (upscale.price != null) return money(upscale.price);
  return money(upscale.received);
};

/**
 * GET /reports/sales-department
 * Super Admin + Auditor (read-only GET) — Sales Agents & Closers performance.
 */
export const getSalesDepartmentReport = asyncHandler(async (req, res) => {
  const range = resolveSalesDepartmentRange(req.query);
  const { start, end, preset, label } = range;

  const [
    agents,
    closers,
    callbackRows,
    leadCreateRows,
    closedLeads,
    cstActivityLeads,
  ] = await Promise.all([
    User.find({ role: 'sales_agent', status: 'approved' })
      .select('_id fullName username')
      .sort({ fullName: 1, username: 1 })
      .lean(),
    User.find({ role: 'closer', status: 'approved' })
      .select('_id fullName username')
      .sort({ fullName: 1, username: 1 })
      .lean(),
    Callback.aggregate([
      {
        $match: {
          agentId: { $ne: null },
          createdAt: { $gte: start, $lt: end },
        },
      },
      { $group: { _id: '$agentId', callbacks: { $sum: 1 } } },
    ]),
    Lead.aggregate([
      {
        $match: {
          agentId: { $ne: null },
          createdAt: { $gte: start, $lt: end },
        },
      },
      { $group: { _id: '$agentId', leads: { $sum: 1 } } },
    ]),
    Lead.find({
      stage: 'closed_sale',
      closedAt: { $gte: start, $lt: end },
    })
      .select(
        'agentId closerId closedBy paymentOffered salesAmount handover.upscale'
      )
      .lean(),
    Lead.find({
      stage: 'closed_sale',
      $or: [
        { 'handover.upsellLedger.createdAt': { $gte: start, $lt: end } },
        { 'handover.retention.history.paidAt': { $gte: start, $lt: end } },
      ],
    })
      .select('handover.upsellLedger handover.retention.history')
      .lean(),
  ]);

  const callbackMap = new Map(
    callbackRows.map((row) => [String(row._id), row.callbacks || 0])
  );
  const leadMap = new Map(
    leadCreateRows.map((row) => [String(row._id), row.leads || 0])
  );

  const agentSalesMap = new Map();
  const closerSalesMap = new Map();
  const closerIdSet = new Set(closers.map((u) => String(u._id)));

  /** Prefer assigned closerId; fall back to closedBy when that user is a Closer. */
  const resolveCloserOwnerId = (lead) => {
    const fromCloser = lead?.closerId?._id || lead?.closerId;
    if (fromCloser) {
      const id = String(fromCloser);
      if (closerIdSet.has(id)) return id;
    }
    const fromClosedBy = lead?.closedBy?._id || lead?.closedBy;
    if (fromClosedBy) {
      const id = String(fromClosedBy);
      if (closerIdSet.has(id)) return id;
    }
    return null;
  };

  let totalClosedSales = 0;
  let closerDealsCount = 0;
  let baseSalesRevenue = 0;
  let closerUpsellRevenue = 0;

  for (const lead of closedLeads) {
    totalClosedSales += 1;
    const baseRevenue = money(
      lead.paymentOffered != null ? lead.paymentOffered : lead.salesAmount
    );
    baseSalesRevenue += baseRevenue;

    const upsellRevenue = closerUpsellAmount(lead.handover?.upscale);
    closerUpsellRevenue += upsellRevenue;

    const agentKey = lead.agentId
      ? String(lead.agentId?._id || lead.agentId)
      : null;

    if (agentKey) {
      const prev = agentSalesMap.get(agentKey) || {
        sales: 0,
        revenue: 0,
        upsellRevenue: 0,
        upsellCount: 0,
      };
      prev.sales += 1;
      // Target Achieved uses base only — never upsell.
      prev.revenue += baseRevenue;
      agentSalesMap.set(agentKey, prev);
    }

    const closerKey = resolveCloserOwnerId(lead);
    if (closerKey) {
      closerDealsCount += 1;
      const prev = closerSalesMap.get(closerKey) || {
        salesClosed: 0,
        revenue: 0,
        upsellRevenue: 0,
        upsellCount: 0,
      };
      prev.salesClosed += 1;
      // Target Achieved uses base only — never upsell.
      prev.revenue += baseRevenue;
      closerSalesMap.set(closerKey, prev);
    }

    // Closer upsells attribute to the Closer and to the originating Sales Agent.
    if (upsellRevenue > 0) {
      if (closerKey) {
        const prev = closerSalesMap.get(closerKey);
        prev.upsellRevenue += upsellRevenue;
        prev.upsellCount += 1;
        closerSalesMap.set(closerKey, prev);
      }
      if (agentKey) {
        const prev = agentSalesMap.get(agentKey) || {
          sales: 0,
          revenue: 0,
          upsellRevenue: 0,
          upsellCount: 0,
        };
        prev.upsellRevenue += upsellRevenue;
        prev.upsellCount += 1;
        agentSalesMap.set(agentKey, prev);
      }
    }
  }

  let cstUpsellRevenue = 0;
  let cstRetentionRevenue = 0;

  for (const lead of cstActivityLeads) {
    const ledger = Array.isArray(lead.handover?.upsellLedger)
      ? lead.handover.upsellLedger
      : [];
    for (const row of ledger) {
      if (!isCstUpsellLedgerRow(row)) continue;
      if (!inRange(row.createdAt, start, end)) continue;
      cstUpsellRevenue += money(row.totalAmount);
    }

    const history = Array.isArray(lead.handover?.retention?.history)
      ? lead.handover.retention.history
      : [];
    for (const row of history) {
      if (!inRange(row.paidAt, start, end)) continue;
      cstRetentionRevenue += money(row.amount);
    }
  }

  const totalCallbacks = callbackRows.reduce(
    (sum, row) => sum + (row.callbacks || 0),
    0
  );
  const totalLeads = leadCreateRows.reduce(
    (sum, row) => sum + (row.leads || 0),
    0
  );
  const totalRevenue = baseSalesRevenue + closerUpsellRevenue;

  /** Monthly target period = PKT calendar month that contains range.start. */
  const targetPeriodKey = dayjs(start).tz(TZ).format('YYYY-MM');
  const targetMap = await getTargetsByUserIds(
    [...agents, ...closers].map((u) => u._id),
    targetPeriodKey
  );

  const withTargetFields = (row, revenue) => {
    const assigned = targetMap.get(String(row.userId)) || 0;
    const achieved = money(revenue);
    return {
      ...row,
      targetPeriodKey,
      targetAssigned: assigned,
      targetAchieved: achieved,
      targetRemaining: remainingAmount(achieved, assigned),
      targetProgressPercent: progressPercent(achieved, assigned),
    };
  };

  const agentRows = agents.map((user) => {
    const id = String(user._id);
    const sales = agentSalesMap.get(id) || {
      sales: 0,
      revenue: 0,
      upsellRevenue: 0,
      upsellCount: 0,
    };
    return withTargetFields(
      {
        userId: user._id,
        fullName: user.fullName || null,
        username: user.username || null,
        callbacks: callbackMap.get(id) || 0,
        leads: leadMap.get(id) || 0,
        sales: sales.sales,
        revenue: sales.revenue,
        upsellRevenue: sales.upsellRevenue || 0,
        upsellCount: sales.upsellCount || 0,
      },
      sales.revenue
    );
  });

  const closerRows = closers.map((user) => {
    const id = String(user._id);
    const sales = closerSalesMap.get(id) || {
      salesClosed: 0,
      revenue: 0,
      upsellRevenue: 0,
      upsellCount: 0,
    };
    return withTargetFields(
      {
        userId: user._id,
        fullName: user.fullName || null,
        username: user.username || null,
        salesClosed: sales.salesClosed,
        revenue: sales.revenue,
        upsellRevenue: sales.upsellRevenue || 0,
        upsellCount: sales.upsellCount || 0,
      },
      sales.revenue
    );
  });

  res.status(200).json(
    new ApiResponse(
      200,
      {
        period: {
          preset,
          label,
          timezone: TZ,
          start,
          end,
          targetPeriodKey,
        },
        summary: {
          totalCallbacks,
          totalLeads,
          totalClosedSales,
          closerDealsCount,
          totalRevenue,
          baseSalesRevenue,
          closerUpsellRevenue,
          cstUpsellRevenue,
          cstRetentionRevenue,
        },
        agents: agentRows,
        closers: closerRows,
      },
      'Sales department report retrieved'
    )
  );
});

/**
 * PUT /reports/sales-targets/:userId
 * Super Admin only — assign / update a monthly sales target.
 */
export const setSalesTarget = asyncHandler(async (req, res) => {
  if (req.user?.role !== 'super_admin') {
    throw new ApiError(403, 'Only Super Admin can assign sales targets');
  }

  const { amount, periodKey } = req.body || {};
  const period =
    periodKey ||
    dayjs().tz(TZ).format('YYYY-MM');

  const doc = await upsertSalesTarget({
    userId: req.params.userId,
    amount,
    periodKey: period,
    assignedBy: req.user._id,
  });

  res.status(200).json(
    new ApiResponse(
      200,
      {
        target: {
          userId: doc.user,
          role: doc.role,
          periodKey: doc.periodKey,
          amount: doc.amount,
          updatedAt: doc.updatedAt,
        },
      },
      'Sales target saved'
    )
  );
});

/** Mirror CST_PIPELINE_STATUSES — closed sales forwarded into CST. */
const CST_DEPARTMENT_STATUSES = [
  'pending_review',
  'onboarded',
  'assigned',
  'in_progress',
  'ongoing_seo',
  'completed',
];

const CST_STATUS_LABEL = {
  pending_review: 'Awaiting CST onboard',
  onboarded: 'Onboarded',
  assigned: 'Pending',
  in_progress: 'In Progress',
  ongoing_seo: 'Ongoing (SEO)',
  completed: 'Completed',
};

const personName = (ref) => {
  if (!ref || typeof ref !== 'object') return null;
  return ref.fullName || ref.username || null;
};

/** Same math as frontend getClientRevenueTotals (base + upsell + retention). */
const computeClientRevenue = (lead) => {
  const baseOffered = money(
    lead.paymentOffered != null ? lead.paymentOffered : lead.salesAmount
  );
  const baseReceived = money(lead.paymentReceived);

  const ledger = Array.isArray(lead.handover?.upsellLedger)
    ? lead.handover.upsellLedger
    : [];
  let upsellTotal = 0;
  let upsellPaid = 0;
  for (const row of ledger) {
    const total = money(row?.totalAmount);
    let paid = money(row?.paidAmount);
    if (paid > total) paid = total;
    upsellTotal += total;
    upsellPaid += paid;
  }

  const upscale = lead.handover?.upscale;
  if (upscale?.enabled) {
    const offered = money(upscale.offered ?? upscale.price);
    let received = money(upscale.received);
    if (received > offered) received = offered;
    const title = String(upscale.itemName || '')
      .trim()
      .toLowerCase();
    const mirrored = ledger.some((r) => {
      const sameTitle =
        String(r.title || '')
          .trim()
          .toLowerCase() === title;
      const sameTotal = Math.abs(money(r.totalAmount) - offered) < 0.009;
      return sameTitle && sameTotal;
    });
    if (!mirrored) {
      upsellTotal += offered;
      upsellPaid += received;
    }
  }

  const retentionHistory = Array.isArray(lead.handover?.retention?.history)
    ? lead.handover.retention.history
    : [];
  let retentionPaid = 0;
  for (const row of retentionHistory) {
    retentionPaid += money(row?.amount);
  }

  const computedCollected = baseReceived + upsellPaid + retentionPaid;
  const computedContract = baseOffered + upsellTotal + retentionPaid;
  const computedPending = Math.max(0, computedContract - computedCollected);

  const storedCollected =
    lead.handover?.totalCollectedAmount != null &&
    lead.handover.totalCollectedAmount !== ''
      ? Number(lead.handover.totalCollectedAmount)
      : null;
  const storedContract =
    lead.handover?.totalContractValue != null &&
    lead.handover.totalContractValue !== ''
      ? Number(lead.handover.totalContractValue)
      : null;

  const totalCollected =
    storedCollected != null &&
    Number.isFinite(storedCollected) &&
    Math.abs(storedCollected - computedCollected) < 0.009
      ? storedCollected
      : computedCollected;
  const totalContractValue =
    storedContract != null &&
    Number.isFinite(storedContract) &&
    Math.abs(storedContract - computedContract) < 0.009
      ? storedContract
      : computedContract;

  return {
    totalCollected,
    totalContractValue,
    totalPending: Math.max(0, totalContractValue - totalCollected) || computedPending,
    upsellTotal,
    upsellPaid,
    retentionPaid,
  };
};

const resolveServicesLabel = (lead) => {
  const parts = [];
  const offered = String(lead.servicesOffered || '').trim();
  if (offered) parts.push(offered);
  const clientServices = String(lead.clientServices || '').trim();
  if (clientServices) parts.push(clientServices);
  const scope = Array.isArray(lead.handover?.serviceScope?.selected)
    ? lead.handover.serviceScope.selected
    : [];
  const scopeLabels = {
    seo: 'SEO',
    web: 'Web',
    social_media: 'Social Media',
    other: 'Other',
  };
  for (const key of scope) {
    const label = scopeLabels[key] || key;
    if (label && !parts.some((p) => p.toLowerCase().includes(label.toLowerCase()))) {
      parts.push(label);
    }
  }
  const otherNote = String(lead.handover?.serviceScope?.otherNote || '').trim();
  if (otherNote) parts.push(otherNote);
  return parts.length ? parts.join(' · ') : null;
};

const resolveUpsellRetentionStatus = (lead, revenue, nowMs = Date.now()) => {
  const bits = [];
  if (revenue.upsellTotal > 0) {
    const upsellPending = Math.max(0, revenue.upsellTotal - revenue.upsellPaid);
    bits.push(upsellPending > 0.009 ? 'Upsell Pending' : 'Upsell Paid');
  }

  const retention = lead.handover?.retention;
  const history = Array.isArray(retention?.history) ? retention.history : [];
  const at = retention?.at ? new Date(retention.at) : null;
  const atMs = at && !Number.isNaN(at.getTime()) ? at.getTime() : null;
  const lastPaidAt = retention?.lastPaidAt || history[history.length - 1]?.paidAt;

  if (history.length || atMs != null) {
    if (atMs != null && atMs > nowMs && lastPaidAt) {
      bits.push('Retention Paid');
    } else if (atMs != null || history.length) {
      bits.push('Retention Alert');
    }
  }

  return bits.length ? bits.join(' · ') : '—';
};

/** Latest CST Manager who touched retention payments or comments. */
const resolveAssignedCstManager = (lead) => {
  let best = null;
  let bestMs = -1;

  const consider = (userRef, at) => {
    if (!userRef || typeof userRef !== 'object') return;
    if (userRef.role && userRef.role !== 'cst_manager') return;
    const ms = at ? new Date(at).getTime() : 0;
    if (Number.isNaN(ms)) return;
    if (ms >= bestMs && (userRef.fullName || userRef.username)) {
      bestMs = ms;
      best = personName(userRef);
    }
  };

  const history = Array.isArray(lead.handover?.retention?.history)
    ? lead.handover.retention.history
    : [];
  for (const row of history) {
    consider(row.createdBy, row.paidAt || row.createdAt);
  }

  const comments = Array.isArray(lead.handover?.comments)
    ? lead.handover.comments
    : [];
  for (const c of comments) {
    consider(c.createdBy, c.createdAt);
  }

  return best;
};

/**
 * GET /reports/cst-department
 * Super Admin + Auditor (read-only GET) — CST clients, payments, tech status.
 */
/** Best-effort CST client activity timestamp for period scoping. */
const resolveCstClientActivityAt = (lead) =>
  lead?.handover?.handedOverAt ||
  lead?.closedAt ||
  lead?.updatedAt ||
  lead?.createdAt ||
  null;

/**
 * Include undated rows/clients so legacy records without payment/activity
 * timestamps are not dropped by period filters.
 */
const inRangeOrUndated = (value, start, end) => {
  if (!value) return true;
  return inRange(value, start, end);
};

export const getCstDepartmentReport = asyncHandler(async (req, res) => {
  const range = resolveSalesDepartmentRange(req.query);
  const { start, end, preset, label } = range;

  const leads = await Lead.find({
    stage: 'closed_sale',
    'handover.cstStatus': { $in: CST_DEPARTMENT_STATUSES },
  })
    .select(
      'clientName businessName servicesOffered clientServices salesAmount paymentOffered paymentReceived paymentPending handover closedAt closedBy agentId closerId websiteLink createdAt updatedAt'
    )
    .populate('agentId', 'fullName username role')
    .populate('closerId', 'fullName username role')
    .populate('closedBy', 'fullName username role')
    .populate('handover.assignedTechId', 'fullName username role jd')
    .populate('handover.assignedTechIds', 'fullName username role jd')
    .populate('handover.comments.createdBy', 'fullName username role')
    .populate('handover.retention.history.createdBy', 'fullName username role')
    .sort({ 'handover.handedOverAt': -1, closedAt: -1, updatedAt: -1 })
    .lean();

  const nowMs = Date.now();
  let paidClients = 0;
  let unpaidPendingClients = 0;
  let cstUpsellRevenue = 0;
  let cstRetentionRevenue = 0;
  let salesToCstHandoffs = 0;

  const clients = [];

  for (const lead of leads) {
    const activityAt = resolveCstClientActivityAt(lead);
    const handoffInPeriod = inRangeOrUndated(activityAt, start, end);

    const ledger = Array.isArray(lead.handover?.upsellLedger)
      ? lead.handover.upsellLedger
      : [];
    const history = Array.isArray(lead.handover?.retention?.history)
      ? lead.handover.retention.history
      : [];

    let periodUpsell = 0;
    let periodRetention = 0;
    let hasPeriodRevenueActivity = false;

    for (const row of ledger) {
      if (!isCstUpsellLedgerRow(row)) continue;
      if (!inRangeOrUndated(row.createdAt, start, end)) continue;
      periodUpsell += money(row.totalAmount);
      hasPeriodRevenueActivity = true;
    }
    for (const row of history) {
      if (!inRangeOrUndated(row.paidAt, start, end)) continue;
      periodRetention += money(row.amount);
      hasPeriodRevenueActivity = true;
    }

    // Period-scoped revenue always accumulates from matching rows.
    cstUpsellRevenue += periodUpsell;
    cstRetentionRevenue += periodRetention;

    // Client list: handoff in period, undated clients, or period revenue activity.
    if (!handoffInPeriod && !hasPeriodRevenueActivity) {
      continue;
    }

    if (handoffInPeriod) {
      salesToCstHandoffs += 1;
    }

    const revenue = computeClientRevenue(lead);
    const isPaid = revenue.totalPending < 0.009;
    if (isPaid) paidClients += 1;
    else unpaidPendingClients += 1;

    const cstStatus = lead.handover?.cstStatus || null;
    const techMembers = [];
    const seen = new Set();
    const pushMember = (u) => {
      if (!u || typeof u !== 'object' || !u._id) return;
      const id = String(u._id);
      if (seen.has(id)) return;
      seen.add(id);
      techMembers.push({
        userId: u._id,
        fullName: u.fullName || null,
        username: u.username || null,
        jd: u.jd || null,
      });
    };
    pushMember(lead.handover?.assignedTechId);
    const ids = Array.isArray(lead.handover?.assignedTechIds)
      ? lead.handover.assignedTechIds
      : [];
    for (const u of ids) pushMember(u);

    clients.push({
      leadId: lead._id,
      businessName: lead.businessName || null,
      clientName: lead.clientName || null,
      assignedCstManager: resolveAssignedCstManager(lead),
      services: resolveServicesLabel(lead),
      paymentStatus: isPaid ? 'Paid' : 'Unpaid / Pending',
      totalPaid: revenue.totalCollected,
      totalPending: revenue.totalPending,
      totalContractValue: revenue.totalContractValue,
      upsellRetentionStatus: resolveUpsellRetentionStatus(lead, revenue, nowMs),
      techProjectStatus: CST_STATUS_LABEL[cstStatus] || cstStatus || '—',
      cstStatus,
      techStatus: lead.handover?.techStatus || null,
      isNonActive: Boolean(lead.handover?.isNonActive),
      handedOverAt: lead.handover?.handedOverAt || null,
      closedAt: lead.closedAt || null,
      projectNumber: lead.handover?.projectNumber ?? null,
      techMembers,
      periodUpsellRevenue: periodUpsell,
      periodRetentionRevenue: periodRetention,
    });
  }

  const totalClients = clients.length;

  res.status(200).json(
    new ApiResponse(
      200,
      {
        period: {
          preset,
          label,
          timezone: TZ,
          start,
          end,
        },
        summary: {
          salesToCstHandoffs,
          totalClients,
          paidClients,
          unpaidPendingClients,
          cstUpsellRevenue,
          cstRetentionRevenue,
        },
        clients,
      },
      'CST department report retrieved'
    )
  );
});

/**
 * Admin Tech progress buckets.
 * In Progress = live milestones (assigned / in_progress / ongoing_seo)
 * Completed = completed
 */
const TECH_ADMIN_LIVE_STATUSES = ['assigned', 'in_progress', 'ongoing_seo'];
const TECH_ADMIN_PROJECT_STATUSES = [...TECH_ADMIN_LIVE_STATUSES, 'completed'];

const TECH_ADMIN_MILESTONE_LABEL = {
  assigned: 'Pending',
  in_progress: 'In Progress',
  ongoing_seo: 'Ongoing (SEO)',
  completed: 'Completed',
};

const TECH_ADMIN_PROGRESS_BY_STATUS = {
  assigned: 'in_progress',
  in_progress: 'in_progress',
  ongoing_seo: 'in_progress',
  completed: 'completed',
};

const TECH_ADMIN_PROGRESS_LABEL = {
  in_progress: 'In Progress',
  completed: 'Completed',
};

const JD_BUCKETS = [
  'Developer',
  'SEO Expert',
  'Content Writer',
  'Graphic Designer',
  'Social Media Manager',
  'Intern',
];

const buildTechMembersByJd = (lead) => {
  const byJd = Object.fromEntries(JD_BUCKETS.map((jd) => [jd, []]));
  byJd.Other = [];
  const seen = new Set();
  const push = (u) => {
    if (!u || typeof u !== 'object' || !u._id) return;
    const id = String(u._id);
    if (seen.has(id)) return;
    seen.add(id);
    const jd = String(u.jd || '').trim() || 'Other';
    const entry = {
      userId: u._id,
      fullName: u.fullName || null,
      username: u.username || null,
      jd: u.jd || null,
    };
    if (byJd[jd]) byJd[jd].push(entry);
    else byJd.Other.push(entry);
  };
  push(lead.handover?.assignedTechId);
  for (const u of Array.isArray(lead.handover?.assignedTechIds)
    ? lead.handover.assignedTechIds
    : []) {
    push(u);
  }
  return byJd;
};

const toTechHeadRef = (u) => {
  if (!u || typeof u !== 'object' || !u._id) return null;
  const label = personName(u);
  // Never surface the bare role string as if it were a person name.
  if (!label || /^tech[_\s-]?head$/i.test(String(label).trim())) return null;
  return {
    userId: u._id,
    fullName: u.fullName || null,
    username: u.username || null,
    label,
  };
};

const resolveTechHeadRef = (lead, techHeads) => {
  // 1) Explicit Tech Head owner (set on assign / reassign)
  const storedHead = lead?.handover?.assignedTechHeadId;
  if (storedHead) {
    if (typeof storedHead === 'object') {
      const fromStored = toTechHeadRef(storedHead);
      if (fromStored) return fromStored;
    } else if (Array.isArray(techHeads)) {
      const match = techHeads.find(
        (h) => String(h._id) === String(storedHead)
      );
      const fromMatch = toTechHeadRef(match);
      if (fromMatch) return fromMatch;
    }
  }

  // 2) Tech Head mistakenly listed among specialist assignees
  const fromAssigned = [
    lead?.handover?.assignedTechId,
    ...(Array.isArray(lead?.handover?.assignedTechIds)
      ? lead.handover.assignedTechIds
      : []),
  ];
  for (const u of fromAssigned) {
    if (u?.role === 'tech_head') {
      const ref = toTechHeadRef(u);
      if (ref) return ref;
    }
  }

  // 3) Latest Tech Head comment author on this project
  const comments = Array.isArray(lead.handover?.comments)
    ? lead.handover.comments
    : [];
  for (let i = comments.length - 1; i >= 0; i -= 1) {
    const by = comments[i]?.createdBy;
    if (by?.role === 'tech_head') {
      const ref = toTechHeadRef(by);
      if (ref) return ref;
    }
  }

  // 4) Sole approved Tech Head in the org (only when unambiguous)
  if (Array.isArray(techHeads) && techHeads.length === 1) {
    const ref = toTechHeadRef(techHeads[0]);
    if (ref) return ref;
  }

  return null;
};

const resolveTechHeadLabel = (lead, techHeads) =>
  resolveTechHeadRef(lead, techHeads)?.label || null;

const resolveClientServicesLabel = (lead) => {
  const parts = [];
  const offered = String(lead.servicesOffered || '').trim();
  if (offered) parts.push(offered);
  const clientServices = String(lead.clientServices || '').trim();
  if (clientServices) parts.push(clientServices);
  const areas = String(lead.serviceAreas || '').trim();
  if (areas) parts.push(areas);
  return parts.length ? parts.join(' · ') : null;
};

/**
 * GET /reports/tech-department
 * Super Admin + Auditor (read-only GET) — Tech projects + silent intern feed.
 */
const resolveTechRoleLabel = (user) => {
  if (user?.role === 'tech_head') return 'Tech Head';
  const jd = String(user?.jd || '').trim();
  if (jd) return jd;
  return 'Tech Team';
};

const TECH_USER_ROLE_RANK = {
  'Tech Head': 0,
  Developer: 1,
  'SEO Expert': 2,
  'Content Writer': 3,
  'Graphic Designer': 4,
  'Social Media Manager': 5,
  Intern: 6,
  'Tech Team': 7,
};

export const getTechDepartmentReport = asyncHandler(async (_req, res) => {
  const [leads, techHeads, techUsers, internLeads] = await Promise.all([
    Lead.find({
      stage: 'closed_sale',
      'handover.isNonActive': { $ne: true },
      'handover.clientStatus': { $ne: 'Expired' },
      $or: [
        {
          'handover.techStatus': { $in: TECH_ADMIN_PROJECT_STATUSES },
        },
        {
          'handover.cstStatus': { $in: TECH_ADMIN_PROJECT_STATUSES },
          'handover.assignedTechId': { $ne: null },
        },
        {
          'handover.cstStatus': { $in: TECH_ADMIN_PROJECT_STATUSES },
          'handover.assignedTechIds.0': { $exists: true },
        },
      ],
    })
      .select(
        'businessName clientName servicesOffered clientServices serviceAreas websiteLink handover closedAt createdAt updatedAt'
      )
      .populate('handover.assignedTechId', 'fullName username role jd')
      .populate('handover.assignedTechIds', 'fullName username role jd')
      .populate(
        'handover.assignedTechHeadId',
        'fullName username role'
      )
      .populate('handover.comments.createdBy', 'fullName username role')
      .sort({ 'handover.assignedAt': -1, updatedAt: -1 })
      .lean(),
    User.find({ role: 'tech_head', status: 'approved' })
      .select('_id fullName username role')
      .lean(),
    User.find({
      role: { $in: ['tech_head', 'tech_team'] },
      status: { $in: ['approved', 'pending'] },
    })
      .select('_id fullName username email role jd status createdAt updatedAt')
      .lean(),
    Lead.find({
      stage: 'closed_sale',
      'handover.internActivity.0': { $exists: true },
    })
      .select(
        'businessName handover.internActivity handover.projectNumber updatedAt'
      )
      .sort({ updatedAt: -1 })
      .limit(200)
      .lean(),
  ]);

  let inProgressCount = 0;
  let completedCount = 0;

  const projects = [];
  for (const lead of leads) {
    const rawStatus =
      lead.handover?.techStatus || lead.handover?.cstStatus || null;
    if (!TECH_ADMIN_PROJECT_STATUSES.includes(rawStatus)) continue;

    const progress = TECH_ADMIN_PROGRESS_BY_STATUS[rawStatus];
    if (!progress) continue;

    if (progress === 'in_progress') inProgressCount += 1;
    else if (progress === 'completed') completedCount += 1;

    const membersByJd = buildTechMembersByJd(lead);
    const flatMembers = JD_BUCKETS.flatMap((jd) => membersByJd[jd] || []);
    const techHeadRef = resolveTechHeadRef(lead, techHeads);

    projects.push({
      leadId: lead._id,
      businessName: lead.businessName || null,
      clientName: lead.clientName || null,
      projectNumber: lead.handover?.projectNumber ?? null,
      /** Progress bucket for All / In Progress / Completed filters. */
      progress,
      progressLabel: TECH_ADMIN_PROGRESS_LABEL[progress],
      /** Fine milestone for badges / override seeding. */
      stage: progress,
      stageLabel:
        TECH_ADMIN_MILESTONE_LABEL[rawStatus] ||
        TECH_ADMIN_PROGRESS_LABEL[progress],
      milestone: rawStatus,
      cstStatus: lead.handover?.cstStatus || null,
      techStatus: lead.handover?.techStatus || null,
      assignedTechHead: techHeadRef?.label || null,
      assignedTechHeadId: techHeadRef?.userId || null,
      membersByJd,
      techMembers: flatMembers,
      developedWebsiteUrl: lead.handover?.developedWebsiteUrl || null,
      websiteLink: lead.websiteLink || null,
      clientServices: resolveClientServicesLabel(lead),
      assignedAt: lead.handover?.assignedAt || null,
      completedAt: lead.handover?.completedAt || null,
      isPriority: Boolean(lead.handover?.isPriority),
    });
  }

  const internActivity = [];
  for (const lead of internLeads) {
    const rows = Array.isArray(lead.handover?.internActivity)
      ? lead.handover.internActivity
      : [];
    for (const row of rows) {
      internActivity.push({
        leadId: String(lead._id),
        businessName: lead.businessName || 'Client',
        projectNumber:
          typeof lead.handover?.projectNumber === 'number' &&
          lead.handover.projectNumber > 0
            ? lead.handover.projectNumber
            : null,
        activityId: row.activityId || null,
        type: row.type || null,
        summary: row.summary || null,
        internId: row.internId || null,
        internName: row.internName || 'Intern',
        mentorId: row.mentorId || null,
        mentorName: row.mentorName || 'Supervisor',
        mentorJd: row.mentorJd || null,
        taskId: row.taskId || null,
        event: row.event || null,
        instructions: row.instructions || null,
        status: row.status || null,
        submissionLink: row.submissionLink || null,
        createdAt: row.createdAt || null,
      });
    }
  }
  internActivity.sort(
    (a, b) => new Date(b.createdAt || 0) - new Date(a.createdAt || 0)
  );

  /** Per-person project tallies (assigned / completed / pending) + project list. */
  const personReportMap = new Map();
  const ensurePersonReport = (user) => {
    const id = String(user._id);
    if (personReportMap.has(id)) return personReportMap.get(id);
    const roleLabel = resolveTechRoleLabel(user);
    const entry = {
      userId: user._id,
      fullName: user.fullName || null,
      username: user.username || null,
      email: user.email || null,
      role: user.role || null,
      jd: user.jd || null,
      roleLabel,
      status: user.status === 'approved' ? 'Active' : 'Pending',
      assignedCount: 0,
      completedCount: 0,
      pendingCount: 0,
      projects: [],
    };
    personReportMap.set(id, entry);
    return entry;
  };

  for (const user of Array.isArray(techUsers) ? techUsers : []) {
    if (user.status === 'approved') ensurePersonReport(user);
  }

  for (const project of projects) {
    const seen = new Set();
    const attach = (userId) => {
      const id = userId ? String(userId) : '';
      if (!id || seen.has(id)) return;
      seen.add(id);
      const user = (Array.isArray(techUsers) ? techUsers : []).find(
        (u) => String(u._id) === id
      );
      if (!user || user.status !== 'approved') return;
      const entry = ensurePersonReport(user);
      entry.assignedCount += 1;
      if (project.progress === 'completed') entry.completedCount += 1;
      else if (project.progress === 'in_progress') entry.pendingCount += 1;
      entry.projects.push({
        leadId: project.leadId,
        businessName: project.businessName,
        clientName: project.clientName,
        projectNumber: project.projectNumber,
        progress: project.progress,
        progressLabel: project.progressLabel,
        stageLabel: project.stageLabel,
      });
    };

    for (const member of Array.isArray(project.techMembers)
      ? project.techMembers
      : []) {
      attach(member?.userId);
    }
    if (project.assignedTechHeadId) attach(project.assignedTechHeadId);
  }

  const personReports = Array.from(personReportMap.values())
    .map((entry) => ({
      ...entry,
      projects: [...entry.projects].sort((a, b) => {
        if (a.progress !== b.progress) {
          return a.progress === 'in_progress' ? -1 : 1;
        }
        return String(a.businessName || '').localeCompare(
          String(b.businessName || '')
        );
      }),
    }))
    .sort((a, b) => {
      const rankA = TECH_USER_ROLE_RANK[a.roleLabel] ?? 99;
      const rankB = TECH_USER_ROLE_RANK[b.roleLabel] ?? 99;
      if (rankA !== rankB) return rankA - rankB;
      const nameA = String(a.fullName || a.username || '').toLowerCase();
      const nameB = String(b.fullName || b.username || '').toLowerCase();
      return nameA.localeCompare(nameB);
    });

  /** Active (live / in-progress) project assignment counts keyed by user id. */
  const activeProjectCounts = new Map(
    personReports.map((p) => [String(p.userId), p.pendingCount])
  );

  const users = (Array.isArray(techUsers) ? techUsers : [])
    .map((user) => {
      const roleLabel = resolveTechRoleLabel(user);
      const statusRaw = user.status === 'approved' ? 'Active' : 'Pending';
      return {
        userId: user._id,
        fullName: user.fullName || null,
        username: user.username || null,
        email: user.email || null,
        role: user.role || null,
        jd: user.jd || null,
        roleLabel,
        status: statusRaw,
        statusRaw: user.status || null,
        activeProjectCount: activeProjectCounts.get(String(user._id)) || 0,
        createdAt: user.createdAt || null,
        updatedAt: user.updatedAt || null,
      };
    })
    .sort((a, b) => {
      const rankA = TECH_USER_ROLE_RANK[a.roleLabel] ?? 99;
      const rankB = TECH_USER_ROLE_RANK[b.roleLabel] ?? 99;
      if (rankA !== rankB) return rankA - rankB;
      const nameA = String(a.fullName || a.username || '').toLowerCase();
      const nameB = String(b.fullName || b.username || '').toLowerCase();
      return nameA.localeCompare(nameB);
    });

  res.status(200).json(
    new ApiResponse(
      200,
      {
        summary: {
          inProgress: inProgressCount,
          completed: completedCount,
          total: projects.length,
          // Legacy keys kept for older clients
          dev: inProgressCount,
          test: 0,
          active: completedCount,
        },
        stageMap: {
          in_progress: 'in_progress',
          completed: 'completed',
          // Legacy Dev/Test/Active → milestone seeds for override modal
          dev: 'assigned',
          test: 'in_progress',
          active: 'ongoing_seo',
        },
        projects,
        personReports,
        internActivity,
        users,
      },
      'Tech department report retrieved'
    )
  );
});
