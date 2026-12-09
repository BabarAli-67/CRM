import { useMemo, useState } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import AdminShell from '../../components/admin/AdminShell.jsx';
import AdminTableScroll from '../../components/admin/AdminTableScroll.jsx';
import PerformanceDetailDrawer from '../../components/admin/PerformanceDetailDrawer.jsx';
import ShowAllBar from '../../components/admin/ShowAllBar.jsx';
import {
  ADMIN_BTN_GHOST,
  ADMIN_BTN_PRIMARY,
  ADMIN_CARD,
  ADMIN_DEPT_BADGE,
  ADMIN_INPUT,
  ADMIN_ROW,
  ADMIN_SECTION_TITLE_PERF,
  ADMIN_THEAD,
  ROLE_PILL,
} from '../../components/adminBrand.js';
import TargetProgressBar from '../../components/sales/TargetProgressBar.jsx';
import useAuth from '../../hooks/useAuth.hook.js';
import useLimitedList from '../../hooks/useLimitedList.hook.js';
import { getPerformanceReport } from '../../services/report.service.js';
import {
  currentPktMonth,
  formatPktMonthLabel,
} from '../../utils/pktMonth.util.js';

const DEPT_TABS = [
  { id: 'sales', label: 'Sales' },
  { id: 'tech', label: 'Tech' },
  { id: 'cst', label: 'CST' },
];

const formatMoney = (value) => {
  const n = Number(value);
  if (!Number.isFinite(n)) return '—';
  return n.toLocaleString('en-US', {
    minimumFractionDigits: 0,
    maximumFractionDigits: 2,
  });
};

const formatPkt = (value) => {
  if (!value) return '—';
  return new Date(value).toLocaleString('en-PK', {
    timeZone: 'Asia/Karachi',
    day: '2-digit',
    month: 'short',
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  });
};

const scoreLabel = (score) =>
  score == null || Number.isNaN(Number(score)) ? '—' : `${score}%`;

/**
 * Super Admin + Auditor unified Performance page.
 * Identical layout for both; Auditor has no edit/override controls.
 */
