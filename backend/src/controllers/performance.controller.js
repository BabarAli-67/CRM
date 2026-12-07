import dayjs from 'dayjs';
import utc from 'dayjs/plugin/utc.js';
import timezone from 'dayjs/plugin/timezone.js';
import asyncHandler from '../utils/asyncHandler.util.js';
import { ApiError } from '../utils/apiError.util.js';
import { ApiResponse } from '../utils/apiResponse.util.js';
import Attendance from '../models/attendance.model.js';
import Callback from '../models/callback.model.js';
import Lead from '../models/lead.model.js';
import User from '../models/user.model.js';
import { TZ, resolvePktMonthRange } from '../utils/shiftTime.util.js';
import {
  getTargetsByUserIds,
  progressPercent,
  remainingAmount,
} from '../services/salesTarget.service.js';

dayjs.extend(utc);
dayjs.extend(timezone);

const money = (value) => Math.max(0, Number(value) || 0);

const closerUpsellAmount = (upscale) => {
  if (!upscale?.enabled) return 0;
  if (upscale.offered != null) return money(upscale.offered);
  if (upscale.price != null) return money(upscale.price);
  return money(upscale.received);
};

const TECH_LIVE = ['assigned', 'in_progress', 'ongoing_seo'];
const TECH_ALL = [...TECH_LIVE, 'completed'];
const CST_STATUSES = [
  'pending_review',
  'onboarded',
  'assigned',
  'in_progress',
  'ongoing_seo',
  'completed',
];

const TECH_ROLE_RANK = {
  'Tech Head': 0,
  Developer: 1,
  'SEO Expert': 2,
  'Content Writer': 3,
  'Graphic Designer': 4,
  'Social Media Manager': 5,
  Intern: 6,
  'Tech Team': 7,
};

const resolveTechRoleLabel = (user) => {
  if (user?.role === 'tech_head') return 'Tech Head';
  const jd = String(user?.jd || '').trim();
  if (jd) return jd;
  return 'Tech Team';
};

const inRange = (value, start, end) => {
  if (!value) return false;
  const ms = new Date(value).getTime();
  if (Number.isNaN(ms)) return false;
  return ms >= start.getTime() && ms < end.getTime();
};

const pickLater = (current, candidate) => {
  if (!candidate?.at) return current;
  if (!current?.at) return candidate;
  return new Date(candidate.at).getTime() >= new Date(current.at).getTime()
    ? candidate
    : current;
};

/** Attendance score: (present + late) / working days · late counts half weight on quality. */
const buildAttendanceMaps = async (userIds, monthKey) => {
  const scoreMap = new Map();
  const detailMap = new Map();
  if (!userIds.length) return { scoreMap, detailMap };

  const rows = await Attendance.find({
    user: { $in: userIds },
    shiftDate: { $regex: `^${monthKey}` },
  })
    .select('user status checkInTime checkOutTime shiftDate updatedAt')
    .lean();

  const byUser = new Map();
  for (const row of rows) {
    const id = String(row.user);
    if (!byUser.has(id)) byUser.set(id, []);
    byUser.get(id).push(row);
  }

  for (const id of userIds.map(String)) {
    const list = byUser.get(id) || [];
    let present = 0;
    let late = 0;
    let absent = 0;
    let lastAt = null;
    for (const row of list) {
      if (row.status === 'weekend_off') continue;
      if (row.status === 'present') present += 1;
      else if (row.status === 'late' || row.status === 'pending_approval')
        late += 1;
      else if (row.status === 'absent' || row.status === 'auto_absent')
        absent += 1;

      const stamp = row.checkInTime || row.checkOutTime || row.updatedAt;
      if (stamp) {
        const ms = new Date(stamp).getTime();
        if (!Number.isNaN(ms) && (lastAt == null || ms > lastAt)) lastAt = ms;
      }
    }
    const working = present + late + absent;
    const scored = present + late * 0.5;
    const score =
      working > 0 ? Math.round((scored / working) * 1000) / 10 : null;
    scoreMap.set(id, score);
    detailMap.set(id, {
      present,
      late,
      absent,
      workingDays: working,
      lastAttendanceAt: lastAt ? new Date(lastAt).toISOString() : null,
    });
  }

  return { scoreMap, detailMap };
};

