import { Fragment, useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { X } from 'lucide-react';
import {
  ADMIN_BTN_GHOST,
  ADMIN_CARD,
  ADMIN_THEAD,
} from '../adminBrand.js';
import HorizontalScrollArea from '../HorizontalScrollArea.component.jsx';
import api from '../../config/api.config.js';
import { getLeadById } from '../../services/lead.service.js';
import {
  clientCommentAttachmentUrl,
  fetchMonthlyReportBlob,
} from '../../services/handover.service.js';
import {
  formatCstStatus,
  formatMoneyAmount,
  getClientRevenueTotals,
  getUnifiedUpsellLedger,
} from '../../utils/formatPayment.util.js';
import { formatPktDateTimeLong } from '../../utils/retention.util.js';

const JD_ORDER = [
  'Developer',
  'SEO Expert',
  'Content Writer',
  'Graphic Designer',
  'Social Media Manager',
  'Intern',
];

const SERVICE_SCOPE_LABEL = {
  seo: 'SEO',
  web: 'Web Development',
  social_media: 'Social Media',
  gmb: 'GMB',
  other: 'Other',
};

const TECH_STAGE_LABEL = {
  assigned: 'Dev',
  in_progress: 'Test',
  ongoing_seo: 'Active / Ongoing SEO',
  completed: 'Completed',
};

const personLabel = (ref) => {
  if (!ref) return '—';
  if (typeof ref === 'string') return ref;
  return ref.fullName || ref.username || '—';
};

const roleLabel = (role) => {
  if (role === 'tech_team') return 'TECH';
  if (role === 'tech_head') return 'TECH HEAD';
  if (role === 'cst_manager') return 'CST';
  if (role === 'super_admin') return 'ADMIN';
  if (role === 'admin') return 'AUDITOR';
  if (role === 'closer') return 'CLOSER';
  if (role === 'sales_agent') return 'AGENT';
  return String(role || 'USER').replace(/_/g, ' ').toUpperCase();
};

const linkOrDash = (href) => {
  const raw = String(href || '').trim();
  if (!raw) return '—';
  const url = /^https?:\/\//i.test(raw) ? raw : `https://${raw}`;
  return (
    <a
      href={url}
      target="_blank"
      rel="noreferrer"
      className="break-all text-[#FF4B26] hover:underline"
    >
      {raw}
    </a>
  );
};

const membersByJd = (lead) => {
  const map = Object.fromEntries(JD_ORDER.map((jd) => [jd, []]));
  map.Other = [];
  const seen = new Set();
  const push = (u) => {
    if (!u || typeof u !== 'object') return;
    const id = String(u._id || u.userId || '');
    if (!id || seen.has(id)) return;
    seen.add(id);
    const jd = String(u.jd || '').trim();
    const bucket = map[jd] ? jd : 'Other';
    map[bucket].push(personLabel(u));
  };
  push(lead?.handover?.assignedTechId);
  for (const u of Array.isArray(lead?.handover?.assignedTechIds)
    ? lead.handover.assignedTechIds
    : []) {
    push(u);
  }
  return map;
};

/** Prefer an assigned tech_head; otherwise last tech_head comment author. */
const resolveTechHead = (lead) => {
  const candidates = [
    lead?.handover?.assignedTechId,
    ...(Array.isArray(lead?.handover?.assignedTechIds)
      ? lead.handover.assignedTechIds
      : []),
  ];
  for (const u of candidates) {
    if (u?.role === 'tech_head') return personLabel(u);
  }
  const comments = Array.isArray(lead?.handover?.comments)
    ? lead.handover.comments
    : [];
  for (let i = comments.length - 1; i >= 0; i -= 1) {
    const by = comments[i]?.createdBy;
    if (by?.role === 'tech_head') return personLabel(by);
  }
  return '—';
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
      best = personLabel(userRef);
    }
  };
  const history = Array.isArray(lead?.handover?.retention?.history)
    ? lead.handover.retention.history
    : [];
  for (const row of history) {
    consider(row.createdBy, row.paidAt || row.createdAt);
  }
  const comments = Array.isArray(lead?.handover?.comments)
    ? lead.handover.comments
    : [];
  for (const c of comments) {
    consider(c.createdBy, c.createdAt);
  }
  return best || '—';
};

