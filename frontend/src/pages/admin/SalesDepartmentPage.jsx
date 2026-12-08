import { useMemo, useState } from 'react';
import {
  keepPreviousData,
  useMutation,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query';
import AdminShell from '../../components/admin/AdminShell.jsx';
import AdminTableScroll from '../../components/admin/AdminTableScroll.jsx';
import ShowAllBar from '../../components/admin/ShowAllBar.jsx';
import {
  ADMIN_BTN_GHOST,
  ADMIN_BTN_PRIMARY,
  ADMIN_CARD,
  ADMIN_INPUT,
  ADMIN_ROW,
  ADMIN_THEAD,
} from '../../components/adminBrand.js';
import TargetProgressBar from '../../components/sales/TargetProgressBar.jsx';
import useAuth from '../../hooks/useAuth.hook.js';
import useLimitedList from '../../hooks/useLimitedList.hook.js';
import {
  getSalesDepartmentReport,
  setSalesTarget,
} from '../../services/report.service.js';
import { formatPktMonthLabel } from '../../utils/pktMonth.util.js';

const RANGE_PRESETS = [
  { id: 'today', label: 'Today' },
  { id: 'week', label: 'This Week' },
  { id: 'month', label: 'This Month' },
  { id: 'custom', label: 'Custom Date Range' },
];

const pktTodayKey = () =>
  new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Karachi' });

const formatMoney = (value) => {
  const n = Number(value);
  if (!Number.isFinite(n)) return '—';
  return n.toLocaleString('en-US', {
    minimumFractionDigits: 0,
    maximumFractionDigits: 2,
  });
};

function SummaryCard({ label, value, hint }) {
  return (
    <div className={ADMIN_CARD}>
      <p className="text-xs font-medium uppercase tracking-wide text-zinc-500">
        {label}
      </p>
      <p className="mt-2 font-display text-3xl font-semibold text-white">
        {value}
      </p>
      {hint ? <p className="mt-1 text-xs text-zinc-500">{hint}</p> : null}
    </div>
  );
}

function AssignTargetModal({ person, periodKey, onClose, onSaved }) {
  const [amount, setAmount] = useState(
    person?.targetAssigned > 0 ? String(person.targetAssigned) : ''
  );
  const [error, setError] = useState('');

  const mutation = useMutation({
    mutationFn: () =>
      setSalesTarget(person.userId, {
        amount: Number(amount),
        periodKey,
      }),
    onSuccess: () => {
      setError('');
      onSaved?.();
      onClose?.();
    },
    onError: (err) => {
      setError(
        err.response?.data?.message || 'Failed to save sales target.'
      );
    },
  });

  if (!person) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm">
      <button
        type="button"
        className="absolute inset-0 cursor-default"
        aria-label="Close assign target"
        onClick={onClose}
      />
      <div
        className={`relative w-full max-w-md space-y-4 ${ADMIN_CARD}`}
        role="dialog"
        aria-modal="true"
        aria-label="Assign sales target"
      >
        <div>
          <p className="text-[11px] font-medium uppercase tracking-wide text-zinc-500">
            Assign Target · {formatPktMonthLabel(periodKey)}
          </p>
          <h3 className="mt-1 font-display text-lg font-semibold text-white">
            {person.fullName || person.username || 'Team member'}
          </h3>
          <p className="mt-1 text-sm text-zinc-500">
            Monthly revenue target (PKT). Achieved updates from closed deals in
            the selected report range.
          </p>
        </div>

        <label className="block space-y-1.5 text-sm text-zinc-300">
          <span>Target Assigned</span>
          <input
            type="number"
            min="0"
            step="1"
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
            className={`w-full ${ADMIN_INPUT}`}
            placeholder="e.g. 50000"
            autoFocus
          />
        </label>

        {error ? (
          <p className="rounded-xl border border-red-500/30 bg-red-500/10 px-3 py-2 text-sm text-red-300">
            {error}
          </p>
        ) : null}

        <div className="flex flex-wrap justify-end gap-2">
          <button type="button" className={ADMIN_BTN_GHOST} onClick={onClose}>
            Cancel
          </button>
          <button
            type="button"
            className={ADMIN_BTN_PRIMARY}
            disabled={mutation.isPending || amount === '' || Number(amount) < 0}
            onClick={() => mutation.mutate()}
          >
            {mutation.isPending ? 'Saving…' : 'Save Target'}
          </button>
        </div>
      </div>
    </div>
  );
}

