import { ApiError } from '../utils/apiError.util.js';
import Lead from '../models/lead.model.js';
import SalesTarget from '../models/salesTarget.model.js';
import User from '../models/user.model.js';
import { resolvePktMonthRange } from '../utils/shiftTime.util.js';

const money = (value) => Math.max(0, Number(value) || 0);

const closerUpsellAmount = (upscale) => {
  if (!upscale?.enabled) return 0;
  if (upscale.offered != null) return money(upscale.offered);
  if (upscale.price != null) return money(upscale.price);
  return money(upscale.received);
};

export const progressPercent = (achieved, assigned) => {
  const target = money(assigned);
  if (target <= 0) return 0;
  return Math.round((money(achieved) / target) * 1000) / 10;
};

export const remainingAmount = (achieved, assigned) =>
  Math.max(0, money(assigned) - money(achieved));

/**
 * Revenue credited toward a person's target for a closed-sale window.
 * Agents: base deal offer. Closers: base + closer upsell.
 */
export const computeTargetAchievedForUser = async ({
  userId,
  role,
  start,
  end,
}) => {
  const filter = {
    stage: 'closed_sale',
    closedAt: { $gte: start, $lt: end },
  };

  if (role === 'closer') {
    filter.closerId = userId;
  } else {
    filter.agentId = userId;
  }

  const leads = await Lead.find(filter)
    .select('paymentOffered salesAmount handover.upscale')
    .lean();

  let revenue = 0;
  for (const lead of leads) {
    const base = money(
      lead.paymentOffered != null ? lead.paymentOffered : lead.salesAmount
    );
    if (role === 'closer') {
      revenue += base + closerUpsellAmount(lead.handover?.upscale);
    } else {
      revenue += base;
    }
  }
  return revenue;
};

export const getTargetsByUserIds = async (userIds, periodKey) => {
  if (!periodKey || !userIds?.length) return new Map();
  const rows = await SalesTarget.find({
    user: { $in: userIds },
    periodKey,
  })
    .select('user amount periodKey')
    .lean();
  return new Map(rows.map((row) => [String(row.user), money(row.amount)]));
};

export const upsertSalesTarget = async ({
  userId,
  amount,
  periodKey,
  assignedBy,
}) => {
  let range;
  try {
    range = resolvePktMonthRange(periodKey);
  } catch {
    throw new ApiError(400, 'periodKey must be YYYY-MM');
  }

  const numeric = Number(amount);
  if (!Number.isFinite(numeric) || numeric < 0) {
    throw new ApiError(400, 'amount must be a non-negative number');
  }

  const user = await User.findById(userId).select('_id role status');
  if (!user) throw new ApiError(404, 'User not found');
  if (user.status !== 'approved') {
    throw new ApiError(400, 'Only approved users can receive sales targets');
  }
  if (user.role !== 'sales_agent' && user.role !== 'closer') {
    throw new ApiError(400, 'Targets can only be assigned to Sales Agents or Closers');
  }

  const doc = await SalesTarget.findOneAndUpdate(
    { user: user._id, periodKey: range.month },
    {
      $set: {
        amount: money(numeric),
        role: user.role,
        assignedBy: assignedBy || null,
      },
    },
    { upsert: true, new: true, setDefaultsOnInsert: true }
  );

  return doc;
};

export const getMySalesTargetPayload = async (user, monthStr) => {
  let range;
  try {
    range = resolvePktMonthRange(monthStr);
  } catch {
    throw new ApiError(400, 'month must be YYYY-MM');
  }

  const role =
    user.role === 'closer' ? 'closer' : user.role === 'sales_agent' ? 'sales_agent' : null;
  if (!role) {
    throw new ApiError(403, 'Sales targets are only available to Sales Agents and Closers');
  }

  const [targetDoc, achieved] = await Promise.all([
    SalesTarget.findOne({ user: user._id, periodKey: range.month })
      .select('amount periodKey')
      .lean(),
    computeTargetAchievedForUser({
      userId: user._id,
      role,
      start: range.start,
      end: range.end,
    }),
  ]);

  const assigned = money(targetDoc?.amount);
  return {
    periodKey: range.month,
    timezone: 'Asia/Karachi',
    targetAssigned: assigned,
    targetAchieved: achieved,
    remaining: remainingAmount(achieved, assigned),
    progressPercent: progressPercent(achieved, assigned),
    hasTarget: assigned > 0,
  };
};
