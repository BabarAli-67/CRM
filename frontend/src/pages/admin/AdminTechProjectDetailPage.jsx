import { useEffect, useMemo, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import AdminShell from '../../components/admin/AdminShell.jsx';
import {
  ADMIN_CARD,
  ADMIN_THEAD,
  ADMIN_ROW,
} from '../../components/adminBrand.js';
import CstClientComments from '../../components/cst-manager/CstClientComments.jsx';
import LivePortfolioSection, {
  mapKeywordsFromLead,
} from '../../components/portfolio/LivePortfolioSection.jsx';
import { resolveProjectStatusLabel } from '../../components/tech/TechProjectWorkScope.component.jsx';
import useAuth from '../../hooks/useAuth.hook.js';
import { getLeadById } from '../../services/lead.service.js';
import { formatUserRef } from '../../utils/formatUserRef.util.js';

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

function MetaItem({ label, children }) {
  return (
    <div className="rounded-xl border border-white/[0.06] bg-black/20 px-3 py-2.5">
      <p className="text-[11px] font-medium uppercase tracking-wide text-zinc-500">
        {label}
      </p>
      <div className="mt-1 text-sm text-zinc-200">{children}</div>
    </div>
  );
}

/**
 * Super Admin + Auditor Tech Project Detail.
 * Always view-only — no edits, uploads, or comment posting for Auditor;
 * Super Admin also inspects here without write controls.
 */
export default function AdminTechProjectDetailPage() {
  const { id } = useParams();
  const { user } = useAuth();
  const readOnly = true;
  const isAuditor = user?.role === 'admin';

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
  const statusLabel = resolveProjectStatusLabel(lead);
  const title =
    lead?.businessName?.trim() ||
    lead?.clientName?.trim() ||
    'Tech Project Detail';

  return (
    <AdminShell title="Tech Project">
      <div className="mx-auto w-full max-w-5xl space-y-6">
        <div>
          <Link
            to="/admin/departments/tech"
            className="inline-flex items-center gap-1.5 text-sm font-medium text-[#FF4B26] transition hover:text-orange-300"
          >
            ← Back to Tech
          </Link>
        </div>

        {isLoading ? (
          <p className="py-12 text-center text-sm text-zinc-500">Loading…</p>
        ) : isError ? (
          <p className="py-12 text-center text-sm text-red-300">
            {error?.response?.data?.message || 'Failed to load project.'}
          </p>
        ) : !lead ? (
          <p className="py-12 text-center text-sm text-zinc-500">
            Project not found.
          </p>
        ) : (
          <>
            <header className={`${ADMIN_CARD} space-y-3`}>
              <p className="text-[11px] font-semibold uppercase tracking-wider text-zinc-500">
                {isAuditor
                  ? 'Auditor · Tech Project Detail · View only'
                  : 'Super Admin · Tech Project Detail · View only'}
              </p>
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0">
                  <h1 className="font-display text-2xl font-bold tracking-tight text-white">
                    {title}
                    {lead.handover?.projectNumber != null
                      ? ` · #${lead.handover.projectNumber}`
                      : ''}
                  </h1>
                  {lead.clientName ? (
                    <p className="mt-1 text-sm text-zinc-400">
                      {lead.clientName}
                    </p>
                  ) : null}
                </div>
                <span className="inline-flex items-center rounded-full bg-white/[0.04] px-3 py-1 text-xs font-semibold text-zinc-200 ring-1 ring-white/10">
                  {statusLabel}
                </span>
              </div>
            </header>

            <section className="space-y-3">
              <h2 className="font-display text-lg font-semibold text-white">
                Project Details
              </h2>
              <div className="grid gap-3 sm:grid-cols-2">
                <MetaItem label="Current Stage / Status">
                  {statusLabel}
                </MetaItem>
                <MetaItem label="Client Services">
                  {lead.clientServices?.trim() ||
                    lead.servicesOffered?.trim() ||
                    '—'}
                </MetaItem>
                <MetaItem label="Source Link">
                  {linkOrDash(lead.websiteLink)}
                </MetaItem>
                <MetaItem label="Website URL (Developer)">
                  {linkOrDash(
                    lead.handover?.developedWebsiteUrl,
                    lead.handover?.developedWebsiteUrl
                  )}
                </MetaItem>
              </div>
            </section>

            <section className={`${ADMIN_CARD} space-y-3`}>
              <div>
                <h2 className="font-display text-lg font-semibold text-white">
                  Assigned Team
                </h2>
                <p className="mt-1 text-sm text-zinc-500">
                  Who is dealing with everything on this project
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
                    <tr className={ADMIN_ROW}>
                      <td className="px-4 py-3 font-medium text-white">
                        Tech Head
                      </td>
                      <td className="px-4 py-3">{techHead}</td>
                    </tr>
                    {JD_ORDER.map((jd) => (
                      <tr key={jd} className={ADMIN_ROW}>
                        <td className="px-4 py-3 font-medium text-white">
                          {jd}
                        </td>
                        <td className="px-4 py-3">
                          {teamByJd?.[jd]?.length
                            ? teamByJd[jd].join(', ')
                            : '—'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>

            <section className="space-y-3">
              <h2 className="font-display text-lg font-semibold text-white">
                Keywords &amp; Reports
              </h2>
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
                lockedReason="Admin Tech Project Detail is view-only"
              />
            </section>

            <section className="space-y-3">
              <h2 className="font-display text-lg font-semibold text-white">
                Unified Project Comment Thread
              </h2>
              <CstClientComments lead={lead} readOnly={readOnly} />
            </section>
          </>
        )}
      </div>
    </AdminShell>
  );
}