export default function PerformancePage() {
  const { user } = useAuth();
  const readOnly = user?.role === 'admin' || user?.isAdmin !== true;

  const [deptTab, setDeptTab] = useState('sales');
  const [month, setMonth] = useState(currentPktMonth);
  const [selected, setSelected] = useState(null);

  const { data, isLoading, isError, error, isFetching } = useQuery({
    queryKey: ['performanceReport', month],
    queryFn: () => getPerformanceReport({ month }),
    placeholderData: keepPreviousData,
    refetchInterval: 60_000,
  });

  const rows = useMemo(() => {
    if (!data) return [];
    if (deptTab === 'tech') return data.tech || [];
    if (deptTab === 'cst') return data.cst || [];
    return data.sales || [];
  }, [data, deptTab]);

  const limited = useLimitedList(rows, {
    resetKey: `perf:${deptTab}:${month}`,
    dateFields: [],
  });

  const periodLabel =
    data?.period?.label || formatPktMonthLabel(month);

  const openEmployee = (row, e) => {
    e?.stopPropagation?.();
    setSelected(row);
  };

  return (
    <AdminShell title="Performance">
      <div
        data-readonly={readOnly ? 'true' : 'false'}
        className="space-y-6"
      >
        <p className="text-sm text-zinc-400">
          Track every employee across Sales, Tech, and CST under one roof
          {readOnly ? ' · view only for Auditor' : ''}
          {isFetching && !isLoading ? ' · refreshing…' : ''}
        </p>

        <div
          className={`${ADMIN_CARD} flex flex-wrap items-end justify-between gap-4`}
        >
          <div
            className="flex flex-wrap gap-2"
            role="tablist"
            aria-label="Performance departments"
          >
            {DEPT_TABS.map((tab) => {
              const active = deptTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setDeptTab(tab.id)}
                  className={active ? ADMIN_BTN_PRIMARY : ADMIN_BTN_GHOST}
                >
                  {tab.label}
                </button>
              );
            })}
          </div>

          <label className="flex flex-col gap-1 text-xs font-medium text-zinc-400">
            Month
            <input
              type="month"
              value={month}
              onChange={(e) => setMonth(e.target.value)}
              className={ADMIN_INPUT}
            />
          </label>
        </div>

        <p className="text-sm text-zinc-400">
          Showing{' '}
          <span className="text-zinc-200">{periodLabel}</span>
          {' · '}
          {rows.length} {deptTab === 'sales' ? 'salespeople' : 'people'}
        </p>

        {isLoading ? (
          <p className="py-10 text-center text-sm text-zinc-500">Loading…</p>
        ) : isError ? (
          <p className="py-10 text-center text-sm text-red-300">
            {error?.response?.data?.message ||
              'Failed to load performance report.'}
          </p>
        ) : (
          <section className="space-y-3">
            <div className="flex flex-wrap items-center gap-2">
              <span className={ADMIN_DEPT_BADGE.performance}>Performance</span>
              <h2 className={ADMIN_SECTION_TITLE_PERF}>
                {deptTab === 'sales'
                  ? 'Sales Performance'
                  : deptTab === 'tech'
                    ? 'Tech Performance'
                    : 'CST Performance'}
              </h2>
            </div>
            <AdminTableScroll>
              {rows.length === 0 ? (
                <p className="py-10 text-center text-sm text-zinc-500">
                  No employees found for this department.
                </p>
              ) : deptTab === 'sales' ? (
                <table className="min-w-full text-left text-sm text-zinc-200">
                  <thead className={ADMIN_THEAD}>
                    <tr>
                      <th className="px-4 py-3">Employee</th>
                      <th className="px-4 py-3">Role</th>
                      <th className="px-4 py-3">Callbacks / Deals</th>
                      <th className="px-4 py-3">Target Assigned</th>
                      <th className="px-4 py-3">Target Achieved</th>
                      <th className="px-4 py-3">Progress</th>
                      <th className="px-4 py-3">Attendance</th>
                      <th className="px-4 py-3">Last Task / Activity</th>
                    </tr>
                  </thead>
                  <tbody>
                    {limited.items.map((row) => (
                      <tr
                        key={String(row.userId)}
                        className={`${ADMIN_ROW} cursor-pointer`}
                        onClick={(e) => openEmployee(row, e)}
                      >
                        <td className="px-4 py-3 font-medium text-white">
                          {row.fullName || row.username || '—'}
                        </td>
                        <td className="px-4 py-3">
                          <span className={ROLE_PILL}>{row.roleLabel}</span>
                        </td>
                        <td className="px-4 py-3 tabular-nums">
                          {row.role === 'closer'
                            ? row.dealsClosed ?? 0
                            : `${row.callbacks ?? 0} / ${row.dealsClosed ?? 0}`}
                        </td>
                        <td className="px-4 py-3 tabular-nums">
                          {formatMoney(row.targetAssigned)}
                        </td>
                        <td className="px-4 py-3 tabular-nums">
                          {formatMoney(row.targetAchieved)}
                        </td>
                        <td className="px-4 py-3">
                          <TargetProgressBar
                            percent={row.progressPercent || 0}
                          />
                        </td>
                        <td className="px-4 py-3 tabular-nums">
                          {scoreLabel(row.attendanceScore)}
                        </td>
                        <td className="px-4 py-3">
                          <button
                            type="button"
                            className="text-left text-[#FF4B26] hover:underline"
                            onClick={(e) => openEmployee(row, e)}
                          >
                            {row.lastActivity?.label || '—'}
                          </button>
                          <p className="mt-0.5 text-xs text-zinc-500">
                            {formatPkt(row.lastActivity?.at)}
                          </p>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              ) : deptTab === 'tech' ? (
                <table className="min-w-full text-left text-sm text-zinc-200">
                  <thead className={ADMIN_THEAD}>
                    <tr>
                      <th className="px-4 py-3">Employee</th>
                      <th className="px-4 py-3">Role</th>
                      <th className="px-4 py-3">Assigned</th>
                      <th className="px-4 py-3">Completed</th>
                      <th className="px-4 py-3">Pending</th>
                      <th className="px-4 py-3">On-Time / Progress</th>
                      <th className="px-4 py-3">Attendance</th>
                      <th className="px-4 py-3">Last Task / Activity</th>
                    </tr>
                  </thead>
                  <tbody>
                    {limited.items.map((row) => (
                      <tr
                        key={String(row.userId)}
                        className={`${ADMIN_ROW} cursor-pointer`}
                        onClick={(e) => openEmployee(row, e)}
                      >
                        <td className="px-4 py-3 font-medium text-white">
                          {row.fullName || row.username || '—'}
                        </td>
                        <td className="px-4 py-3">
                          <span className={ROLE_PILL}>{row.roleLabel}</span>
                        </td>
                        <td className="px-4 py-3 tabular-nums">
                          {row.assignedProjects ?? 0}
                        </td>
                        <td className="px-4 py-3 tabular-nums text-emerald-300">
                          {row.completedTasks ?? 0}
                        </td>
                        <td className="px-4 py-3 tabular-nums text-amber-200">
                          {row.pendingTasks ?? 0}
                        </td>
                        <td className="px-4 py-3">
                          <TargetProgressBar
                            percent={row.progressPercent || 0}
                          />
                        </td>
                        <td className="px-4 py-3 tabular-nums">
                          {scoreLabel(row.attendanceScore)}
                        </td>
                        <td className="px-4 py-3">
                          <button
                            type="button"
                            className="text-left text-[#FF4B26] hover:underline"
                            onClick={(e) => openEmployee(row, e)}
                          >
                            {row.lastActivity?.label || '—'}
                          </button>
                          <p className="mt-0.5 text-xs text-zinc-500">
                            {formatPkt(row.lastActivity?.at)}
                          </p>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              ) : (
                <table className="min-w-full text-left text-sm text-zinc-200">
                  <thead className={ADMIN_THEAD}>
                    <tr>
                      <th className="px-4 py-3">Employee</th>
                      <th className="px-4 py-3">Role</th>
                      <th className="px-4 py-3">Active Clients</th>
                      <th className="px-4 py-3">Activation Calls</th>
                      <th className="px-4 py-3">Retention / Upsells</th>
                      <th className="px-4 py-3">Progress</th>
                      <th className="px-4 py-3">Attendance</th>
                      <th className="px-4 py-3">Last Task / Activity</th>
                    </tr>
                  </thead>
                  <tbody>
                    {limited.items.map((row) => (
                      <tr
                        key={String(row.userId)}
                        className={`${ADMIN_ROW} cursor-pointer`}
                        onClick={(e) => openEmployee(row, e)}
                      >
                        <td className="px-4 py-3 font-medium text-white">
                          {row.fullName || row.username || '—'}
                        </td>
                        <td className="px-4 py-3">
                          <span className={ROLE_PILL}>{row.roleLabel}</span>
                        </td>
                        <td className="px-4 py-3 tabular-nums">
                          {row.activeClients ?? 0}
                        </td>
                        <td className="px-4 py-3 tabular-nums">
                          {row.activationCalls ?? 0}
                        </td>
                        <td className="px-4 py-3 tabular-nums">
                          {formatMoney(row.retentionUpsellCollected)}
                        </td>
                        <td className="px-4 py-3">
                          <TargetProgressBar
                            percent={row.progressPercent || 0}
                          />
                        </td>
                        <td className="px-4 py-3 tabular-nums">
                          {scoreLabel(row.attendanceScore)}
                        </td>
                        <td className="px-4 py-3">
                          <button
                            type="button"
                            className="text-left text-[#FF4B26] hover:underline"
                            onClick={(e) => openEmployee(row, e)}
                          >
                            {row.lastActivity?.label || '—'}
                          </button>
                          <p className="mt-0.5 text-xs text-zinc-500">
                            {formatPkt(row.lastActivity?.at)}
                          </p>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </AdminTableScroll>
            <ShowAllBar
              total={limited.total}
              visibleCount={limited.visibleCount}
              showAll={limited.showAll}
              onToggle={limited.toggle}
              limit={limited.limit}
            />
          </section>
        )}
      </div>

      {selected ? (
        <PerformanceDetailDrawer
          employee={selected}
          periodLabel={periodLabel}
          onClose={() => setSelected(null)}
        />
      ) : null}
    </AdminShell>
  );
}
