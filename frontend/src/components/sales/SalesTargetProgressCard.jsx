import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { getMySalesTarget } from '../../services/stats.service.js';
import {
  currentPktMonth,
  formatPktMonthLabel,
} from '../../utils/pktMonth.util.js';
import TargetProgressBar from './TargetProgressBar.jsx';

const formatMoney = (value) => {
  const n = Number(value);
  if (!Number.isFinite(n)) return '—';
  return n.toLocaleString('en-US', {
    minimumFractionDigits: 0,
    maximumFractionDigits: 2,
  });
};

/**
 * Agent / Closer dashboard header card: assigned target, achieved, remaining, %.
 */
export default function SalesTargetProgressCard() {
  const [month, setMonth] = useState(currentPktMonth);

  useEffect(() => {
    const id = window.setInterval(() => {
      const next = currentPktMonth();
      setMonth((prev) => (prev === next ? prev : next));
    }, 60_000);
    return () => window.clearInterval(id);
  }, []);

  const { data, isLoading, isError } = useQuery({
    queryKey: ['mySalesTarget', month],
    queryFn: () => getMySalesTarget(month),
    refetchInterval: 60_000,
  });

  const assigned = data?.targetAssigned ?? 0;
  const achieved = data?.targetAchieved ?? 0;
  const remaining = data?.remaining ?? 0;
  const percent = data?.progressPercent ?? 0;
  const hasTarget = Boolean(data?.hasTarget);

  return (
    <div className="rounded-2xl border border-zinc-800/80 bg-zinc-900/50 px-5 py-5 shadow-xl">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="text-xs font-medium uppercase tracking-wider text-zinc-500">
            Sales Target · {formatPktMonthLabel(month)}
          </p>
          <p className="mt-1 text-sm text-zinc-400">
            Assigned vs achieved revenue · PKT month
          </p>
        </div>
        {!isLoading && hasTarget ? (
          <span className="rounded-full bg-white/[0.04] px-2.5 py-1 text-xs font-semibold tabular-nums text-zinc-200 ring-1 ring-white/10">
            {percent % 1 === 0 ? percent : percent.toFixed(1)}%
          </span>
        ) : null}
      </div>

      {isLoading ? (
        <p className="mt-4 text-sm text-zinc-500">Loading target…</p>
      ) : isError ? (
        <p className="mt-4 text-sm text-red-300">Failed to load sales target.</p>
      ) : !hasTarget ? (
        <p className="mt-4 text-sm text-zinc-500">
          No target assigned for this month yet.
        </p>
      ) : (
        <div className="mt-4 space-y-4">
          <TargetProgressBar percent={percent} size="lg" showLabel={false} />
          <dl className="grid gap-3 sm:grid-cols-3">
            <div className="rounded-xl border border-white/[0.06] bg-black/20 px-3 py-2.5">
              <dt className="text-[11px] uppercase tracking-wide text-zinc-500">
                Target Assigned
              </dt>
              <dd className="mt-1 font-display text-lg font-semibold tabular-nums text-white">
                {formatMoney(assigned)}
              </dd>
            </div>
            <div className="rounded-xl border border-white/[0.06] bg-black/20 px-3 py-2.5">
              <dt className="text-[11px] uppercase tracking-wide text-zinc-500">
                Target Achieved
              </dt>
              <dd className="mt-1 font-display text-lg font-semibold tabular-nums text-emerald-300">
                {formatMoney(achieved)}
              </dd>
            </div>
            <div className="rounded-xl border border-white/[0.06] bg-black/20 px-3 py-2.5">
              <dt className="text-[11px] uppercase tracking-wide text-zinc-500">
                Remaining
              </dt>
              <dd className="mt-1 font-display text-lg font-semibold tabular-nums text-amber-200">
                {formatMoney(remaining)}
              </dd>
            </div>
          </dl>
        </div>
      )}
    </div>
  );
}
