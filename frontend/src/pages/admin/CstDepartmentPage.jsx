import { useMemo, useState } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import AdminShell from '../../components/admin/AdminShell.jsx';
import AdminTableScroll from '../../components/admin/AdminTableScroll.jsx';
import CstClientHistoryDrawer from '../../components/admin/CstClientHistoryDrawer.jsx';
import ShowAllBar from '../../components/admin/ShowAllBar.jsx';
import {
  ADMIN_BTN_GHOST,
  ADMIN_BTN_PRIMARY,
  ADMIN_CARD,
  ADMIN_DEPT_BADGE,
  ADMIN_INPUT,
  ADMIN_METRIC_LABEL,
  ADMIN_ROW,
  ADMIN_SECTION_TITLE_CST,
  ADMIN_THEAD,
} from '../../components/adminBrand.js';
import useLimitedList from '../../hooks/useLimitedList.hook.js';
import { getCstDepartmentReport } from '../../services/report.service.js';
import { formatMoneyAmount } from '../../utils/formatPayment.util.js';

const FILTERS = [
  { id: 'all', label: 'All' },
  { id: 'paid', label: 'Paid' },
  { id: 'unpaid', label: 'Unpaid / Pending' },
];

const RANGE_PRESETS = [
  { id: 'today', label: 'Today' },
  { id: 'week', label: 'This Week' },
  { id: 'month', label: 'This Month' },
  { id: 'custom', label: 'Custom Date Range' },
];

const pktTodayKey = () =>
  new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Karachi' });

function SummaryCard({ label, value, active, onClick, hint }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={[
        ADMIN_CARD,
        'w-full text-left transition',
        active
          ? 'border-[#FF4B26]/50 ring-2 ring-[#FF4B26]/25'
          : 'hover:border-white/15',
      ].join(' ')}
    >
      <p className={ADMIN_METRIC_LABEL}>{label}</p>
      <p className="mt-2 font-display text-3xl font-bold text-white">{value}</p>
      {hint ? <p className="mt-1 text-xs text-zinc-500">{hint}</p> : null}
    </button>
  );
}

/**
 * Super Admin + Auditor CST department view.
 * Identical numbers and history for both; Auditor remains view-only (no edit UI).
 */
