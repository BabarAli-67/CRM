import { useMemo, useState } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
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
import useLimitedList from '../../hooks/useLimitedList.hook.js';
import { getSalesDepartmentReport } from '../../services/report.service.js';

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

function PeopleTable({ title, columns, rows, empty, resetKey }) {
  const limited = useLimitedList(rows, {
    resetKey: resetKey || title,
    dateFields: [],
  });
  // Keep API order when no date fields; still limit to top 15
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
                        idx === 0 ? 'font-medium text-white' : 'tabular-nums',
                      ].join(' ')}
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
 * Identical numbers for both; no edit/override controls on this screen.
 */
export default function SalesDepartmentPage() {
  const today = pktTodayKey();
  const [preset, setPreset] = useState('month');
  const [customFrom, setCustomFrom] = useState(today);
  const [customTo, setCustomTo] = useState(today);
  const [appliedCustom, setAppliedCustom] = useState({
    from: today,
    to: today,
  });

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

  const agentRows = agents.map((row) => ({
    key: String(row.userId),
    cells: [
      row.fullName || row.username || '—',
      row.callbacks ?? 0,
      row.leads ?? 0,
      row.sales ?? 0,
      formatMoney(row.revenue),
    ],
  }));

  const closerRows = closers.map((row) => ({
    key: String(row.userId),
    cells: [
      row.fullName || row.username || '—',
      row.salesClosed ?? 0,
      formatMoney(row.revenue),
    ],
  }));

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
          Sales Agents &amp; Closers · Asia/Karachi · read-only for Auditor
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
              columns={[
                'Agent Name',
                'Callbacks',
                'Leads',
                'Sales',
                'Revenue',
              ]}
              rows={agentRows}
              resetKey={`agents:${JSON.stringify(queryParams)}`}
            />

            <PeopleTable
              title="Closers"
              empty="No approved Closers found."
              columns={['Closer Name', 'Sales Closed', 'Revenue']}
              rows={closerRows}
              resetKey={`closers:${JSON.stringify(queryParams)}`}
            />
          </>
        )}
      </div>
    </AdminShell>
  );
}
