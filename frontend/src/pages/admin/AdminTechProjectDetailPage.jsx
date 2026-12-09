import { useEffect, useMemo, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import AdminShell from '../../components/admin/AdminShell.jsx';
import {
  ADMIN_CARD,
  ADMIN_DEPT_BADGE,
  ADMIN_METRIC_LABEL,
  ADMIN_ROW,
  ADMIN_SECTION_TITLE_CST,
  ADMIN_SECTION_TITLE_TECH,
  ADMIN_THEAD,
} from '../../components/adminBrand.js';import CstClientComments from '../../components/cst-manager/CstClientComments.jsx';
import LivePortfolioSection, {
  mapKeywordsFromLead,
} from '../../components/portfolio/LivePortfolioSection.jsx';
import { resolveProjectStatusLabel } from '../../components/tech/TechProjectWorkScope.component.jsx';
import useAuth from '../../hooks/useAuth.hook.js';
import { getLeadById } from '../../services/lead.service.js';
import { formatUserRef } from '../../utils/formatUserRef.util.js';
import { formatCstStatus } from '../../utils/formatPayment.util.js';

const JD_ORDER = [
  'Developer',
  'SEO Expert',
  'Content Writer',
  'Graphic Designer',
  'Social Media Manager',
  'Intern',
];

const personLabel = (ref) => {
  if (!ref) return '—';
  if (typeof ref === 'string') return ref;
  return ref.fullName || ref.username || formatUserRef(ref) || '—';
};

const linkOrDash = (href, label) => {
  const raw = String(href || '').trim();
  if (!raw) return <span className="text-zinc-500">—</span>;
  const url = /^https?:\/\//i.test(raw) ? raw : `https://${raw}`;
  return (
    <a
      href={url}
      target="_blank"
      rel="noreferrer"
      className="break-all text-[#FF4B26] hover:underline"
    >
      {label || raw}
    </a>
  );
};

const membersByJd = (lead) => {
  const map = Object.fromEntries(JD_ORDER.map((jd) => [jd, []]));
  const seen = new Set();
  const push = (u) => {
    if (!u || typeof u !== 'object') return;
    const id = String(u._id || u.userId || '');
    if (!id || seen.has(id)) return;
    seen.add(id);
    const jd = String(u.jd || '').trim();
    if (!map[jd]) return;
    map[jd].push(personLabel(u));
  };
  push(lead?.handover?.assignedTechId);
  for (const u of Array.isArray(lead?.handover?.assignedTechIds)
    ? lead.handover.assignedTechIds
    : []) {
    push(u);
  }
  return map;
};

const resolveTechHead = (lead) => {
  const stored = lead?.handover?.assignedTechHeadId;
  if (stored && typeof stored === 'object') {
    const label = personLabel(stored);
    if (label && label !== '—' && !/^tech[_\s-]?head$/i.test(label.trim())) {
      return label;
    }
  }
  const candidates = [
    lead?.handover?.assignedTechId,
    ...(Array.isArray(lead?.handover?.assignedTechIds)
      ? lead.handover.assignedTechIds
      : []),
  ];
  for (const u of candidates) {
    if (u?.role === 'tech_head') {
      const label = personLabel(u);
      if (label && label !== '—') return label;
    }
  }
  const comments = Array.isArray(lead?.handover?.comments)
    ? lead.handover.comments
    : [];
  for (let i = comments.length - 1; i >= 0; i -= 1) {
    const by = comments[i]?.createdBy;
    if (by?.role === 'tech_head') {
      const label = personLabel(by);
      if (label && label !== '—') return label;
    }
  }
  return '—';
};

/** Prefer CST Manager who touched retention / comments (same heuristic as Client History). */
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

const formatServiceScope = (lead) => {
  const selected = Array.isArray(lead?.handover?.serviceScope?.selected)
    ? lead.handover.serviceScope.selected
    : [];
  const labels = selected.map((key) => {
    if (key === 'seo') return 'SEO';
    if (key === 'web') return 'Web Development';
    if (key === 'social_media') return 'Social Media';
    if (key === 'gmb') return 'GMB';
    if (key === 'other') return 'Other';
    return String(key);
  });
  const otherNote = String(
    lead?.handover?.serviceScope?.otherNote || ''
  ).trim();
  if (otherNote) labels.push(otherNote);
  if (labels.length) return labels.join(' · ');
  return (
    lead?.clientServices?.trim() ||
    lead?.servicesOffered?.trim() ||
    '—'
  );
};

function MetaItem({ label, children }) {
  return (
    <div className="rounded-xl border border-white/[0.06] bg-black/20 px-3 py-2.5">
      <p className={ADMIN_METRIC_LABEL}>{label}</p>
      <div className="mt-1 text-sm font-semibold text-zinc-100">{children}</div>
    </div>
  );
}

/**
 * Super Admin + Auditor shared Client / Business Workspace.
 * Same drill-down for both roles — always view-only (no edits / posts).
 */
export default function AdminTechProjectDetailPage() {
  const { id } = useParams();
  const [searchParams] = useSearchParams();
  const { user } = useAuth();
  const readOnly = true;
  const isAuditor = user?.role === 'admin';

  const fromPerson = searchParams.get('from') === 'person';
  const personId = searchParams.get('personId');
  const personTab =
    searchParams.get('personTab') === 'active' ? 'active' : 'assigned';
  const backHref =
    fromPerson && personId
      ? `/admin/departments/tech/person/${encodeURIComponent(personId)}?tab=${personTab}`
      : '/admin/departments/tech';
  const backLabel =
    fromPerson && personId ? '← Back to Tech Person' : '← Back to Tech';

  const {
    data: lead,
    isLoading,
    isError,
    error,
  } = useQuery({
    queryKey: ['adminTechProject', id],
    queryFn: () => getLeadById(id),
    enabled: Boolean(id),
    staleTime: 0,
    refetchOnMount: 'always',
  });

  const [keywords, setKeywords] = useState([]);

  useEffect(() => {
    if (!lead) return;
    setKeywords(mapKeywordsFromLead(lead));
  }, [lead]);

  const teamByJd = useMemo(() => (lead ? membersByJd(lead) : null), [lead]);
  const techHead = lead ? resolveTechHead(lead) : '—';
  const cstManager = lead ? resolveAssignedCstManager(lead) : '—';
  const statusLabel = resolveProjectStatusLabel(lead);
  const title =
    lead?.businessName?.trim() ||
    lead?.clientName?.trim() ||
    'Client / Business Workspace';

  const rosterRows = useMemo(() => {
    if (!lead) return [];
    return [
      { role: 'CST Manager', people: cstManager },
      { role: 'Tech Head', people: techHead },
      ...JD_ORDER.map((jd) => ({
        role: jd,
        people: teamByJd?.[jd]?.length ? teamByJd[jd].join(', ') : '—',
      })),
    ];
  }, [lead, cstManager, techHead, teamByJd]);

  return (
    <AdminShell title="Client Workspace">
      <div className="mx-auto w-full max-w-5xl space-y-6">
        <div>
          <Link
            to={backHref}
            className="inline-flex items-center gap-1.5 text-sm font-medium text-[#FF4B26] transition hover:text-orange-300"
          >
            {backLabel}
          </Link>
        </div>

        {isLoading ? (
          <p className="py-12 text-center text-sm text-zinc-500">Loading…</p>
        ) : isError ? (
          <p className="py-12 text-center text-sm text-red-300">
            {error?.response?.data?.message || 'Failed to load workspace.'}
          </p>
        ) : !lead ? (
          <p className="py-12 text-center text-sm text-zinc-500">
            Client / business not found.
          </p>
        ) : (
          <>
            <header className={`${ADMIN_CARD} space-y-3`}>
              <p className="text-[11px] font-semibold uppercase tracking-wider text-zinc-500">
                {isAuditor
                  ? 'Auditor · Client / Business Workspace · View only'
                  : 'Super Admin · Client / Business Workspace · View only'}
              </p>
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0">
                  <h1 className="font-display text-2xl font-bold tracking-tight text-white">
                    {title}
                    {lead.handover?.projectNumber != null
                      ? ` · #${lead.handover.projectNumber}`
                      : ''}
                  </h1>
                  {lead.clientName &&
                  lead.clientName.trim() !== title.trim() ? (
                    <p className="mt-1 text-sm text-zinc-400">
                      {lead.clientName}
                    </p>
                  ) : null}
                  <p className="mt-2 text-sm text-zinc-500">
                    Shared CST · Tech Head · Tech deliverables and communication
                  </p>
                </div>
                <div className="flex flex-col items-end gap-2">
                  <span className="inline-flex items-center rounded-full bg-white/[0.04] px-3 py-1 text-xs font-semibold text-zinc-200 ring-1 ring-white/10">
                    {statusLabel}
                  </span>
                  {lead.handover?.cstStatus || lead.handover?.techStatus ? (
                    <span className="text-xs text-zinc-500">
                      CST:{' '}
                      {formatCstStatus(lead.handover?.cstStatus) || '—'}
                      {' · '}
                      Tech:{' '}
                      {formatCstStatus(lead.handover?.techStatus) || '—'}
                    </span>
                  ) : null}
                </div>
              </div>
            </header>

            <section className="space-y-3">
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <span className={ADMIN_DEPT_BADGE.tech}>Tech</span>
                  <h2 className={ADMIN_SECTION_TITLE_TECH}>
                    Project Overview &amp; Live Deliverables
                  </h2>
                </div>
                <p className="mt-1 text-sm text-zinc-500">
                  Stage, services, source link, and live website URL from
                  Developer
                </p>
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                <MetaItem label="Current Stage / Status">
                  {statusLabel}
                </MetaItem>
                <MetaItem label="Client Services">
                  {formatServiceScope(lead)}
                </MetaItem>
                <MetaItem label="Source Link">
                  {linkOrDash(lead.websiteLink)}
                </MetaItem>
                <MetaItem label="Live Website URL (Developer)">
                  {linkOrDash(
                    lead.handover?.developedWebsiteUrl,
                    lead.handover?.developedWebsiteUrl
                  )}
                </MetaItem>
              </div>
            </section>

            <section className={`${ADMIN_CARD} space-y-3`}>
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <span className={ADMIN_DEPT_BADGE.tech}>Tech</span>
                  <h2 className={ADMIN_SECTION_TITLE_TECH}>
                    Assigned Team Roster
                  </h2>
                </div>
                <p className="mt-1 text-sm text-zinc-500">
                  Exact breakdown of who is handling what across CST and Tech
                </p>
              </div>
              <div className="overflow-x-auto rounded-xl border border-white/[0.07]">
                <table className="min-w-full text-left text-sm text-zinc-200">
                  <thead className={ADMIN_THEAD}>
                    <tr>
                      <th className="px-4 py-3">Role</th>
                      <th className="px-4 py-3">People</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rosterRows.map((row) => (
                      <tr key={row.role} className={ADMIN_ROW}>
                        <td className="px-4 py-3 font-medium text-white">
                          {row.role}
                        </td>
                        <td className="px-4 py-3">{row.people}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>

            <section className="space-y-3">
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <span className={ADMIN_DEPT_BADGE.tech}>Tech</span>
                  <h2 className={ADMIN_SECTION_TITLE_TECH}>
                    Target Keywords &amp; Monthly Reports
                  </h2>
                </div>
                <p className="mt-1 text-sm text-zinc-500">
                  Keywords table and uploaded monthly report PDFs · same view as
                  Tech Head / CST
                </p>
              </div>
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
                lockedReason="Admin Client Workspace is view-only"
              />
            </section>

            <section className="space-y-3">
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <span className={ADMIN_DEPT_BADGE.cst}>CST</span>
                  <h2 className={ADMIN_SECTION_TITLE_CST}>
                    Unified Shared Communication Thread
                  </h2>
                </div>
                <p className="mt-1 text-sm text-zinc-500">
                  Complete project comment and @mention timeline across CST,
                  Tech Head, and Tech
                </p>
              </div>
              <CstClientComments lead={lead} readOnly={readOnly} />
            </section>
          </>
        )}
      </div>
    </AdminShell>
  );
}