/**
 * GET /reports/performance
 * Super Admin + Auditor — unified CST / Tech / Sales employee performance.
 */
export const getPerformanceReport = asyncHandler(async (req, res) => {
  let range;
  try {
    range = resolvePktMonthRange(req.query.month);
  } catch {
    throw new ApiError(400, 'month must be YYYY-MM');
  }

  const { month, start, end } = range;

  const [salesAgents, closers, techUsers, cstManagers] = await Promise.all([
    User.find({ role: 'sales_agent', status: 'approved' })
      .select('_id fullName username role')
      .sort({ fullName: 1 })
      .lean(),
    User.find({ role: 'closer', status: 'approved' })
      .select('_id fullName username role')
      .sort({ fullName: 1 })
      .lean(),
    User.find({
      role: { $in: ['tech_head', 'tech_team'] },
      status: 'approved',
    })
      .select('_id fullName username role jd')
      .sort({ fullName: 1 })
      .lean(),
    User.find({ role: 'cst_manager', status: 'approved' })
      .select('_id fullName username role')
      .sort({ fullName: 1 })
      .lean(),
  ]);

  const allUserIds = [
    ...salesAgents,
    ...closers,
    ...techUsers,
    ...cstManagers,
  ].map((u) => u._id);

  const [
    { scoreMap, detailMap },
    targetMap,
    callbackRows,
    closedLeads,
    techLeads,
    cstLeads,
  ] = await Promise.all([
    buildAttendanceMaps(allUserIds, month),
    getTargetsByUserIds(
      [...salesAgents, ...closers].map((u) => u._id),
      month
    ),
    Callback.aggregate([
      {
        $match: {
          agentId: { $ne: null },
          createdAt: { $gte: start, $lt: end },
        },
      },
      {
        $group: {
          _id: '$agentId',
          callbacks: { $sum: 1 },
          lastAt: { $max: '$createdAt' },
        },
      },
    ]),
    Lead.find({
      stage: 'closed_sale',
      closedAt: { $gte: start, $lt: end },
    })
      .select(
        'agentId closerId paymentOffered salesAmount handover.upscale businessName clientName closedAt handover.projectNumber'
      )
      .lean(),
    Lead.find({
      stage: 'closed_sale',
      'handover.isNonActive': { $ne: true },
      'handover.clientStatus': { $ne: 'Expired' },
      $or: [
        { 'handover.techStatus': { $in: TECH_ALL } },
        {
          'handover.cstStatus': { $in: TECH_ALL },
          'handover.assignedTechId': { $ne: null },
        },
        {
          'handover.cstStatus': { $in: TECH_ALL },
          'handover.assignedTechIds.0': { $exists: true },
        },
      ],
    })
      .select(
        'businessName clientName updatedAt handover.techStatus handover.cstStatus handover.assignedTechId handover.assignedTechIds handover.projectNumber handover.comments handover.completedAt handover.assignedAt'
      )
      .populate('handover.assignedTechId', 'fullName username role jd')
      .populate('handover.assignedTechIds', 'fullName username role jd')
      .populate('handover.comments.createdBy', 'fullName username role')
      .lean(),
    Lead.find({
      stage: 'closed_sale',
      'handover.cstStatus': { $in: CST_STATUSES },
    })
      .select(
        'businessName clientName updatedAt handover.cstStatus handover.isNonActive handover.clientStatus handover.activationCall handover.upsellLedger handover.retention handover.comments handover.projectNumber handover.handedOverAt'
      )
      .populate('handover.comments.createdBy', 'fullName username role')
      .populate('handover.retention.history.createdBy', 'fullName username role')
      .lean(),
  ]);

  const callbackMap = new Map(
    callbackRows.map((row) => [
      String(row._id),
      { callbacks: row.callbacks || 0, lastAt: row.lastAt || null },
    ])
  );

  const agentPerf = new Map();
  const closerPerf = new Map();

  for (const lead of closedLeads) {
    const base = money(
      lead.paymentOffered != null ? lead.paymentOffered : lead.salesAmount
    );
    const upsell = closerUpsellAmount(lead.handover?.upscale);
    const title =
      lead.businessName || lead.clientName || 'Closed sale';

    if (lead.agentId) {
      const key = String(lead.agentId);
      const prev = agentPerf.get(key) || {
        deals: 0,
        revenue: 0,
        lastActivity: null,
        recent: [],
      };
      prev.deals += 1;
      prev.revenue += base;
      prev.lastActivity = pickLater(prev.lastActivity, {
        label: `Closed · ${title}`,
        at: lead.closedAt,
        leadId: lead._id,
        kind: 'sale',
      });
      if (prev.recent.length < 8) {
        prev.recent.push({
          label: `Closed · ${title}`,
          at: lead.closedAt,
          leadId: lead._id,
          kind: 'sale',
        });
      }
      agentPerf.set(key, prev);
    }

    if (lead.closerId) {
      const key = String(lead.closerId);
      const prev = closerPerf.get(key) || {
        deals: 0,
        revenue: 0,
        lastActivity: null,
        recent: [],
      };
      prev.deals += 1;
      prev.revenue += base + upsell;
      prev.lastActivity = pickLater(prev.lastActivity, {
        label: `Closed · ${title}`,
        at: lead.closedAt,
        leadId: lead._id,
        kind: 'sale',
      });
      if (prev.recent.length < 8) {
        prev.recent.push({
          label: `Closed · ${title}`,
          at: lead.closedAt,
          leadId: lead._id,
          kind: 'sale',
        });
      }
      closerPerf.set(key, prev);
    }
  }

  const sales = [...salesAgents, ...closers].map((user) => {
    const id = String(user._id);
    const isCloser = user.role === 'closer';
    const stats = (isCloser ? closerPerf : agentPerf).get(id) || {
      deals: 0,
      revenue: 0,
      lastActivity: null,
      recent: [],
    };
    const cb = !isCloser ? callbackMap.get(id) : null;
    const assigned = targetMap.get(id) || 0;
    const achieved = money(stats.revenue);
    let lastActivity = stats.lastActivity;
    if (cb?.lastAt) {
      lastActivity = pickLater(lastActivity, {
        label: 'Callback logged',
        at: cb.lastAt,
        kind: 'callback',
      });
    }
    const attendanceDetail = detailMap.get(id);
    if (attendanceDetail?.lastAttendanceAt) {
      lastActivity = pickLater(lastActivity, {
        label: 'Attendance check-in',
        at: attendanceDetail.lastAttendanceAt,
        kind: 'attendance',
      });
    }

    return {
      userId: user._id,
      fullName: user.fullName || null,
      username: user.username || null,
      role: user.role,
      roleLabel: isCloser ? 'Closer' : 'Sales Agent',
      department: 'sales',
      callbacks: cb?.callbacks || 0,
      dealsClosed: stats.deals,
      targetAssigned: assigned,
      targetAchieved: achieved,
      targetRemaining: remainingAmount(achieved, assigned),
      progressPercent: progressPercent(achieved, assigned),
      attendanceScore: scoreMap.get(id),
      attendance: attendanceDetail || {
        present: 0,
        late: 0,
        absent: 0,
        workingDays: 0,
      },
      lastActivity,
      recentActivities: [...(stats.recent || [])]
        .sort(
          (a, b) =>
            new Date(b.at || 0).getTime() - new Date(a.at || 0).getTime()
        )
        .slice(0, 8),
    };
  });

  /** Tech person project tallies */
  const techMap = new Map();
  for (const user of techUsers) {
    const id = String(user._id);
    techMap.set(id, {
      userId: user._id,
      fullName: user.fullName || null,
      username: user.username || null,
      role: user.role,
      roleLabel: resolveTechRoleLabel(user),
      department: 'tech',
      assignedProjects: 0,
      completedTasks: 0,
      pendingTasks: 0,
      projects: [],
      lastActivity: null,
      recentActivities: [],
    });
  }

  for (const lead of techLeads) {
    const raw =
      lead.handover?.techStatus || lead.handover?.cstStatus || null;
    if (!TECH_ALL.includes(raw)) continue;
    const progress = TECH_LIVE.includes(raw) ? 'in_progress' : 'completed';
    const title =
      lead.businessName || lead.clientName || 'Tech project';
    const members = [];
    const push = (u) => {
      if (!u?._id) return;
      members.push(u);
    };
    push(lead.handover?.assignedTechId);
    for (const u of Array.isArray(lead.handover?.assignedTechIds)
      ? lead.handover.assignedTechIds
      : []) {
      push(u);
    }

    // Tech Head from comments if not already in assignees
    const comments = Array.isArray(lead.handover?.comments)
      ? lead.handover.comments
      : [];
    for (let i = comments.length - 1; i >= 0; i -= 1) {
      const by = comments[i]?.createdBy;
      if (by?.role === 'tech_head' && by._id) {
        if (!members.some((m) => String(m._id) === String(by._id))) {
          members.push(by);
        }
        break;
      }
    }

    const seen = new Set();
    for (const member of members) {
      const id = String(member._id);
      if (seen.has(id) || !techMap.has(id)) continue;
      seen.add(id);
      const entry = techMap.get(id);
      entry.assignedProjects += 1;
      if (progress === 'completed') entry.completedTasks += 1;
      else entry.pendingTasks += 1;
      entry.projects.push({
        leadId: lead._id,
        businessName: lead.businessName || null,
        clientName: lead.clientName || null,
        projectNumber: lead.handover?.projectNumber ?? null,
        progress,
      });
      const stamp =
        lead.handover?.completedAt ||
        lead.updatedAt ||
        lead.handover?.assignedAt;
      entry.lastActivity = pickLater(entry.lastActivity, {
        label: title,
        at: stamp,
        leadId: lead._id,
        kind: 'project',
      });
      if (entry.recentActivities.length < 8) {
        entry.recentActivities.push({
          label: title,
          at: stamp,
          leadId: lead._id,
          kind: 'project',
        });
      }
    }

    for (const c of comments) {
      const by = c?.createdBy;
      if (!by?._id) continue;
      const id = String(by._id);
      if (!techMap.has(id)) continue;
      const entry = techMap.get(id);
      entry.lastActivity = pickLater(entry.lastActivity, {
        label: `Comment · ${title}`,
        at: c.createdAt,
        leadId: lead._id,
        kind: 'comment',
      });
    }
  }

  const tech = Array.from(techMap.values())
    .map((entry) => {
      const id = String(entry.userId);
      const assigned = entry.assignedProjects;
      const completed = entry.completedTasks;
      const progressPercent =
        assigned > 0
          ? Math.round((completed / assigned) * 1000) / 10
          : 0;
      const attendanceDetail = detailMap.get(id);
      let lastActivity = entry.lastActivity;
      if (attendanceDetail?.lastAttendanceAt) {
        lastActivity = pickLater(lastActivity, {
          label: 'Attendance check-in',
          at: attendanceDetail.lastAttendanceAt,
          kind: 'attendance',
        });
      }
      return {
        ...entry,
        progressPercent,
        attendanceScore: scoreMap.get(id),
        attendance: attendanceDetail || {
          present: 0,
          late: 0,
          absent: 0,
          workingDays: 0,
        },
        lastActivity,
        recentActivities: [...entry.recentActivities]
          .sort(
            (a, b) =>
              new Date(b.at || 0).getTime() - new Date(a.at || 0).getTime()
          )
          .slice(0, 8),
      };
    })
    .sort((a, b) => {
      const rankA = TECH_ROLE_RANK[a.roleLabel] ?? 99;
      const rankB = TECH_ROLE_RANK[b.roleLabel] ?? 99;
      if (rankA !== rankB) return rankA - rankB;
      return String(a.fullName || '').localeCompare(String(b.fullName || ''));
    });

  /** CST manager performance */
  const cstMap = new Map();
  for (const user of cstManagers) {
    const id = String(user._id);
    cstMap.set(id, {
      userId: user._id,
      fullName: user.fullName || null,
      username: user.username || null,
      role: user.role,
      roleLabel: 'CST Manager',
      department: 'cst',
      clientIds: new Set(),
      activatedIds: new Set(),
      retentionUpsellCollected: 0,
      lastActivity: null,
      recentActivities: [],
    });
  }

  for (const lead of cstLeads) {
    const title =
      lead.businessName || lead.clientName || 'CST client';
    const isActive =
      !lead.handover?.isNonActive &&
      lead.handover?.clientStatus !== 'Expired';
    const leadId = String(lead._id);

    const touchIds = new Set();
    const consider = (ref, at, label, kind) => {
      if (!ref || typeof ref !== 'object' || !ref._id) return;
      if (ref.role && ref.role !== 'cst_manager') return;
      const id = String(ref._id);
      if (!cstMap.has(id)) return;
      touchIds.add(id);
      const entry = cstMap.get(id);
      entry.lastActivity = pickLater(entry.lastActivity, {
        label,
        at,
        leadId: lead._id,
        kind,
      });
      if (entry.recentActivities.length < 8) {
        entry.recentActivities.push({
          label,
          at,
          leadId: lead._id,
          kind,
        });
      }
    };

    const comments = Array.isArray(lead.handover?.comments)
      ? lead.handover.comments
      : [];
    for (const c of comments) {
      consider(c.createdBy, c.createdAt, `Comment · ${title}`, 'comment');
    }

    const history = Array.isArray(lead.handover?.retention?.history)
      ? lead.handover.retention.history
      : [];
    for (const row of history) {
      consider(
        row.createdBy,
        row.paidAt || row.createdAt,
        `Retention · ${title}`,
        'retention'
      );
      const id =
        row.createdBy?._id && row.createdBy?.role === 'cst_manager'
          ? String(row.createdBy._id)
          : null;
      if (id && cstMap.has(id) && inRange(row.paidAt, start, end)) {
        cstMap.get(id).retentionUpsellCollected += money(row.amount);
      }
    }

    if (!touchIds.size && cstManagers.length === 1) {
      touchIds.add(String(cstManagers[0]._id));
    }

    const ledger = Array.isArray(lead.handover?.upsellLedger)
      ? lead.handover.upsellLedger
      : [];
    for (const row of ledger) {
      if (!inRange(row.createdAt, start, end)) continue;
      if (!String(row.service || '').trim()) continue;
      for (const id of touchIds) {
        cstMap.get(id).retentionUpsellCollected += money(
          row.paidAmount != null ? row.paidAmount : row.totalAmount
        );
      }
    }

    for (const id of touchIds) {
      const entry = cstMap.get(id);
      if (!entry) continue;
      if (isActive) entry.clientIds.add(leadId);
      if (lead.handover?.activationCall?.done) {
        entry.activatedIds.add(leadId);
        entry.lastActivity = pickLater(entry.lastActivity, {
          label: `Activation · ${title}`,
          at:
            lead.handover.activationCall.at ||
            lead.handover?.handedOverAt ||
            lead.updatedAt,
          leadId: lead._id,
          kind: 'activation',
        });
      }
    }
  }

  const cst = Array.from(cstMap.values()).map((entry) => {
    const id = String(entry.userId);
    const activeClients = entry.clientIds.size;
    const activationCalls = entry.activatedIds.size;
    const collected = money(entry.retentionUpsellCollected);
    const progressPercent =
      activeClients > 0
        ? Math.round((activationCalls / activeClients) * 1000) / 10
        : 0;

    const attendanceDetail = detailMap.get(id);
    let lastActivity = entry.lastActivity;
    if (attendanceDetail?.lastAttendanceAt) {
      lastActivity = pickLater(lastActivity, {
        label: 'Attendance check-in',
        at: attendanceDetail.lastAttendanceAt,
        kind: 'attendance',
      });
    }

    return {
      userId: entry.userId,
      fullName: entry.fullName,
      username: entry.username,
      role: entry.role,
      roleLabel: entry.roleLabel,
      department: 'cst',
      activeClients,
      activationCalls,
      retentionUpsellCollected: collected,
      progressPercent,
      attendanceScore: scoreMap.get(id),
      attendance: attendanceDetail || {
        present: 0,
        late: 0,
        absent: 0,
        workingDays: 0,
      },
      lastActivity,
      recentActivities: [...entry.recentActivities]
        .sort(
          (a, b) =>
            new Date(b.at || 0).getTime() - new Date(a.at || 0).getTime()
        )
        .slice(0, 8),
    };
  });

  res.status(200).json(
    new ApiResponse(
      200,
      {
        period: {
          month,
          label: dayjs.tz(`${month}-01`, 'YYYY-MM-DD', TZ).format('MMM YYYY'),
          timezone: TZ,
          start,
          end,
        },
        sales,
        tech,
        cst,
      },
      'Performance report retrieved'
    )
  );
});
