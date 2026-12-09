import { useMemo } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import AdminShell from '../../components/admin/AdminShell.jsx';
import AdminTableScroll from '../../components/admin/AdminTableScroll.jsx';
import {
  ADMIN_BTN_GHOST,
  ADMIN_BTN_PRIMARY,
  ADMIN_CARD,
  ADMIN_DEPT_BADGE,
  ADMIN_ROW,
  ADMIN_SECTION_TITLE_TECH,
  ADMIN_THEAD,
} from '../../components/adminBrand.js';
import useAuth from '../../hooks/useAuth.hook.js';
import { getTechDepartmentReport } from '../../services/report.service.js';

const PERSON_TABS = [
  { id: 'assigned', label: 'Assigned Projects' },
  { id: 'active', label: 'Active Projects' },
];

const projectDetailHref = (leadId, personId, personTab) =>
  `/admin/departments/tech/project/${leadId}?from=person&personId=${encodeURIComponent(
    String(personId)
  )}&personTab=${encodeURIComponent(personTab)}`;

/**
 * Super Admin + Auditor Tech person drill-down.
 * View-only for both; lists Assigned / Active projects with back-aware project links.
 */
export default function AdminTechPersonDetailPage() {
  const { userId } = useParams();
  const [searchParams, setSearchParams] = useSearchParams();
  const { user } = useAuth();
  const isAuditor = user?.role === 'admin';

  const tabParam = searchParams.get('tab');
  const tab =
    tabParam === 'active' || tabParam === 'assigned' ? tabParam : 'assigned';

  const setTab = (next) => {
    setSearchParams(
      (prev) => {
        const nextParams = new URLSearchParams(prev);
        nextParams.set('tab', next);
        return nextParams;
      },
      { replace: true }
    );
  };

  const { data, isLoading, isError, error, isFetching } = useQuery({
    queryKey: ['techDepartmentReport'],
    queryFn: getTechDepartmentReport,
    placeholderData: keepPreviousData,
  });

  const person = useMemo(() => {
    const reports = data?.personReports || [];
    const users = data?.users || [];
    const report = reports.find((row) => String(row.userId) === String(userId));
    const directory = users.find((row) => String(row.userId) === String(userId));
    if (!report && !directory) return null;
    const projects = Array.isArray(report?.projects) ? report.projects : [];
    return {
      userId: report?.userId || directory?.userId,
      fullName: report?.fullName || directory?.fullName || null,
      username: report?.username || directory?.username || null,
      email: report?.email || directory?.email || null,
      roleLabel: report?.roleLabel || directory?.roleLabel || null,
      status: report?.status || directory?.status || null,
      assignedCount: report?.assignedCount ?? projects.length,
      completedCount: report?.completedCount ?? 0,
      pendingCount: report?.pendingCount ?? 0,
      projects,
      activeProjects: projects.filter((p) => p.progress === 'in_progress'),
      assignedProjects: projects,
    };
  }, [data, userId]);

  const list =
    tab === 'active' ? person?.activeProjects || [] : person?.assignedProjects || [];

  const displayName =
    person?.fullName || person?.username || 'Tech Person';

  return (
    <AdminShell title="Tech Person">
      <div className="mx-auto w-full max-w-5xl space-y-6">
        <div>
          <Link
            to="/admin/departments/tech?section=people"
            className="inline-flex items-center gap-1.5 text-sm font-medium text-[#FF4B26] transition hover:text-orange-300"
          >
            ← Back to People
          </Link>
        </div>

        {isLoading ? (
          <p className="py-12 text-center text-sm text-zinc-500">Loading…</p>
        ) : isError ? (
          <p className="py-12 text-center text-sm text-red-300">
            {error?.response?.data?.message || 'Failed to load tech person.'}
          </p>
        ) : !person ? (
          <p className="py-12 text-center text-sm text-zinc-500">
            Tech person not found.
          </p>
        ) : (
          <>
            <header className={`${ADMIN_CARD} space-y-3`}>
              <p className="text-[11px] font-semibold uppercase tracking-wider text-zinc-500">
                {isAuditor
                  ? 'Auditor · Tech Person · View only'
                  : 'Super Admin · Tech Person · View only'}
                {isFetching ? ' · refreshing…' : ''}
              </p>
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className={ADMIN_DEPT_BADGE.tech}>Tech</span>
                    <h1 className={ADMIN_SECTION_TITLE_TECH}>{displayName}</h1>
                  </div>
                  <p className="mt-2 text-sm text-zinc-400">
                    {person.email || '—'}
                    {person.username ? ` · @${person.username}` : ''}
                  </p>
                </div>
                <div className="flex flex-col items-end gap-2">
                  {person.roleLabel ? (
                    <span className="inline-flex items-center rounded-full bg-white/[0.04] px-3 py-1 text-xs font-semibold text-zinc-200 ring-1 ring-white/10">
                      {person.roleLabel}
                    </span>
                  ) : null}
                  {person.status ? (
                    <span className="text-xs text-zinc-500">{person.status}</span>
                  ) : null}
                </div>
              </div>
              <dl className="grid gap-3 sm:grid-cols-3">
                <div>
                  <dt className="text-[11px] font-bold uppercase tracking-wide text-[#FF8F6B]">
                    Assigned
                  </dt>
                  <dd className="mt-1 font-display text-2xl font-bold tabular-nums text-white">
                    {person.assignedCount}
                  </dd>
                </div>
                <div>
                  <dt className="text-[11px] font-bold uppercase tracking-wide text-[#FF8F6B]">
                    Active
                  </dt>
                  <dd className="mt-1 font-display text-2xl font-bold tabular-nums text-white">
                    {person.activeProjects.length}
                  </dd>
                </div>
                <div>
                  <dt className="text-[11px] font-bold uppercase tracking-wide text-[#FF8F6B]">
                    Completed
                  </dt>
                  <dd className="mt-1 font-display text-2xl font-bold tabular-nums text-white">
                    {person.completedCount}
                  </dd>
                </div>
              </dl>
            </header>

            <div
              className={`${ADMIN_CARD} flex flex-wrap items-center gap-2 p-2`}
              role="tablist"
              aria-label="Tech person project lists"
            >
              {PERSON_TABS.map((item) => {
                const active = tab === item.id;
                const count =
                  item.id === 'active'
                    ? person.activeProjects.length
                    : person.assignedProjects.length;
                return (
                  <button
                    key={item.id}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    onClick={() => setTab(item.id)}
                    className={active ? ADMIN_BTN_PRIMARY : ADMIN_BTN_GHOST}
                  >
                    {item.label} ({count})
                  </button>
                );
              })}
            </div>

            <section className="space-y-3">
              <div className="flex flex-wrap items-center gap-2">
                <span className={ADMIN_DEPT_BADGE.tech}>Tech</span>
                <h2 className={ADMIN_SECTION_TITLE_TECH}>
                  {tab === 'active' ? 'Active Projects' : 'Assigned Projects'}
                </h2>
              </div>

              <AdminTableScroll>
                {list.length === 0 ? (
                  <p className="py-10 text-center text-sm text-zinc-500">
                    {tab === 'active'
                      ? 'No active projects for this person.'
                      : 'No assigned projects for this person.'}
                  </p>
                ) : (
                  <table className="min-w-full text-left text-sm text-zinc-200">
                    <thead className={ADMIN_THEAD}>
                      <tr>
                        <th className="px-4 py-3">Project</th>
                        <th className="px-4 py-3">Client</th>
                        <th className="px-4 py-3">Status</th>
                      </tr>
                    </thead>
                    <tbody>
                      {list.map((project) => (
                        <tr key={String(project.leadId)} className={ADMIN_ROW}>
                          <td className="px-4 py-3">
                            <Link
                              to={projectDetailHref(
                                project.leadId,
                                person.userId,
                                tab
                              )}
                              className="font-medium text-[#FF4B26] hover:underline"
                            >
                              {project.businessName ||
                                project.clientName ||
                                'Project'}
                              {project.projectNumber != null
                                ? ` · #${project.projectNumber}`
                                : ''}
                            </Link>
                          </td>
                          <td className="px-4 py-3 text-zinc-300">
                            {project.clientName || '—'}
                          </td>
                          <td className="px-4 py-3 text-zinc-400">
                            {project.stageLabel ||
                              project.progressLabel ||
                              '—'}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </AdminTableScroll>
            </section>
          </>
        )}
      </div>
    </AdminShell>
  );
}
