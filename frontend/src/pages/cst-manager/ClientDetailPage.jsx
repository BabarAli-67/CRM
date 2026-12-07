import { useEffect, useMemo, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import CstManagerShell from '../../components/cst-manager/CstManagerShell.jsx';
import ClientContextRecord from '../../components/cst-manager/ClientContextRecord.jsx';
import CstUpsellPanel from '../../components/cst-manager/CstUpsellPanel.jsx';
import CstClientComments from '../../components/cst-manager/CstClientComments.jsx';
import CstRetentionPanel from '../../components/cst-manager/CstRetentionPanel.jsx';
import SaTechOversightPanel from '../../components/cst-manager/SaTechOversightPanel.jsx';
import LivePortfolioSection, {
  mapKeywordsFromLead,
} from '../../components/portfolio/LivePortfolioSection.jsx';
import useAuth from '../../hooks/useAuth.hook.js';
import { getLeadById } from '../../services/lead.service.js';
import {
  formatMoneyAmount,
  formatPaymentSummary,
  getClientDetailSummaryTotals,
} from '../../utils/formatPayment.util.js';
import {
  formatContractBadgeLabel,
  formatPktDateTimeLong,
  getRetentionBadge,
} from '../../utils/retention.util.js';

const BASE_DETAIL_TABS = [
  { id: 'context', label: 'Client Context' },
  { id: 'upsell', label: 'Upsell' },
  { id: 'retention', label: 'Retention' },
  { id: 'comments', label: 'Comments' },
  { id: 'work', label: 'Work & Reports' },
];

const BACK_FROM = {
  pending: {
    label: 'Pending Review',
    to: '/dashboard/cst-manager/handover',
  },
  onboard: {
    label: 'Onboard',
    to: '/dashboard/cst-manager/handover?tab=onboard',
  },
  tech: {
    label: 'Tech Status',
    to: '/dashboard/cst-manager/handover?tab=tech',
  },
  clients: {
    label: 'Client · Active',
    to: '/dashboard/cst-manager/clients',
  },
  'clients-non-active': {
    label: 'Client · Non-Active',
    to: '/dashboard/cst-manager/clients?view=non-active',
  },
  admin: {
    label: 'Pipeline',
    to: '/admin/pipeline',
  },
};

const resolveBackFrom = (value, isSa) => {
  if (isSa && (!value || value === 'admin')) return BACK_FROM.admin;
  return BACK_FROM[value] || BACK_FROM.onboard;
};

const cardClass =
  'rounded-2xl border border-zinc-800/80 bg-[#111111] p-4 shadow-xl sm:p-5';

const formatPktFull = (value) => {
  if (!value) return '';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleString('en-PK', {
    timeZone: 'Asia/Karachi',
    weekday: 'short',
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  });
};

/**
 * CST Client Detail — summary header + Context / Upsell / Comments / Work & Reports.
 */
export default function ClientDetailPage() {
  const { user } = useAuth();
  const isSa = user?.role === 'super_admin' || user?.role === 'admin';
  /** Auditor (`admin`) is always view-only on this page. */
  const readOnly = user?.role === 'admin';
  const detailTabs = useMemo(() => {
    if (!isSa) return BASE_DETAIL_TABS;
    return [
      ...BASE_DETAIL_TABS,
      { id: 'tech-oversight', label: 'Tech Oversight' },
    ];
  }, [isSa]);
  const tabIds = useMemo(
    () => new Set(detailTabs.map((t) => t.id)),
    [detailTabs]
  );
  const resolveDetailTab = (value) =>
    tabIds.has(value) ? value : 'context';

  const { id } = useParams();
  const [searchParams, setSearchParams] = useSearchParams();
  const queryClient = useQueryClient();
  const backFrom = resolveBackFrom(searchParams.get('from'), isSa);
  const [detailTab, setDetailTab] = useState(() =>
    resolveDetailTab(searchParams.get('tab'))
  );
  const [keywords, setKeywords] = useState([]);

  useEffect(() => {
    setDetailTab(resolveDetailTab(searchParams.get('tab')));
  }, [searchParams, tabIds]);

  const selectDetailTab = (next) => {
    const idTab = resolveDetailTab(next);
    setDetailTab(idTab);
    setSearchParams(
      (prev) => {
        const nextParams = new URLSearchParams(prev);
        if (idTab === 'context') nextParams.delete('tab');
        else nextParams.set('tab', idTab);
        if (isSa && !nextParams.get('from')) {
          nextParams.set('from', 'admin');
        }
        return nextParams;
      },
      { replace: true }
    );
  };

  const {
    data: lead,
    isLoading,
    isError,
    error: loadError,
  } = useQuery({
    queryKey: ['lead', id, 'portfolio'],
    queryFn: async () => {
      const row = await getLeadById(id);
      setKeywords(mapKeywordsFromLead(row));
      return row;
    },
    enabled: Boolean(id),
    staleTime: 0,
    refetchOnMount: 'always',
  });

  const syncLeadCaches = (updated) => {
    if (!updated?._id) return;
    queryClient.setQueryData(['lead', id, 'portfolio'], updated);
    queryClient.setQueryData(['lead', id], updated);
    setKeywords(mapKeywordsFromLead(updated));
    queryClient.setQueryData(['handoverQueue'], (old) => {
      if (!Array.isArray(old)) return old;
      return old.map((row) =>
        String(row._id) === String(updated._id)
          ? {
              ...row,
              ...updated,
              handover: {
                ...(row.handover || {}),
                ...(updated.handover || {}),
              },
            }
          : row
      );
    });
    queryClient.invalidateQueries({ queryKey: ['handoverQueue'] });
    queryClient.invalidateQueries({ queryKey: ['cstTechPipeline'] });
    queryClient.invalidateQueries({ queryKey: ['retentionReminders'] });
  };

  const revenue = getClientDetailSummaryTotals(lead);
  const baseAmount = revenue.baseOffered;
  const upsellTotal = revenue.upsellTotal;
  const collected = revenue.totalCollected;
  const pending = revenue.totalPending;
  const retentionBadge = getRetentionBadge(lead);
  const contractBadge = formatContractBadgeLabel(lead);

  const body = (
      <section className="mx-auto w-full max-w-7xl space-y-4">
        <div>
          <Link
            to={backFrom.to}
            className="inline-flex items-center gap-1.5 text-sm font-medium text-[#F25E26] transition hover:text-orange-300"
          >
            ← Back to {backFrom.label}
          </Link>
        </div>

        {isLoading ? (
          <p className="py-12 text-center text-sm text-zinc-500">Loading…</p>
        ) : isError ? (
          <p className="py-12 text-center text-sm text-red-400">
            {loadError?.response?.data?.message || 'Failed to load client.'}
          </p>
        ) : !lead ? (
          <p className="py-12 text-center text-sm text-zinc-500">
            Client not found.
          </p>
        ) : (
          <>
            <div className="shrink-0 space-y-3">
              <div className={`${cardClass} !py-4`}>
                {/* Top: title + right-side badges */}
                <div className="flex flex-wrap items-start justify-between gap-4">
                  <div className="min-w-0 flex-1">
                    <p className="text-[11px] font-semibold uppercase tracking-wider text-zinc-500">
                      Client summary
                    </p>
                    <h1 className="mt-1.5 font-display text-2xl font-bold tracking-tight text-white">
                      {lead.businessName?.trim() || '—'}
                    </h1>
                    <p className="mt-1 text-sm text-zinc-400">
                      {lead.clientName?.trim() || '—'}
                    </p>
                  </div>

                  <div className="flex max-w-full shrink-0 flex-col items-end gap-2.5 sm:max-w-[22rem]">
                    {contractBadge ? (
                      <div
                        className="max-w-full rounded-xl border border-sky-500/40 bg-sky-500/10 px-3 py-2 text-right"
                        title={contractBadge}
                      >
                        <p className="text-[11px] font-semibold leading-snug tracking-wide text-sky-300">
                          {contractBadge}
                        </p>
                      </div>
                    ) : null}
                    {retentionBadge ? (
                      <div
                        className={`rounded-xl border px-3 py-2 text-right ${
                          retentionBadge.kind === 'paid'
                            ? 'border-emerald-500/40 bg-emerald-500/10'
                            : 'border-[#F25E26]/30 bg-[#F25E26]/10'
                        }`}
                      >
                        <p
                          className={`text-[10px] font-semibold uppercase tracking-wide ${
                            retentionBadge.kind === 'paid'
                              ? 'text-emerald-300'
                              : 'text-[#F25E26]'
                          }`}
                        >
                          {retentionBadge.label}
                        </p>
                        <p className="mt-0.5 whitespace-nowrap text-xs font-medium text-white">
                          {formatPktDateTimeLong(retentionBadge.at)} PKT
                        </p>
                      </div>
                    ) : null}
                  </div>
                </div>

                {/* Full-width contact & payment — no overlap / no truncation */}
                <div className="mt-3 grid w-full grid-cols-1 gap-x-8 gap-y-2.5 border-t border-white/10 pt-3 text-sm sm:grid-cols-2">
                  <SummaryLine
                    label="Personal Email"
                    value={lead.personalEmail?.trim() || '—'}
                  />
                  <SummaryLine
                    label="Business Email"
                    value={lead.businessEmail?.trim() || '—'}
                  />
                  <SummaryLine
                    label="Payment Method"
                    value={formatPaymentSummary(lead.payment)}
                  />
                </div>

                {/* Full-width financial row */}
                <div className="mt-3 flex w-full flex-wrap items-center gap-x-8 gap-y-2 border-t border-white/10 pt-3 text-sm">
                  <p className="whitespace-nowrap text-zinc-400">
                    Base Amount:{' '}
                    <span className="font-semibold text-white">
                      {formatMoneyAmount(baseAmount)}
                    </span>
                  </p>
                  <p className="whitespace-nowrap text-zinc-400">
                    Upsell Total:{' '}
                    <span className="font-semibold text-white">
                      {formatMoneyAmount(upsellTotal)}
                    </span>
                  </p>
                  <p className="whitespace-nowrap text-zinc-400">
                    Collected Amount:{' '}
                    <span className="font-semibold text-emerald-300">
                      {formatMoneyAmount(collected)}
                    </span>
                  </p>
                  <p className="whitespace-nowrap text-zinc-400">
                    Pending Amount:{' '}
                    <span
                      className={`font-semibold ${
                        pending > 0 ? 'text-[#F25E26]' : 'text-zinc-200'
                      }`}
                    >
                      {formatMoneyAmount(pending)}
                    </span>
                  </p>
                </div>
              </div>

              <div
                role="tablist"
                aria-label="Client detail sections"
                className="flex flex-wrap gap-1 rounded-xl border border-zinc-800/80 bg-[#111111] p-1"
              >
                {detailTabs.map((tab) => {
                  const active = detailTab === tab.id;
                  const unread =
                    tab.id === 'comments'
                      ? Number(lead.unreadCommentCount) || 0
                      : 0;
                  return (
                    <button
                      key={tab.id}
                      type="button"
                      role="tab"
                      id={`client-detail-tab-${tab.id}`}
                      aria-selected={active}
                      aria-controls={`client-detail-panel-${tab.id}`}
                      onClick={() => selectDetailTab(tab.id)}
                      className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-sm font-semibold transition ${
                        active
                          ? 'bg-[#F25E26]/15 text-[#F25E26] ring-1 ring-[#F25E26]/40'
                          : 'text-zinc-400 hover:bg-zinc-800/60 hover:text-zinc-200'
                      }`}
                    >
                      {tab.label}
                      {unread > 0 ? (
                        <span className="rounded-full bg-[#F25E26]/20 px-1.5 py-0.5 text-[10px] font-bold text-[#F25E26]">
                          {unread}
                        </span>
                      ) : null}
                    </button>
                  );
                })}
              </div>
            </div>

            <div
              key={detailTab}
              role="tabpanel"
              id={`client-detail-panel-${detailTab}`}
              aria-labelledby={`client-detail-tab-${detailTab}`}
              className="mt-1 space-y-4 md:max-h-[calc(100vh-12rem)] md:overflow-y-auto md:overscroll-contain md:pr-2 scrollbar-portfolio"
            >
              {detailTab === 'context' ? (
                <ClientContextRecord
                  lead={lead}
                  formatPktFull={formatPktFull}
                  readOnly={readOnly}
                  onLeadUpdated={syncLeadCaches}
                />
              ) : null}

              {detailTab === 'upsell' ? (
                <CstUpsellPanel
                  lead={lead}
                  readOnly={readOnly}
                  onLeadUpdated={syncLeadCaches}
                />
              ) : null}

              {detailTab === 'retention' ? (
                <CstRetentionPanel
                  lead={lead}
                  readOnly={readOnly}
                  onLeadUpdated={(updated) => {
                    syncLeadCaches(updated);
                    queryClient.invalidateQueries({
                      queryKey: ['retentionReminders'],
                    });
                  }}
                />
              ) : null}

              {detailTab === 'comments' ? (
                <CstClientComments
                  lead={lead}
                  readOnly={readOnly}
                  onLeadUpdated={syncLeadCaches}
                />
              ) : null}

              {detailTab === 'work' ? (
                <LivePortfolioSection
                  mode="cst"
                  leadId={id}
                  keywords={keywords}
                  setKeywords={setKeywords}
                  reports={
                    Array.isArray(lead.handover?.monthlyReports)
                      ? lead.handover.monthlyReports
                      : []
                  }
                  actionsLocked={readOnly}
                  lockedReason={
                    readOnly ? 'Auditor view — read only' : undefined
                  }
                  onLeadUpdated={syncLeadCaches}
                />
              ) : null}

              {detailTab === 'tech-oversight' && isSa ? (
                <SaTechOversightPanel lead={lead} />
              ) : null}
            </div>
          </>
        )}
      </section>
  );

  if (isSa) {
    return (
      <div className="min-h-screen bg-[#0A0A0A] text-white">
        <header className="border-b border-zinc-800 px-4 py-3 sm:px-6">
          <p className="text-[11px] font-semibold uppercase tracking-wider text-zinc-500">
            {readOnly
              ? 'Auditor · Client Detail · View only'
              : 'Super Admin · Client Detail'}
          </p>
        </header>
        <main className="px-4 py-6 sm:px-6">{body}</main>
      </div>
    );
  }

  return <CstManagerShell title="Client Detail">{body}</CstManagerShell>;
}

function SummaryLine({ label, value }) {
  return (
    <div className="flex min-w-0 flex-col gap-0.5 text-zinc-400">
      <span className="shrink-0 text-xs text-zinc-500">{label}</span>
      <span className="break-all font-medium text-zinc-200 sm:break-words">
        {value}
      </span>
    </div>
  );
}