export default function CstDepartmentPage() {
  const [filter, setFilter] = useState('all');
  const [search, setSearch] = useState('');
  const [selectedLeadId, setSelectedLeadId] = useState(null);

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
    queryKey: ['cstDepartmentReport', queryParams],
    queryFn: () => getCstDepartmentReport(queryParams),
    placeholderData: keepPreviousData,
    refetchInterval: 30_000,
  });

  const summary = data?.summary;
  const clients = data?.clients || [];

  const filteredClients = useMemo(() => {
    const q = search.trim().toLowerCase();
    return clients.filter((row) => {
      if (filter === 'paid' && row.paymentStatus !== 'Paid') return false;
      if (filter === 'unpaid' && row.paymentStatus === 'Paid') return false;
      if (!q) return true;
      const hay = [
        row.businessName,
        row.clientName,
        row.assignedCstManager,
        row.services,
        row.paymentStatus,
        row.upsellRetentionStatus,
        row.techProjectStatus,
        row.projectNumber != null ? `#${row.projectNumber}` : '',
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      return hay.includes(q);
    });
  }, [clients, filter, search]);

  const limitedClients = useLimitedList(filteredClients, {
    resetKey: `cst:${filter}:${search.trim().toLowerCase()}:${JSON.stringify(queryParams)}`,
    dateFields: ['handedOverAt', 'closedAt', 'updatedAt'],
  });

  const selectFilter = (next) => setFilter(next);

  const applyCustomRange = () => {
    if (!customFrom || !customTo) return;
    if (customTo < customFrom) return;
    setAppliedCustom({ from: customFrom, to: customTo });
    setPreset('custom');
  };

  return (
    <AdminShell title="CST">
      <div className="space-y-6">
        <p className="text-sm text-zinc-400">
          CST clients · payments · full lifecycle history · Asia/Karachi ·
          read-only for Auditor
        </p>

        <div
          className={`${ADMIN_CARD} flex flex-wrap items-end justify-between gap-4`}
        >
          <div className="flex flex-wrap gap-2" role="tablist" aria-label="CST period">
            {RANGE_PRESETS.map((item) => {
              const active = preset === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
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
          <span className="text-zinc-200">{data?.period?.label || '—'}</span>
          {isFetching && !isLoading ? ' · refreshing…' : ''}
        </p>

        {isLoading ? (
          <p className="py-10 text-center text-sm text-zinc-500">Loading…</p>
        ) : isError ? (
          <p className="py-10 text-center text-sm text-red-300">
            {error?.response?.data?.message ||
              'Failed to load CST department report.'}
          </p>
        ) : (
          <>
            <section className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
              <SummaryCard
                label="Sales → CST Handoffs"
                value={summary?.salesToCstHandoffs ?? 0}
                hint="Closed sales forwarded to CST"
                active={filter === 'all'}
                onClick={() => selectFilter('all')}
              />
              <SummaryCard
                label="Total Clients"
                value={summary?.totalClients ?? 0}
                hint="Clients managed in CST"
                active={filter === 'all'}
                onClick={() => selectFilter('all')}
              />
              <SummaryCard
                label="Paid Clients"
                value={summary?.paidClients ?? 0}
                hint="Fully paid"
                active={filter === 'paid'}
                onClick={() => selectFilter('paid')}
              />
              <SummaryCard
                label="Unpaid / Pending Clients"
                value={summary?.unpaidPendingClients ?? 0}
                hint="Open balances"
                active={filter === 'unpaid'}
                onClick={() => selectFilter('unpaid')}
              />
            </section>

            <section className="space-y-3">
              <div className="flex flex-wrap items-center gap-2">
                <span className={ADMIN_DEPT_BADGE.cst}>CST</span>
                <h2 className={ADMIN_SECTION_TITLE_CST}>CST Revenue</h2>
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                <SummaryCard
                  label="CST Upsell Revenue"
                  value={formatMoneyAmount(summary?.cstUpsellRevenue)}
                  hint={`CST ledger upsells · ${data?.period?.label || 'period'}`}
                />
                <SummaryCard
                  label="CST Retention Revenue"
                  value={formatMoneyAmount(summary?.cstRetentionRevenue)}
                  hint={`Retention payments · ${data?.period?.label || 'period'}`}
                />
              </div>
            </section>

            <div
              className={`${ADMIN_CARD} flex flex-wrap items-center justify-between gap-3`}
            >
              <div className="flex flex-wrap gap-2" role="tablist" aria-label="Payment filters">
                {FILTERS.map((item) => {
                  const active = filter === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      role="tab"
                      aria-selected={active}
                      onClick={() => selectFilter(item.id)}
                      className={active ? ADMIN_BTN_PRIMARY : ADMIN_BTN_GHOST}
                    >
                      {item.label}
                    </button>
                  );
                })}
              </div>
              <label className="block min-w-[14rem] flex-1 space-y-1.5 text-sm text-zinc-300 sm:max-w-sm">
                <span className="sr-only">Search clients</span>
                <input
                  type="search"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search business, client, manager, services…"
                  className={`w-full ${ADMIN_INPUT}`}
                />
              </label>
            </div>

            <section className="space-y-3">
              <div className="flex flex-wrap items-end justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <span className={ADMIN_DEPT_BADGE.cst}>CST</span>
                  <h2 className={ADMIN_SECTION_TITLE_CST}>CST Clients</h2>
                </div>
                <p className="text-sm text-zinc-500">
                  {limitedClients.visibleCount} of {filteredClients.length} shown
                  {filter !== 'all' ? ` · ${FILTERS.find((f) => f.id === filter)?.label}` : ''}
                </p>
              </div>

              <AdminTableScroll>
                {filteredClients.length === 0 ? (
                  <p className="py-10 text-center text-sm text-zinc-500">
                    No CST clients match this period and filter.
                  </p>
                ) : (
                  <table className="min-w-full text-left text-sm text-zinc-200">
                    <thead className={ADMIN_THEAD}>
                      <tr>
                        <th className="px-4 py-3">Business / Client</th>
                        <th className="px-4 py-3">Assigned CST Manager</th>
                        <th className="px-4 py-3">Services</th>
                        <th className="px-4 py-3">Payment Status</th>
                        <th className="px-4 py-3">Paid / Pending</th>
                        <th className="px-4 py-3">Upsell / Retention</th>
                        <th className="px-4 py-3">Tech Project Status</th>
                      </tr>
                    </thead>
                    <tbody>
                      {limitedClients.items.map((row) => (
                        <tr
                          key={String(row.leadId)}
                          className={`${ADMIN_ROW} cursor-pointer`}
                          onClick={() => setSelectedLeadId(String(row.leadId))}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter' || e.key === ' ') {
                              e.preventDefault();
                              setSelectedLeadId(String(row.leadId));
                            }
                          }}
                          tabIndex={0}
                          role="button"
                          aria-label={`Open history for ${
                            row.businessName || row.clientName || 'client'
                          }`}
                        >
                          <td className="px-4 py-3">
                            <p className="font-medium text-white">
                              {row.businessName || '—'}
                              {row.projectNumber != null
                                ? ` · #${row.projectNumber}`
                                : ''}
                            </p>
                            <p className="text-xs text-zinc-500">
                              {row.clientName || '—'}
                            </p>
                          </td>
                          <td className="px-4 py-3">
                            {row.assignedCstManager || '—'}
                          </td>
                          <td className="max-w-[12rem] px-4 py-3">
                            <span className="line-clamp-2">
                              {row.services || '—'}
                            </span>
                          </td>
                          <td className="px-4 py-3">
                            <span
                              className={
                                row.paymentStatus === 'Paid'
                                  ? 'text-emerald-300'
                                  : 'text-amber-300'
                              }
                            >
                              {row.paymentStatus}
                            </span>
                          </td>
                          <td className="px-4 py-3 tabular-nums">
                            <span className="text-emerald-300">
                              {formatMoneyAmount(row.totalPaid)}
                            </span>
                            <span className="text-zinc-500"> / </span>
                            <span
                              className={
                                Number(row.totalPending) > 0
                                  ? 'text-[#FF4B26]'
                                  : 'text-zinc-300'
                              }
                            >
                              {formatMoneyAmount(row.totalPending)}
                            </span>
                          </td>
                          <td className="max-w-[11rem] px-4 py-3">
                            <span className="line-clamp-2">
                              {row.upsellRetentionStatus || '—'}
                            </span>
                          </td>
                          <td className="px-4 py-3">
                            {row.techProjectStatus || '—'}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </AdminTableScroll>
              <ShowAllBar
                total={limitedClients.total}
                visibleCount={limitedClients.visibleCount}
                showAll={limitedClients.showAll}
                onToggle={limitedClients.toggle}
                limit={limitedClients.limit}
              />
            </section>
          </>
        )}
      </div>

      {selectedLeadId ? (
        <CstClientHistoryDrawer
          leadId={selectedLeadId}
          onClose={() => setSelectedLeadId(null)}
        />
      ) : null}
    </AdminShell>
  );
}
