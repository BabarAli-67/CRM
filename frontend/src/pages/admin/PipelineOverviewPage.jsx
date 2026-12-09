import { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import useAuth from '../../hooks/useAuth.hook.js';
import { getAllCallbacks } from '../../services/callback.service.js';
import { getAllLeads } from '../../services/lead.service.js';
import { getHandoverQueue } from '../../services/handover.service.js';
import AdminShell from '../../components/admin/AdminShell.jsx';
import AdminTableScroll from '../../components/admin/AdminTableScroll.jsx';
import CstClientHistoryDrawer from '../../components/admin/CstClientHistoryDrawer.jsx';
import ShowAllBar from '../../components/admin/ShowAllBar.jsx';
import OverrideReassignModal from '../../components/handover/OverrideReassignModal.jsx';
import useLimitedList from '../../hooks/useLimitedList.hook.js';
import { formatUserRef } from '../../utils/formatUserRef.util.js';
import {
  formatCstStatus,
  formatPaymentSummary,
  getClientRevenueTotals,
} from '../../utils/formatPayment.util.js';
import {
  currentPktMonth,
  formatPktMonthLabel,
  pktMonthKey,
} from '../../utils/pktMonth.util.js';
import {
  ADMIN_BTN_GHOST,
  ADMIN_BTN_PRIMARY,
  ADMIN_CARD,
  ADMIN_DEPT_BADGE,
  ADMIN_METRIC_LABEL,
  ADMIN_ROW,
  ADMIN_SECTION_TITLE_PIPELINE,
  ADMIN_THEAD,
} from '../../components/adminBrand.js';

const TABS = [
  { id: 'callbacks', label: 'Callbacks' },
  { id: 'activeLeads', label: 'Active Leads' },
  { id: 'closedSales', label: 'Closed Sales' },
  { id: 'handover', label: 'Handover Queue' },
  { id: 'techProjects', label: 'Tech Projects' },
];

const PIPELINE_CSV_HEADERS = [
  'Client Name',
  'Client Main',
  'Business Name',
  'Personal Phone',
  'Client Email',
  'Source Link',
];

const escapeCsvCell = (value) => {
  if (value === null || value === undefined) return '';
  const s = String(value);
  if (/[",\n\r]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
  return s;
};

const downloadPipelineCsv = (filename, rows) => {
  const lines = [
    PIPELINE_CSV_HEADERS.map(escapeCsvCell).join(','),
    ...rows.map((row) => row.map(escapeCsvCell).join(',')),
  ];
  const blob = new Blob([lines.join('\r\n')], {
    type: 'text/csv;charset=utf-8;',
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
};

const csvClientEmail = (row) =>
  row?.personalEmail || row?.businessEmail || row?.email || '';

const csvSourceLink = (row) =>
  row?.websiteLink || row?.businessLink || row?.gmbLink || '';

/** Map a callback or lead row into the shared Pipeline CSV columns. */
const toPipelineCsvRow = (row) => {
  const clientName = row?.clientName || '';
  return [
    clientName,
    clientName,
    row?.businessName || '',
    row?.personalPhone || '',
    csvClientEmail(row),
    csvSourceLink(row),
  ];
};

const formatPkt = (value) => {
  if (!value) return '—';
  return new Date(value).toLocaleString('en-PK', {
    timeZone: 'Asia/Karachi',
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  });
};

const personLabel = (ref) => formatUserRef(ref) || '—';

/** Payment summary — never render cardReferenceToken. */
function paymentSummary(payment) {
  return formatPaymentSummary(payment);
}

const formatMoney = (value) => {
  const n = Number(value);
  if (!Number.isFinite(n)) return '$0';
  return `$${n.toLocaleString('en-US', {
    minimumFractionDigits: 0,
    maximumFractionDigits: 2,
  })}`;
};

const hasTechAssignee = (lead) => {
  if (lead?.handover?.assignedTechId) return true;
  return (
    Array.isArray(lead?.handover?.assignedTechIds) &&
    lead.handover.assignedTechIds.length > 0
  );
};

/** Live tech milestones — In Progress buckets + Completed. */
const TECH_LIVE_STATUSES = ['assigned', 'in_progress', 'ongoing_seo', 'completed'];
const TECH_IN_PROGRESS_STATUSES = ['assigned', 'in_progress', 'ongoing_seo'];

const resolveTechProgress = (lead) => {
  const status = lead?.handover?.techStatus || lead?.handover?.cstStatus;
  if (status === 'completed') return 'completed';
  if (TECH_IN_PROGRESS_STATUSES.includes(status)) return 'in_progress';
  return null;
};

const techProgressLabel = (lead) => {
  const progress = resolveTechProgress(lead);
  if (progress === 'completed') return 'Completed';
  if (progress === 'in_progress') return 'In Progress';
  return lead?.handover?.cstStatus || lead?.handover?.techStatus || '—';
};

function SummaryCard({ label, value, hint, active, onClick }) {
  const className = [
    ADMIN_CARD,
    onClick ? 'w-full text-left transition' : '',
    onClick && active
      ? 'border-[#FF4B26]/50 ring-2 ring-[#FF4B26]/25'
      : onClick
        ? 'hover:border-white/15'
        : '',
  ]
    .filter(Boolean)
    .join(' ');

  const body = (
    <>
      <p className={ADMIN_METRIC_LABEL}>{label}</p>
      <p className="mt-2 font-display text-3xl font-bold text-white">{value}</p>
      {hint ? <p className="mt-1 text-xs text-zinc-500">{hint}</p> : null}
    </>
  );

  if (onClick) {
    return (
      <button type="button" onClick={onClick} className={className}>
        {body}
      </button>
    );
  }

  return <div className={className}>{body}</div>;
}

function PipelineSummaryCards({ cards }) {
  if (!cards?.length) return null;
  const cols =
    cards.length >= 4
      ? 'sm:grid-cols-2 xl:grid-cols-4'
      : cards.length === 3
        ? 'sm:grid-cols-3'
        : 'sm:grid-cols-2';
  return (
    <section className={`grid gap-3 ${cols}`} aria-label="Pipeline summary">
      {cards.map((card) => (
        <SummaryCard
          key={card.label}
          label={card.label}
          value={card.value}
          hint={card.hint}
          active={card.active}
          onClick={card.onClick}
        />
      ))}
    </section>
  );
}

/**
 * Super Admin unified pipeline.
 * Write controls when useAuth().user.isAdmin === true (super_admin).
 */
export default function PipelineOverviewPage() {
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const [tab, setTab] = useState('callbacks');
  const [techProgressFilter, setTechProgressFilter] = useState('all');
  const [overrideTarget, setOverrideTarget] = useState(null);
  const [historyLeadId, setHistoryLeadId] = useState(null);
  const [flash, setFlash] = useState('');
  const [closedMonth, setClosedMonth] = useState(currentPktMonth);
  const closedMonthPinnedRef = useRef(false);

  const canWrite = user?.isAdmin === true;
  const liveClosedMonth = currentPktMonth();

  useEffect(() => {
    const id = window.setInterval(() => {
      if (closedMonthPinnedRef.current) return;
      const live = currentPktMonth();
      setClosedMonth((prev) => (prev === live ? prev : live));
    }, 60_000);
    return () => window.clearInterval(id);
  }, []);

  const selectClosedMonth = (value) => {
    const next = value || currentPktMonth();
    closedMonthPinnedRef.current = next !== currentPktMonth();
    setClosedMonth(next);
  };

  const callbacksQuery = useQuery({
    queryKey: ['pipeline', 'callbacks'],
    queryFn: getAllCallbacks,
    enabled: tab === 'callbacks',
    refetchInterval: 60_000,
  });

  const leadsQuery = useQuery({
    queryKey: ['pipeline', 'leads'],
    queryFn: getAllLeads,
    enabled: ['activeLeads', 'closedSales', 'techProjects'].includes(tab),
    refetchInterval: 30_000,
  });

  const handoverQuery = useQuery({
    queryKey: ['pipeline', 'handoverQueue'],
    queryFn: getHandoverQueue,
    enabled: tab === 'handover',
    refetchInterval: 60_000,
  });

  const allLeads = leadsQuery.data || [];

  const activeLeads = useMemo(
    () => allLeads.filter((l) => l.stage === 'active'),
    [allLeads]
  );

  const closedSales = useMemo(
    () =>
      allLeads.filter(
        (l) =>
          l.stage === 'closed_sale' && pktMonthKey(l.closedAt) === closedMonth
      ),
    [allLeads, closedMonth]
  );

  const techProjects = useMemo(
    () =>
      allLeads.filter(
        (l) =>
          l.stage === 'closed_sale' &&
          hasTechAssignee(l) &&
          TECH_LIVE_STATUSES.includes(l.handover?.cstStatus)
      ),
    [allLeads]
  );

  const handoverRows = handoverQuery.data || [];

  const summaryCards = useMemo(() => {
    if (tab === 'callbacks') {
      const rows = callbacksQuery.data || [];
      let pending = 0;
      let completed = 0;
      let transferredPromoted = 0;
      for (const row of rows) {
        const status = row.status || 'pending';
        if (status === 'completed') completed += 1;
        else if (status === 'transferred' || status === 'promoted') {
          transferredPromoted += 1;
        } else if (status === 'pending' || status === 'attended') {
          pending += 1;
        }
      }
      return [
        { label: 'Total Callbacks', value: rows.length },
        { label: 'Pending', value: pending, hint: 'Open / attended' },
        { label: 'Completed', value: completed },
        {
          label: 'Transferred / Promoted',
          value: transferredPromoted,
        },
      ];
    }

    if (tab === 'activeLeads') {
      let neu = 0;
      let followUp = 0;
      let ready = 0;
      for (const lead of activeLeads) {
        const status = lead.status || 'with_agent';
        if (status === 'with_closer' || status === 'in_progress') {
          ready += 1;
        } else if (lead.followUp?.callbackAt) {
          followUp += 1;
        } else {
          neu += 1;
        }
      }
      return [
        { label: 'Total Active Leads', value: activeLeads.length },
        { label: 'New / Unassigned', value: neu },
        { label: 'In Follow-up', value: followUp },
        { label: 'Ready to Close', value: ready, hint: 'With closer' },
      ];
    }

    if (tab === 'closedSales') {
      let dealValue = 0;
      let collected = 0;
      let pending = 0;
      for (const lead of closedSales) {
        const revenue = getClientRevenueTotals(lead);
        dealValue += revenue.totalContractValue || 0;
        collected += revenue.totalCollected || 0;
        pending += revenue.totalPending || 0;
      }
      return [
        { label: 'Total Closed Sales', value: closedSales.length },
        { label: 'Total Deal Value ($)', value: formatMoney(dealValue) },
        { label: 'Paid / Collected ($)', value: formatMoney(collected) },
        { label: 'Pending Balance ($)', value: formatMoney(pending) },
      ];
    }

    if (tab === 'handover') {
      let pendingActivation = 0;
      let forwardedToTech = 0;
      for (const lead of handoverRows) {
        const cst = lead.handover?.cstStatus;
        if (cst === 'pending_review') pendingActivation += 1;
        else if (cst === 'onboarded') forwardedToTech += 1;
      }
      return [
        {
          label: 'Total in Handover Queue',
          value: handoverRows.length,
        },
        {
          label: 'Pending CST Activation',
          value: pendingActivation,
          hint: 'Awaiting CST onboard',
        },
        {
          label: 'Forwarded to Tech',
          value: forwardedToTech,
          hint: 'Onboarded · awaiting assign',
        },
      ];
    }

    if (tab === 'techProjects') {
      let inProgress = 0;
      let completed = 0;
      for (const lead of techProjects) {
        const progress = resolveTechProgress(lead);
        if (progress === 'completed') completed += 1;
        else if (progress === 'in_progress') inProgress += 1;
      }
      return [
        {
          label: 'All',
          value: techProjects.length,
          hint: 'In progress + completed',
          active: techProgressFilter === 'all',
          onClick: () => setTechProgressFilter('all'),
        },
        {
          label: 'In Progress',
          value: inProgress,
          hint: 'Assigned · live · ongoing SEO',
          active: techProgressFilter === 'in_progress',
          onClick: () => setTechProgressFilter('in_progress'),
        },
        {
          label: 'Completed',
          value: completed,
          hint: 'Finished Tech projects',
          active: techProgressFilter === 'completed',
          onClick: () => setTechProgressFilter('completed'),
        },
      ];
    }

    return [];
  }, [
    tab,
    callbacksQuery.data,
    activeLeads,
    closedSales,
    handoverRows,
    techProjects,
    techProgressFilter,
  ]);

  const invalidatePipeline = () => {
    queryClient.invalidateQueries({ queryKey: ['pipeline'] });
    queryClient.invalidateQueries({ queryKey: ['handoverQueue'] });
    queryClient.invalidateQueries({ queryKey: ['allCallbacks'] });
  };

  return (
    <AdminShell title="Pipeline">
      <div className="space-y-6">
        <p className="text-sm text-zinc-400">
          Super Admin · full pipeline with override controls
        </p>

        {flash ? (
          <p className="text-sm text-emerald-300">{flash}</p>
        ) : null}

        <nav
          className="flex flex-wrap gap-2 rounded-2xl border border-white/[0.07] bg-[#131518]/60 p-1.5 backdrop-blur-md"
          aria-label="Pipeline tabs"
        >
          {TABS.map((item) => {
            const active = tab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  setFlash('');
                  setTab(item.id);
                  if (item.id === 'techProjects') {
                    setTechProgressFilter('all');
                  }
                }}
                className={`relative flex-1 rounded-xl px-4 py-2.5 font-display text-sm font-semibold transition sm:flex-none ${
                  active
                    ? 'bg-gradient-to-r from-[#FF4B26] via-[#F23B18] to-[#C92000] text-white shadow-lg shadow-orange-950/40'
                    : 'text-zinc-400 hover:bg-white/[0.03] hover:text-white'
                }`}
              >
                {item.label}
              </button>
            );
          })}
        </nav>

        <PipelineSummaryCards cards={summaryCards} />

        {tab === 'callbacks' ? (
          <CallbacksPanel query={callbacksQuery} />
        ) : null}

        {tab === 'activeLeads' ? (
          <ActiveLeadsPanel
            leads={activeLeads}
            isLoading={leadsQuery.isLoading}
            isError={leadsQuery.isError}
            error={leadsQuery.error}
            onViewDetails={(lead) => setHistoryLeadId(String(lead._id))}
          />
        ) : null}

        {tab === 'closedSales' ? (
          <ClosedSalesPanel
            leads={closedSales}
            month={closedMonth}
            liveMonth={liveClosedMonth}
            onMonthChange={selectClosedMonth}
            isLoading={leadsQuery.isLoading}
            isError={leadsQuery.isError}
            error={leadsQuery.error}
            canWrite={canWrite}
            onViewDetails={(lead) => setHistoryLeadId(String(lead._id))}
            onOverride={(lead) => {
              setFlash('');
              setOverrideTarget(lead);
            }}
          />
        ) : null}

        {tab === 'handover' ? (
          <HandoverPanel
            query={handoverQuery}
            canWrite={canWrite}
            onViewDetails={(lead) => setHistoryLeadId(String(lead._id))}
            onOverride={(lead) => {
              setFlash('');
              setOverrideTarget(lead);
            }}
          />
        ) : null}

        {tab === 'techProjects' ? (
          <TechProjectsPanel
            leads={techProjects}
            progressFilter={techProgressFilter}
            isLoading={leadsQuery.isLoading}
            isError={leadsQuery.isError}
            error={leadsQuery.error}
            canWrite={canWrite}
            onOverride={(lead) => {
              setFlash('');
              setOverrideTarget(lead);
            }}
          />
        ) : null}
      </div>

      {canWrite ? (
        <OverrideReassignModal
          open={Boolean(overrideTarget)}
          lead={overrideTarget}
          onClose={() => setOverrideTarget(null)}
          onSuccess={() => {
            setFlash('Override applied.');
            invalidatePipeline();
          }}
        />
      ) : null}

      {historyLeadId ? (
        <CstClientHistoryDrawer
          leadId={historyLeadId}
          onClose={() => setHistoryLeadId(null)}
        />
      ) : null}
    </AdminShell>
  );
}

function LoadingOrError({ isLoading, isError, error, empty, children, rows }) {
  if (isLoading) {
    return <p className="py-10 text-center text-sm text-zinc-500">Loading…</p>;
  }
  if (isError) {
    return (
      <p className="py-10 text-center text-sm text-red-300">
        {error?.response?.data?.message || 'Failed to load.'}
      </p>
    );
  }
  if (!rows?.length) {
    return (
      <p className="py-10 text-center text-sm text-zinc-500">{empty}</p>
    );
  }
  return children;
}

function PipelineSectionHeading({ children }) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      <span className={ADMIN_DEPT_BADGE.pipeline}>Pipeline</span>
      <h2 className={ADMIN_SECTION_TITLE_PIPELINE}>{children}</h2>
    </div>
  );
}