const formatTechStage = (lead) => {
  const key = lead?.handover?.techStatus || lead?.handover?.cstStatus;
  if (!key) return '—';
  return TECH_STAGE_LABEL[key] || formatCstStatus(key);
};

const formatServiceScope = (lead) => {
  const selected = Array.isArray(lead?.handover?.serviceScope?.selected)
    ? lead.handover.serviceScope.selected
    : [];
  const labels = selected.map(
    (key) => SERVICE_SCOPE_LABEL[key] || String(key)
  );
  const otherNote = String(lead?.handover?.serviceScope?.otherNote || '').trim();
  if (otherNote && (selected.includes('other') || !selected.length)) {
    labels.push(otherNote);
  } else if (otherNote && !labels.some((l) => l === otherNote)) {
    labels.push(otherNote);
  }
  return labels.length ? labels.join(' · ') : '—';
};

const clientEmail = (lead) =>
  String(lead?.personalEmail || lead?.businessEmail || '').trim() || '—';

function Section({ title, children }) {
  return (
    <section className="space-y-3">
      <h3 className="font-display text-base font-semibold text-white">
        {title}
      </h3>
      {children}
    </section>
  );
}

function MetaGrid({ items }) {
  return (
    <dl className="grid gap-3 sm:grid-cols-2">
      {items.map((item) => (
        <div
          key={item.label}
          className={
            item.span
              ? 'rounded-xl border border-white/[0.06] bg-black/20 px-3 py-2.5 sm:col-span-2'
              : 'rounded-xl border border-white/[0.06] bg-black/20 px-3 py-2.5'
          }
        >
          <dt className="text-[11px] font-medium uppercase tracking-wide text-zinc-500">
            {item.label}
          </dt>
          <dd className="mt-1 whitespace-pre-wrap text-sm text-zinc-200">
            {item.value}
          </dd>
        </div>
      ))}
    </dl>
  );
}

/**
 * Read-only Complete Client History for Super Admin + Auditor.
 * Only real Agent / Closer / CST / Tech fields — no edit controls.
 */