function PeopleTable({
  title,
  columns,
  rows,
  empty,
  resetKey,
}) {
  const limited = useLimitedList(rows, {
    resetKey: resetKey || title,
    dateFields: [],
  });
  const visibleRows = limited.items;

  return (
    <section className="space-y-3">
      <div>
        <h2 className="font-display text-lg font-semibold text-white">
          {title}
        </h2>
      </div>
      <AdminTableScroll>
        {rows.length === 0 ? (
          <p className="py-8 text-center text-sm text-zinc-500">{empty}</p>
        ) : (
          <table className="min-w-full text-left text-sm text-zinc-200">
            <thead className={ADMIN_THEAD}>
              <tr>
                {columns.map((col) => (
                  <th key={col} className="px-4 py-3">
                    {col}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {visibleRows.map((row) => (
                <tr key={row.key} className={ADMIN_ROW}>
                  {row.cells.map((cell, idx) => (
                    <td
                      key={`${row.key}-${idx}`}
                      className={[
                        'px-4 py-3',
                        idx === 0 ? 'font-medium text-white' : '',
                        row.numeric?.[idx] ? 'tabular-nums' : '',
                      ]
                        .filter(Boolean)
                        .join(' ')}
                    >
                      {cell}
                    </td>
                  ))}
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
  );
}

/**
 * Super Admin + Auditor Sales department view.
 * Target assign/edit for Super Admin only; Auditor is strictly read-only.
 */
export default function SalesDepartmentPage() {
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const canWrite = user?.isAdmin === true;

  const today = pktTodayKey();
  const [preset, setPreset] = useState('month');
  const [customFrom, setCustomFrom] = useState(today);
  const [customTo, setCustomTo] = useState(today);
  const [appliedCustom, setAppliedCustom] = useState({
    from: today,
    to: today,
  });
  const [assignTarget, setAssignTarget] = useState(null);

  const queryParams = useMemo(() => {
    if (preset === 'custom') {
      return {
        preset: 'custom',
        from: appliedCustom.from,
        to: appliedCustom.to,
      };
    }
    return { preset };
  }, [preset, appliedCustom]);

  const { data, isLoading, isError, error, isFetching } = useQuery({
    queryKey: ['salesDepartmentReport', queryParams],
    queryFn: () => getSalesDepartmentReport(queryParams),
    placeholderData: keepPreviousData,
  });

  const summary = data?.summary;
  const agents = data?.agents || [];
  const closers = data?.closers || [];
  const targetPeriodKey =
    data?.period?.targetPeriodKey || today.slice(0, 7);

  const targetCells = (row) => [
    formatMoney(row.targetAssigned),
    formatMoney(row.targetAchieved ?? row.revenue),
    <TargetProgressBar
      key={`${row.userId}-bar`}
      percent={row.targetProgressPercent || 0}
    />,
    ...(canWrite
      ? [
          <button
            key={`${row.userId}-assign`}
            type="button"
            className={ADMIN_BTN_GHOST}
            onClick={() =>
              setAssignTarget({
                userId: row.userId,
                fullName: row.fullName,
                username: row.username,
                targetAssigned: row.targetAssigned,
              })
            }
          >
            {row.targetAssigned > 0 ? 'Edit Target' : 'Assign Target'}
          </button>,
        ]
      : []),
  ];

  const agentRows = agents.map((row) => ({
    key: String(row.userId),
    numeric: [false, true, true, true, true, true, true, false],
    cells: [
      row.fullName || row.username || '—',
      row.callbacks ?? 0,
      row.leads ?? 0,
      row.sales ?? 0,
      formatMoney(row.revenue),
      ...targetCells(row),
    ],
  }));

  const formatUpsellCell = (row) => {
    // Values are keyed to this Closer userId on the API — never shared/placeholder.
    const amount = Number(row.upsellRevenue) || 0;
    const count = Number(row.upsellCount) || 0;
    if (amount <= 0 && count <= 0) {
      return <span className="text-zinc-500">—</span>;
    }
    return (
      <div className="space-y-0.5" title={`Closer ${row.fullName || row.username || row.userId}`}>
        <p className="tabular-nums font-medium text-zinc-200">
          {formatMoney(amount)}
        </p>
        <p className="text-xs text-zinc-500">
          {count} upsell{count === 1 ? '' : 's'}
        </p>
      </div>
    );
  };

  const closerRows = closers.map((row) => ({
    key: String(row.userId),
    numeric: [false, true, true, true, true, true, false],
    cells: [
      row.fullName || row.username || '—',
      row.salesClosed ?? 0,
      formatMoney(row.revenue),
      formatUpsellCell(row),
      ...targetCells(row),
    ],
  }));

  const agentColumns = [
    'Agent Name',
    'Callbacks',
    'Leads',
    'Sales',
    'Revenue',
    'Target Assigned',
    'Target Achieved',
    'Target Progress',
    ...(canWrite ? ['Actions'] : []),
  ];

  const closerColumns = [
    'Closer Name',
    'Sales Closed',
    'Revenue',
    'Upsell',
    'Target Assigned',
    'Target Achieved',
    'Target Progress',
    ...(canWrite ? ['Actions'] : []),
  ];

  const applyCustomRange = () => {
    if (!customFrom || !customTo) return;
    if (customTo < customFrom) return;
    setAppliedCustom({ from: customFrom, to: customTo });
    setPreset('custom');
  };

  return (
    <AdminShell title="Sales">
      <div className="space-y-6">
        <p className="text-sm text-zinc-400">
          Sales Agents &amp; Closers · Asia/Karachi
          {canWrite ? '' : ' · read-only for Auditor'}
        </p>

        <div
          className={`${ADMIN_CARD} flex flex-wrap items-end justify-between gap-4`}
        >
          <div className="flex flex-wrap gap-2">
            {RANGE_PRESETS.map((item) => {
              const active = preset === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setPreset(item.id)}
                  className={active ? ADMIN_BTN_PRIMARY : ADMIN_BTN_GHOST}
                >
                  {item.label}
                </button>
              );
            })}
          </div>

          {preset === 'custom' ? (
            <div className="flex flex-wrap items-end gap-3">
              <label className="block space-y-1.5 text-sm text-zinc-300">
                <span>From</span>
                <input
                  type="date"
                  value={customFrom}
                  onChange={(e) => setCustomFrom(e.target.value)}
                  className={ADMIN_INPUT}
                />
              </label>
              <label className="block space-y-1.5 text-sm text-zinc-300">
                <span>To</span>
                <input
                  type="date"
                  value={customTo}
                  onChange={(e) => setCustomTo(e.target.value)}
                  className={ADMIN_INPUT}
                />
              </label>
              <button
                type="button"
                onClick={applyCustomRange}
                className={ADMIN_BTN_PRIMARY}
              >
                Apply
              </button>
            </div>
          ) : null}
        </div>

        <p className="text-sm text-zinc-400">
          Showing{' '}
          <span className="text-zinc-200">
            {data?.period?.label || '—'}
          </span>
          {' · '}
          Targets for{' '}
          <span className="text-zinc-200">
            {formatPktMonthLabel(targetPeriodKey)}
          </span>
          {isFetching && !isLoading ? ' · refreshing…' : ''}
        </p>

        {isLoading ? (
          <p className="py-10 text-center text-sm text-zinc-500">Loading…</p>
        ) : isError ? (
          <p className="py-10 text-center text-sm text-red-300">
            {error?.response?.data?.message ||
              'Failed to load Sales department report.'}
          </p>
        ) : (
          <>
            <section className="grid gap-3 sm:grid-cols-2">
              <SummaryCard
                label="Total Sales / Deals"
                value={summary?.totalClosedSales ?? 0}
                hint={`Closer Deals: ${summary?.closerDealsCount ?? 0}`}
              />
              <SummaryCard
                label="Total Revenue"
                value={formatMoney(summary?.totalRevenue)}
                hint="Base + Closer Upsell + CST Upsell + Retention"
              />
            </section>

            <section className="space-y-3">
              <h2 className="font-display text-lg font-semibold text-white">
                Revenue &amp; Upsell Breakdown
              </h2>
              <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
                <SummaryCard
                  label="Base Sales Revenue"
                  value={formatMoney(summary?.baseSalesRevenue)}
                  hint="Closed deal offers"
                />
                <SummaryCard
                  label="Closer Upsell Revenue"
                  value={formatMoney(summary?.closerUpsellRevenue)}
                  hint="Handoff upsells"
                />
                <SummaryCard
                  label="CST Upsell Revenue"
                  value={formatMoney(summary?.cstUpsellRevenue)}
                  hint="CST ledger upsells"
                />
                <SummaryCard
                  label="CST Retention Revenue"
                  value={formatMoney(summary?.cstRetentionRevenue)}
                  hint="Retention payments"
                />
              </div>
            </section>

            <PeopleTable
              title="Sales Agents"
              empty="No approved Sales Agents found."
              columns={agentColumns}
              rows={agentRows}
              resetKey={`agents:${JSON.stringify(queryParams)}`}
            />

            <PeopleTable
              title="Closers"
              empty="No approved Closers found."
              columns={closerColumns}
              rows={closerRows}
              resetKey={`closers:${JSON.stringify(queryParams)}`}
            />
          </>
        )}
      </div>

      {canWrite && assignTarget ? (
        <AssignTargetModal
          person={assignTarget}
          periodKey={targetPeriodKey}
          onClose={() => setAssignTarget(null)}
          onSaved={() => {
            queryClient.invalidateQueries({
              queryKey: ['salesDepartmentReport'],
            });
          }}
        />
      ) : null}
    </AdminShell>
  );
}