function CallbacksPanel({ query }) {
  const rows = query.data || [];
  const limited = useLimitedList(rows, {
    resetKey: 'callbacks',
    dateFields: ['callbackAt', 'updatedAt', 'createdAt'],
  });

  const exportCsv = () => {
    downloadPipelineCsv(
      `pipeline-callbacks-${new Date().toISOString().slice(0, 10)}.csv`,
      rows.map(toPipelineCsvRow)
    );
  };

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <PipelineSectionHeading>Callbacks</PipelineSectionHeading>
        <button
          type="button"
          onClick={exportCsv}
          disabled={!rows.length}
          className={`${ADMIN_BTN_GHOST} disabled:cursor-not-allowed disabled:opacity-40`}
        >
          Export CSV
        </button>
      </div>
      <AdminTableScroll>
        <LoadingOrError
          isLoading={query.isLoading}
          isError={query.isError}
          error={query.error}
          rows={rows}
          empty="No callbacks."
        >
          <table className="min-w-full text-left text-sm text-zinc-200">
            <thead className={ADMIN_THEAD}>
              <tr>
                <th className="px-4 py-3">Business</th>
                <th className="px-4 py-3">Agent</th>
                <th className="px-4 py-3">Phone</th>
                <th className="px-4 py-3">Callback (PKT)</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3">Actions</th>
              </tr>
            </thead>
            <tbody>
              {limited.items.map((row) => (
                <tr key={row._id} className={ADMIN_ROW}>
                  <td className="px-4 py-3 font-medium text-white">
                    {row.businessName}
                  </td>
                  <td className="px-4 py-3">{personLabel(row.agentId)}</td>
                  <td className="px-4 py-3 whitespace-nowrap">
                    {row.businessPhone || row.personalPhone || '—'}
                  </td>
                  <td className="px-4 py-3 whitespace-nowrap">
                    {formatPkt(row.callbackAt)}
                  </td>
                  <td className="px-4 py-3">{row.status || '—'}</td>
                  <td className="px-4 py-3 text-xs text-zinc-500">—</td>
                </tr>
              ))}
            </tbody>
          </table>
        </LoadingOrError>
      </AdminTableScroll>
      <ShowAllBar
        total={limited.total}
        visibleCount={limited.visibleCount}
        showAll={limited.showAll}
        onToggle={limited.toggle}
        limit={limited.limit}
      />
    </div>
  );
}