export default function CstClientHistoryDrawer({ leadId, onClose }) {
  const { data: lead, isLoading, isError, error } = useQuery({
    queryKey: ['adminCstClientHistory', leadId],
    queryFn: () => getLeadById(leadId),
    enabled: Boolean(leadId),
  });

  const revenue = useMemo(
    () => (lead ? getClientRevenueTotals(lead) : null),
    [lead]
  );
  const upsellRows = useMemo(
    () => (lead ? getUnifiedUpsellLedger(lead) : []),
    [lead]
  );
  const techByJd = lead ? membersByJd(lead) : null;
  const closerUpsell = lead?.handover?.upscale;
  const sourceCallback = lead?.sourceCallbackId;
  const followUp = lead?.followUp;
  const callbackAt =
    sourceCallback?.callbackAt || followUp?.callbackAt || null;
  const callbackNotes =
    String(sourceCallback?.notes || followUp?.notes || '').trim() || '—';

  const openAttachment = async (comment, file) => {
    if (!lead?._id || !comment?.commentId || !file?.storedFilename) return;
    try {
      const response = await api.get(
        clientCommentAttachmentUrl(
          lead._id,
          comment.commentId,
          file.storedFilename
        ),
        { responseType: 'blob' }
      );
      const blobUrl = URL.createObjectURL(response.data);
      window.open(blobUrl, '_blank', 'noopener,noreferrer');
      setTimeout(() => URL.revokeObjectURL(blobUrl), 60_000);
    } catch {
      // View-only drawer — silent fail keeps UX clean
    }
  };

  const openMonthlyReport = async (report, { download = false } = {}) => {
    const filename = report?.storedFilename;
    if (!lead?._id || !filename) return;
    try {
      const blob = await fetchMonthlyReportBlob(lead._id, filename);
      const blobUrl = URL.createObjectURL(blob);
      if (download) {
        const a = document.createElement('a');
        a.href = blobUrl;
        a.download = report.originalName || filename;
        a.click();
      } else {
        window.open(blobUrl, '_blank', 'noopener,noreferrer');
      }
      setTimeout(() => URL.revokeObjectURL(blobUrl), 60_000);
    } catch {
      // silent
    }
  };

  const title =
    lead?.businessName?.trim() ||
    lead?.clientName?.trim() ||
    'Client History';

  const portfolioKeywords = Array.isArray(lead?.handover?.portfolioKeywords)
    ? lead.handover.portfolioKeywords
    : [];
  const monthlyReports = Array.isArray(lead?.handover?.monthlyReports)
    ? lead.handover.monthlyReports
    : [];
  const comments = Array.isArray(lead?.handover?.comments)
    ? lead.handover.comments
    : [];
  const retentionHistory = Array.isArray(lead?.handover?.retention?.history)
    ? lead.handover.retention.history
    : [];

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-black/60 backdrop-blur-sm">
      <button
        type="button"
        className="absolute inset-0 cursor-default"
        aria-label="Close history"
        onClick={onClose}
      />
      <aside
        className="relative flex h-full w-full max-w-2xl flex-col border-l border-white/[0.08] bg-[#0B0C0E] shadow-2xl"
        role="dialog"
        aria-modal="true"
        aria-label="Complete Client History"
      >
        <header className="flex items-start justify-between gap-3 border-b border-white/[0.07] px-5 py-4">
          <div className="min-w-0">
            <p className="text-[11px] font-medium uppercase tracking-wide text-zinc-500">
              Complete Client History · View only
            </p>
            <h2 className="mt-1 truncate font-display text-xl font-semibold text-white">
              {title}
            </h2>
            {lead?.clientName ? (
              <p className="mt-0.5 text-sm text-zinc-400">{lead.clientName}</p>
            ) : null}
          </div>
          <button
            type="button"
            onClick={onClose}
            className={ADMIN_BTN_GHOST}
            aria-label="Close"
          >
            <X className="h-4 w-4" />
          </button>
        </header>

        <div className="flex-1 space-y-8 overflow-y-auto px-5 py-5">
          {isLoading ? (
            <p className="py-10 text-center text-sm text-zinc-500">Loading…</p>
          ) : isError ? (
            <p className="py-10 text-center text-sm text-red-300">
              {error?.response?.data?.message ||
                'Failed to load client history.'}
            </p>
          ) : lead ? (
            <>
              <Section title="Agent / Lead & Callback">
                <MetaGrid
                  items={[
                    {
                      label: 'Business Name',
                      value: lead.businessName?.trim() || '—',
                    },
                    {
                      label: 'Client Name',
                      value: lead.clientName?.trim() || '—',
                    },
                    {
                      label: 'Personal Phone Number',
                      value: lead.personalPhone?.trim() || '—',
                    },
                    {
                      label: 'Client Email',
                      value: clientEmail(lead),
                    },
                    {
                      label: 'Source Link',
                      value: linkOrDash(lead.websiteLink),
                    },
                    {
                      label: 'Client Services',
                      value: lead.clientServices?.trim() || '—',
                      span: true,
                    },
                    {
                      label: 'Service Areas',
                      value: lead.serviceAreas?.trim() || '—',
                      span: true,
                    },
                    {
                      label: 'Callback Date / Time',
                      value: formatPktDateTimeLong(callbackAt),
                    },
                    {
                      label: 'Callback Notes',
                      value: callbackNotes,
                      span: true,
                    },
                    {
                      label: 'Assigned Sales Agent',
                      value: personLabel(lead.agentId),
                    },
                  ]}
                />
              </Section>

              <Section title="Closer & Deal">
                <MetaGrid
                  items={[
                    {
                      label: 'Assigned Closer',
                      value:
                        personLabel(lead.closedBy) !== '—'
                          ? personLabel(lead.closedBy)
                          : personLabel(lead.closerId),
                    },
                    {
                      label: 'Closed Deal Amount',
                      value: formatMoneyAmount(
                        lead.paymentOffered ?? lead.salesAmount
                      ),
                    },
                    {
                      label: 'Paid Amount',
                      value: formatMoneyAmount(
                        revenue?.baseReceived ?? lead.paymentReceived
                      ),
                    },
                    {
                      label: 'Pending Balance',
                      value: formatMoneyAmount(
                        revenue?.basePending ?? lead.paymentPending
                      ),
                    },
                    {
                      label: 'Closer Upsell',
                      value: closerUpsell?.enabled
                        ? [
                            closerUpsell.itemName || 'Upsell',
                            `Offered ${formatMoneyAmount(
                              closerUpsell.offered ?? closerUpsell.price
                            )}`,
                            `Paid ${formatMoneyAmount(closerUpsell.received)}`,
                            `Pending ${formatMoneyAmount(
                              closerUpsell.pending != null
                                ? closerUpsell.pending
                                : Math.max(
                                    0,
                                    (Number(
                                      closerUpsell.offered ?? closerUpsell.price
                                    ) || 0) -
                                      (Number(closerUpsell.received) || 0)
                                  )
                            )}`,
                          ].join(' · ')
                        : '—',
                      span: true,
                    },
                    {
                      label: 'Closer Upsell Notes',
                      value:
                        String(lead.handover?.upscaleNotes || '').trim() || '—',
                      span: true,
                    },
                    {
                      label: 'Handover Timestamp',
                      value: formatPktDateTimeLong(
                        lead.handover?.handedOverAt || lead.closedAt
                      ),
                    },
                  ]}
                />
              </Section>

              <Section title="CST Onboarding & Retention">
                <MetaGrid
                  items={[
                    {
                      label: 'Assigned CST Manager',
                      value: resolveAssignedCstManager(lead),
                    },
                    {
                      label: 'Activation Call',
                      value: lead.handover?.activationCall?.done
                        ? `Completed · ${formatPktDateTimeLong(
                            lead.handover.activationCall.at
                          )}`
                        : 'Not completed',
                    },
                    {
                      label: 'Product / Service Selection',
                      value: formatServiceScope(lead),
                      span: true,
                    },
                  ]}
                />

                <div className="space-y-2">
                  <p className="text-sm font-medium text-zinc-300">
                    Split Payment Ledger
                  </p>
                  <HorizontalScrollArea className="rounded-xl border border-white/[0.07]">
                    <table className="min-w-full text-left text-sm text-zinc-200">
                      <thead className={ADMIN_THEAD}>
                        <tr>
                          <th className="px-3 py-2">Item</th>
                          <th className="px-3 py-2">Paid</th>
                          <th className="px-3 py-2">Total</th>
                          <th className="px-3 py-2">Pending</th>
                        </tr>
                      </thead>
                      <tbody>
                        <tr className="border-b border-white/[0.05]">
                          <td className="px-3 py-2 font-medium text-white">
                            Base deal
                          </td>
                          <td className="px-3 py-2 tabular-nums">
                            {formatMoneyAmount(revenue?.baseReceived)}
                          </td>
                          <td className="px-3 py-2 tabular-nums">
                            {formatMoneyAmount(revenue?.baseOffered)}
                          </td>
                          <td className="px-3 py-2 tabular-nums">
                            {formatMoneyAmount(revenue?.basePending)}
                          </td>
                        </tr>
                        {upsellRows.length === 0 ? (
                          <tr>
                            <td
                              colSpan={4}
                              className="px-3 py-3 text-center text-zinc-500"
                            >
                              No CST upsells / installments logged.
                            </td>
                          </tr>
                        ) : (
                          upsellRows.map((row) => {
                            const total = Math.max(
                              0,
                              Number(row.totalAmount) || 0
                            );
                            const paid = Math.min(
                              total,
                              Math.max(0, Number(row.paidAmount) || 0)
                            );
                            const events = Array.isArray(row.paymentEvents)
                              ? row.paymentEvents
                              : [];
                            return (
                              <Fragment key={row.entryId}>
                                <tr className="border-b border-white/[0.05]">
                                  <td className="px-3 py-2">
                                    <p className="font-medium text-white">
                                      {row.title || 'Upsell'}
                                      {row.source === 'handover'
                                        ? ' · Closer'
                                        : ' · CST'}
                                    </p>
                                    <p className="text-xs text-zinc-500">
                                      {formatPktDateTimeLong(
                                        row.createdAt || row.at
                                      )}
                                    </p>
                                  </td>
                                  <td className="px-3 py-2 tabular-nums">
                                    {formatMoneyAmount(paid)}
                                  </td>
                                  <td className="px-3 py-2 tabular-nums">
                                    {formatMoneyAmount(total)}
                                  </td>
                                  <td className="px-3 py-2 tabular-nums">
                                    {formatMoneyAmount(
                                      Math.max(0, total - paid)
                                    )}
                                  </td>
                                </tr>
                                {events.map((ev, idx) => (
                                  <tr
                                    key={`${row.entryId}-ev-${idx}`}
                                    className="border-b border-white/[0.04] bg-black/10"
                                  >
                                    <td className="px-3 py-1.5 pl-6 text-xs text-zinc-400">
                                      Installment ·{' '}
                                      {formatPktDateTimeLong(ev.at)}
                                    </td>
                                    <td className="px-3 py-1.5 text-xs tabular-nums text-zinc-300">
                                      {formatMoneyAmount(ev.amount)}
                                    </td>
                                    <td className="px-3 py-1.5" />
                                    <td className="px-3 py-1.5" />
                                  </tr>
                                ))}
                              </Fragment>
                            );
                          })
                        )}
                      </tbody>
                    </table>
                  </HorizontalScrollArea>
                </div>

                {retentionHistory.length > 0 ? (
                  <div className="space-y-2">
                    <p className="text-sm font-medium text-zinc-300">
                      CST Retention
                    </p>
                    <HorizontalScrollArea className="rounded-xl border border-white/[0.07]">
                      <table className="min-w-full text-left text-sm text-zinc-200">
                        <thead className={ADMIN_THEAD}>
                          <tr>
                            <th className="px-3 py-2">Retention</th>
                            <th className="px-3 py-2">Amount</th>
                            <th className="px-3 py-2">Paid at</th>
                          </tr>
                        </thead>
                        <tbody>
                          {retentionHistory.map((row) => (
                            <tr
                              key={
                                row.entryId || `${row.paidAt}-${row.amount}`
                              }
                              className="border-b border-white/[0.05] last:border-b-0"
                            >
                              <td className="px-3 py-2">
                                {row.serviceName ||
                                  row.monthLabel ||
                                  'Retention'}
                              </td>
                              <td className="px-3 py-2 tabular-nums">
                                {formatMoneyAmount(row.amount)}
                              </td>
                              <td className="px-3 py-2">
                                {formatPktDateTimeLong(row.paidAt)}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </HorizontalScrollArea>
                  </div>
                ) : null}

                <div className="space-y-2">
                  <p className="text-sm font-medium text-zinc-300">
                    Portfolio Keywords
                  </p>
                  {portfolioKeywords.length === 0 ? (
                    <p className="text-sm text-zinc-500">No keywords logged.</p>
                  ) : (
                    <ul className="flex flex-wrap gap-2">
                      {portfolioKeywords.map((kw) => (
                        <li
                          key={kw.keywordId || kw.text}
                          className="rounded-lg border border-white/[0.08] bg-black/20 px-2.5 py-1 text-sm text-zinc-200"
                        >
                          {kw.text || '—'}
                          {kw.position != null && kw.position !== '' ? (
                            <span className="ml-1.5 text-xs text-zinc-500">
                              #{kw.position}
                            </span>
                          ) : null}
                        </li>
                      ))}
                    </ul>
                  )}
                </div>

                <div className="space-y-2">
                  <p className="text-sm font-medium text-zinc-300">
                    Monthly Report PDFs
                  </p>
                  {monthlyReports.length === 0 ? (
                    <p className="text-sm text-zinc-500">No reports uploaded.</p>
                  ) : (
                    <ul className="space-y-2">
                      {monthlyReports.map((report) => (
                        <li
                          key={report.reportId || report.storedFilename}
                          className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-white/[0.06] bg-black/20 px-3 py-2.5"
                        >
                          <div className="min-w-0">
                            <p className="text-sm font-medium text-white">
                              {report.title ||
                                report.originalName ||
                                'Monthly report'}
                            </p>
                            <p className="text-xs text-zinc-500">
                              {[
                                report.reportMonth,
                                formatPktDateTimeLong(report.at),
                              ]
                                .filter(Boolean)
                                .join(' · ') || '—'}
                            </p>
                          </div>
                          <div className="flex gap-2">
                            <button
                              type="button"
                              onClick={() => openMonthlyReport(report)}
                              className={`${ADMIN_BTN_GHOST} !px-2.5 !py-1.5 text-xs`}
                            >
                              View
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                openMonthlyReport(report, { download: true })
                              }
                              className={`${ADMIN_BTN_GHOST} !px-2.5 !py-1.5 text-xs`}
                            >
                              Download
                            </button>
                          </div>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </Section>

              <Section title="Tech & Unified Comments">
                <MetaGrid
                  items={[
                    {
                      label: 'Current Tech Stage',
                      value: formatTechStage(lead),
                    },
                    {
                      label: 'Assigned Tech Head',
                      value: resolveTechHead(lead),
                    },
                    {
                      label: 'Developer',
                      value: techByJd?.Developer?.join(', ') || '—',
                    },
                    {
                      label: 'SEO Expert',
                      value: techByJd?.['SEO Expert']?.join(', ') || '—',
                    },
                    {
                      label: 'Content Writer',
                      value: techByJd?.['Content Writer']?.join(', ') || '—',
                    },
                    {
                      label: 'Graphic Designer',
                      value:
                        techByJd?.['Graphic Designer']?.join(', ') || '—',
                    },
                    {
                      label: 'Social Media Manager',
                      value:
                        techByJd?.['Social Media Manager']?.join(', ') || '—',
                    },
                    {
                      label: 'Intern',
                      value: techByJd?.Intern?.join(', ') || '—',
                    },
                    {
                      label: 'Developed Website URL',
                      value: linkOrDash(lead.handover?.developedWebsiteUrl),
                      span: true,
                    },
                  ]}
                />

                <div className={`${ADMIN_CARD} space-y-3 p-4`}>
                  <p className="text-sm font-medium text-zinc-300">
                    Unified Project Comment Thread
                  </p>
                  {comments.length === 0 ? (
                    <p className="text-sm text-zinc-500">No comments yet.</p>
                  ) : (
                    comments.map((c) => (
                      <article
                        key={c.commentId}
                        className="rounded-xl border border-white/[0.06] bg-black/20 px-3 py-3"
                      >
                        <div className="flex flex-wrap items-center gap-2 text-xs text-zinc-500">
                          <span className="font-medium text-zinc-300">
                            {personLabel(c.createdBy)}
                          </span>
                          <span>{roleLabel(c.createdBy?.role)}</span>
                          <span>{formatPktDateTimeLong(c.createdAt)}</span>
                        </div>
                        <p className="mt-2 whitespace-pre-wrap text-sm text-zinc-200">
                          {c.body}
                        </p>
                        {Array.isArray(c.attachments) &&
                        c.attachments.length > 0 ? (
                          <ul className="mt-2 space-y-1 text-xs">
                            {c.attachments.map((file) => (
                              <li key={file.storedFilename}>
                                <button
                                  type="button"
                                  onClick={() => openAttachment(c, file)}
                                  className="text-[#FF4B26] hover:underline"
                                >
                                  {file.originalName || file.storedFilename}
                                </button>
                              </li>
                            ))}
                          </ul>
                        ) : null}
                      </article>
                    ))
                  )}
                </div>
              </Section>
            </>
          ) : null}
        </div>
      </aside>
    </div>
  );
}