function ActiveLeadsPanel({ leads, isLoading, isError, error, onViewDetails }) {
  const statusLabel = (status) => {
    if (status === 'with_closer' || status === 'in_progress') return 'With Closer';
    if (status === 'pending_closer_claim') return 'With Closer';
    if (status === 'with_agent') return 'With Agent';
    return status || 'With Agent';
  };

  const limited = useLimitedList(leads, {
    resetKey: 'activeLeads',
    dateFields: ['updatedAt', 'createdAt'],
  });

  const exportCsv = () => {
    downloadPipelineCsv(
      `pipeline-active-leads-${new Date().toISOString().slice(0, 10)}.csv`,
      (leads || []).map(toPipelineCsvRow)
    );
  };

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <PipelineSectionHeading>Active Leads</PipelineSectionHeading>
        <button
          type="button"
          onClick={exportCsv}
          disabled={!leads?.length}
          className={`${ADMIN_BTN_GHOST} disabled:cursor-not-allowed disabled:opacity-40`}
        >
          Export CSV
        </button>
      </div>
      <AdminTableScroll>
        <LoadingOrError
          isLoading={isLoading}
          isError={isError}
          error={error}
          rows={leads}
          empty="No active leads."
        >
          <table className="min-w-full text-left text-sm text-zinc-200">
            <thead className={ADMIN_THEAD}>
              <tr>
                <th className="px-4 py-3">Business</th>
                <th className="px-4 py-3">Agent / Created By</th>
                <th className="px-4 py-3">Closer</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3">Phone</th>
                <th className="px-4 py-3">Actions</th>
              </tr>
            </thead>
            <tbody>
              {limited.items.map((row) => (
                <tr key={row._id} className={ADMIN_ROW}>
                  <td className="px-4 py-3 font-medium text-white">
                    {row.businessName}
                  </td>
                  <td className="px-4 py-3">{personLabel(row.agentId)}</td>
                  <td className="px-4 py-3">{personLabel(row.closerId)}</td>
                  <td className="px-4 py-3">{statusLabel(row.status)}</td>
                  <td className="px-4 py-3 whitespace-nowrap">
                    {row.businessPhone || row.personalPhone || '—'}
                  </td>
                  <td className="px-4 py-3">
                    <button
                      type="button"
                      onClick={() => onViewDetails?.(row)}
                      className={`${ADMIN_BTN_GHOST} !px-2.5 !py-1.5 text-xs`}
                    >
                      View details
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </LoadingOrError>
      </AdminTableScroll>
      <ShowAllBar
        total={limited.total}
        visibleCount={limited.visibleCount}
        showAll={limited.showAll}
        onToggle={limited.toggle}
        limit={limited.limit}
      />
    </div>
  );
}

function ClosedSalesPanel({
  leads,
  month,
  liveMonth,
  onMonthChange,
  isLoading,
  isError,
  error,
  canWrite,
  onOverride,
  onViewDetails,
}) {
  const viewingArchive = month !== liveMonth;
  const limited = useLimitedList(leads, {
    resetKey: `closedSales:${month}`,
    dateFields: ['closedAt', 'updatedAt'],
  });

  const exportCsv = () => {
    downloadPipelineCsv(
      `pipeline-closed-sales-${month}.csv`,
      (leads || []).map(toPipelineCsvRow)
    );
  };

  return (
    <section className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <PipelineSectionHeading>Closed Sales</PipelineSectionHeading>
        <button
          type="button"
          onClick={exportCsv}
          disabled={!leads?.length}
          className={`${ADMIN_BTN_GHOST} disabled:cursor-not-allowed disabled:opacity-40`}
        >
          Export CSV
        </button>
      </div>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <p className="text-sm text-zinc-400">
          {formatPktMonthLabel(month)} (PKT)
          {viewingArchive ? ' · archive month' : ' · current month'} · historical
          deals retained
        </p>
        <label className="space-y-1 text-xs font-medium text-zinc-400">
          <span>Month (PKT)</span>
          <input
            type="month"
            value={month}
            onChange={(e) => onMonthChange?.(e.target.value)}
            max={liveMonth}
            className="block rounded-lg border border-white/15 bg-[#111111] px-3 py-2 text-sm text-white outline-none transition [color-scheme:dark] focus:border-[#F25E26]/60 focus:ring-2 focus:ring-[#F25E26]/30"
            aria-label="Closed sales month (Asia/Karachi)"
          />
        </label>
      </div>
      <AdminTableScroll>
        <LoadingOrError
          isLoading={isLoading}
          isError={isError}
          error={error}
          rows={leads}
          empty={`No closed sales in ${formatPktMonthLabel(month)}.`}
        >
          <table className="min-w-full text-left text-sm text-zinc-200">
            <thead className={ADMIN_THEAD}>
              <tr>
                <th className="px-4 py-3">Business</th>
                <th className="px-4 py-3">Agent / Created By</th>
                <th className="px-4 py-3">Payment</th>
                <th className="px-4 py-3">CST status</th>
                <th className="px-4 py-3">Closed (PKT)</th>
                <th className="px-4 py-3">Actions</th>
              </tr>
            </thead>
            <tbody>
              {limited.items.map((row) => (
                <tr key={row._id} className={ADMIN_ROW}>
                  <td className="px-4 py-3 font-medium text-white">
                    {row.businessName}
                  </td>
                  <td className="px-4 py-3">{personLabel(row.agentId)}</td>
                  <td className="px-4 py-3">{paymentSummary(row.payment)}</td>
                  <td className="px-4 py-3">
                    {formatCstStatus(row.handover?.cstStatus)}
                  </td>
                  <td className="px-4 py-3 whitespace-nowrap">
                    {formatPkt(row.closedAt)}
                  </td>
                  <td className="px-4 py-3">
                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        onClick={() => onViewDetails?.(row)}
                        className={`${ADMIN_BTN_GHOST} !px-2.5 !py-1.5 text-xs`}
                      >
                        View details
                      </button>
                      {canWrite ? (
                        <button
                          type="button"
                          onClick={() => onOverride(row)}
                          className={`${ADMIN_BTN_PRIMARY} !px-2.5 !py-1.5 text-xs`}
                        >
                          Override
                        </button>
                      ) : null}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </LoadingOrError>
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

function HandoverPanel({ query, canWrite, onOverride, onViewDetails }) {
  const rows = (query.data || []).filter(
    (l) => l.handover?.cstStatus === 'pending_review'
  );
  const limited = useLimitedList(rows, {
    resetKey: 'handover',
    dateFields: ['closedAt', 'updatedAt'],
  });
  return (
    <div className="space-y-3">
      <PipelineSectionHeading>Handover / CST Review</PipelineSectionHeading>
      <AdminTableScroll>
        <LoadingOrError
          isLoading={query.isLoading}
          isError={query.isError}
          error={query.error}
          rows={rows}
          empty="No leads pending CST review."
        >
          <table className="min-w-full text-left text-sm text-zinc-200">
            <thead className={ADMIN_THEAD}>
              <tr>
                <th className="px-4 py-3">Business</th>
                <th className="px-4 py-3">Agent / Created By</th>
                <th className="px-4 py-3">Payment</th>
                <th className="px-4 py-3">Closed (PKT)</th>
                <th className="px-4 py-3">Actions</th>
              </tr>
            </thead>
            <tbody>
              {limited.items.map((row) => (
                <tr key={row._id} className={ADMIN_ROW}>
                  <td className="px-4 py-3 font-medium text-white">
                    {row.businessName}
                  </td>
                  <td className="px-4 py-3">{personLabel(row.agentId)}</td>
                  <td className="px-4 py-3">{paymentSummary(row.payment)}</td>
                  <td className="px-4 py-3 whitespace-nowrap">
                    {formatPkt(row.closedAt)}
                  </td>
                  <td className="px-4 py-3">
                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        onClick={() => onViewDetails?.(row)}
                        className={`${ADMIN_BTN_GHOST} !px-2.5 !py-1.5 text-xs`}
                      >
                        View details
                      </button>
                      {canWrite ? (
                        <button
                          type="button"
                          onClick={() => onOverride(row)}
                          className={`${ADMIN_BTN_PRIMARY} !px-2.5 !py-1.5 text-xs`}
                        >
                          Assign / Override
                        </button>
                      ) : null}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </LoadingOrError>
      </AdminTableScroll>
      <ShowAllBar
        total={limited.total}
        visibleCount={limited.visibleCount}
        showAll={limited.showAll}
        onToggle={limited.toggle}
        limit={limited.limit}
      />
    </div>
  );
}

function TechProjectsPanel({
  leads,
  progressFilter = 'all',
  isLoading,
  isError,
  error,
  canWrite,
  onOverride,
}) {
  const filteredLeads = useMemo(() => {
    if (progressFilter === 'all') return leads;
    return leads.filter((lead) => resolveTechProgress(lead) === progressFilter);
  }, [leads, progressFilter]);

  const limited = useLimitedList(filteredLeads, {
    resetKey: `techProjects:${progressFilter}`,
    dateFields: ['handover.assignedAt', 'updatedAt'],
  });
  return (
    <div className="space-y-3">
      <PipelineSectionHeading>Tech Projects</PipelineSectionHeading>
      <p className="text-sm text-zinc-500">
        {limited.visibleCount} of {filteredLeads.length} shown
        {progressFilter !== 'all'
          ? ` · ${
              progressFilter === 'completed' ? 'Completed' : 'In Progress'
            }`
          : ''}
      </p>
      <AdminTableScroll>
        <LoadingOrError
          isLoading={isLoading}
          isError={isError}
          error={error}
          rows={filteredLeads}
          empty="No tech projects match this filter."
        >
          <table className="min-w-full text-left text-sm text-zinc-200">
            <thead className={ADMIN_THEAD}>
              <tr>
                <th className="px-4 py-3">Business</th>
                <th className="px-4 py-3">Tech</th>
                <th className="px-4 py-3">Stage</th>
                <th className="px-4 py-3">Assigned (PKT)</th>
                <th className="px-4 py-3">Actions</th>
              </tr>
            </thead>
            <tbody>
              {limited.items.map((row) => (
                <tr key={row._id} className={ADMIN_ROW}>
                  <td className="px-4 py-3 font-medium text-white">
                    <Link
                      to={`/admin/client/${row._id}?from=admin`}
                      className="hover:text-orange-300"
                    >
                      {row.businessName}
                    </Link>
                  </td>
                  <td className="px-4 py-3">
                    {personLabel(row.handover?.assignedTechId)}
                  </td>
                  <td className="px-4 py-3">{techProgressLabel(row)}</td>
                  <td className="px-4 py-3 whitespace-nowrap">
                    {formatPkt(row.handover?.assignedAt)}
                  </td>
                  <td className="px-4 py-3">
                    <div className="flex flex-wrap gap-2">
                      <Link
                        to={`/admin/client/${row._id}?from=admin`}
                        className={`${ADMIN_BTN_GHOST} !px-2.5 !py-1.5 text-xs`}
                      >
                        Open
                      </Link>
                      {canWrite ? (
                        <button
                          type="button"
                          onClick={() => onOverride(row)}
                          className={`${ADMIN_BTN_PRIMARY} !px-2.5 !py-1.5 text-xs`}
                        >
                          Override
                        </button>
                      ) : null}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </LoadingOrError>
      </AdminTableScroll>
      <ShowAllBar
        total={limited.total}
        visibleCount={limited.visibleCount}
        showAll={limited.showAll}
        onToggle={limited.toggle}
        limit={limited.limit}
      />
    </div>
  );
}
