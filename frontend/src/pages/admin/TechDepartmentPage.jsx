import { useMemo, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query';
import AdminShell from '../../components/admin/AdminShell.jsx';
import AdminTableScroll from '../../components/admin/AdminTableScroll.jsx';
import ShowAllBar from '../../components/admin/ShowAllBar.jsx';
import OverrideReassignModal, {
  TECH_ADMIN_STAGE_OPTIONS,
} from '../../components/handover/OverrideReassignModal.jsx';
import {
  ADMIN_BTN_GHOST,
  ADMIN_BTN_PRIMARY,
  ADMIN_CARD,
  ADMIN_DEPT_BADGE,
  ADMIN_INPUT,
  ADMIN_METRIC_LABEL,
  ADMIN_ROW,
  ADMIN_SECTION_TITLE_TECH,
  ADMIN_THEAD,
} from '../../components/adminBrand.js';import useAuth from '../../hooks/useAuth.hook.js';
import useLimitedList from '../../hooks/useLimitedList.hook.js';
import { getTechDepartmentReport } from '../../services/report.service.js';
import { pktDateKey } from '../../utils/techProjectFilters.util.js';

const STAGE_FILTERS = [
  { id: 'all', label: 'All' },
  { id: 'in_progress', label: 'In Progress' },
  { id: 'completed', label: 'Completed' },
];

const SECTION_TABS = [
  { id: 'projects', label: 'Tech Projects' },
  { id: 'people', label: 'People' },
  { id: 'interns', label: 'Intern Activity' },
];

/** Compact preview before "+N more" in the People table. */
const PEOPLE_PROJECT_PREVIEW = 2;

const normalizeTechSection = (raw) => {
  if (raw === 'reports' || raw === 'users' || raw === 'people') return 'people';
  if (raw === 'interns') return 'interns';
  return 'projects';
};

const projectDetailHref = (leadId, personId, personTab) =>
  `/admin/departments/tech/project/${leadId}?from=person&personId=${encodeURIComponent(
    String(personId)
  )}&personTab=${encodeURIComponent(personTab)}`;

function CompactProjectCell({ projects, personId, personTab }) {
  const list = Array.isArray(projects) ? projects : [];
  if (list.length === 0) {
    return <span className="text-zinc-500">—</span>;
  }
  const shown = list.slice(0, PEOPLE_PROJECT_PREVIEW);
  const more = list.length - shown.length;
  return (
    <ul className="space-y-1">
      {shown.map((project) => (
        <li key={String(project.leadId)}>
          <Link
            to={projectDetailHref(project.leadId, personId, personTab)}
            className="font-medium text-[#FF4B26] hover:underline"
            onClick={(e) => e.stopPropagation()}
          >
            {project.businessName || project.clientName || 'Project'}
            {project.projectNumber != null ? ` · #${project.projectNumber}` : ''}
          </Link>
        </li>
      ))}
      {more > 0 ? (
        <li>
          <Link
            to={`/admin/departments/tech/person/${encodeURIComponent(
              String(personId)
            )}?tab=${personTab}`}
            className="text-xs font-semibold text-zinc-400 hover:text-white"
            onClick={(e) => e.stopPropagation()}
          >
            +{more} more
          </Link>
        </li>
      ) : null}
    </ul>
  );
}

const userStatusBadgeClass = (status) => {
  if (status === 'Active') {
    return 'bg-emerald-500/15 text-emerald-300 ring-emerald-500/35';
  }
  if (status === 'Pending') {
    return 'bg-amber-500/15 text-amber-300 ring-amber-500/35';
  }
  return 'bg-zinc-800 text-zinc-300 ring-zinc-600';
};

/** Intern task statuses: Submitted is the real completion state in workflows. */
const INTERN_STATUS_FILTERS = [
  { id: 'all', label: 'All', match: null },
  { id: 'pending', label: 'Pending', match: ['Pending'] },
  { id: 'in_progress', label: 'In Progress', match: ['In Progress'] },
  { id: 'completed', label: 'Completed', match: ['Submitted', 'Completed'] },
];

const JD_ORDER = [
  'Developer',
  'SEO Expert',
  'Content Writer',
  'Graphic Designer',
  'Social Media Manager',
  'Intern',
];

const formatPkt = (value) => {
  if (!value) return '—';
  return new Date(value).toLocaleString('en-PK', {
    timeZone: 'Asia/Karachi',
    weekday: 'short',
    day: '2-digit',
    month: 'short',
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  });
};

const statusBadgeClass = (status) => {
  if (status === 'Submitted' || status === 'Completed') {
    return 'bg-emerald-500/15 text-emerald-300 ring-emerald-500/35';
  }
  if (status === 'In Progress') {
    return 'bg-amber-500/15 text-amber-300 ring-amber-500/35';
  }
  if (status === 'Active') {
    return 'bg-[#FF4B26]/15 text-[#FF4B26] ring-[#FF4B26]/35';
  }
  if (status === 'Pending') {
    return 'bg-sky-500/15 text-sky-300 ring-sky-500/35';
  }
  return 'bg-zinc-800 text-zinc-300 ring-zinc-600';
};

const matchesInternStatus = (item, statusFilter) => {
  if (!statusFilter || statusFilter === 'all') return true;
  const def = INTERN_STATUS_FILTERS.find((f) => f.id === statusFilter);
  if (!def?.match?.length) return true;
  const raw = String(item?.status || '').trim();
  return def.match.some((label) => label.toLowerCase() === raw.toLowerCase());
};

const matchesInternDateRange = (item, fromDate, toDate) => {
  if (!fromDate && !toDate) return true;
  const key = pktDateKey(item?.createdAt);
  if (!key) return false;
  if (fromDate && key < fromDate) return false;
  if (toDate && key > toDate) return false;
  return true;
};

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

function ExternalLink({ href, children }) {
  if (!href) return <span className="text-zinc-500">—</span>;
  return (
    <a
      href={href}
      target="_blank"
      rel="noreferrer"
      className="break-all text-[#FF4B26] hover:underline"
      onClick={(e) => e.stopPropagation()}
    >
      {children || href}
    </a>
  );
}

function TeamMembersCell({ membersByJd }) {
  if (!membersByJd) return <span className="text-zinc-500">—</span>;
  const lines = JD_ORDER.map((jd) => {
    const people = membersByJd[jd] || [];
    if (!people.length) return null;
    const names = people
      .map((p) => p.fullName || p.username || '—')
      .join(', ');
    return (
      <p key={jd} className="text-xs text-zinc-300">
        <span className="text-zinc-500">{jd}:</span> {names}
      </p>
    );
  }).filter(Boolean);
  if (!lines.length) return <span className="text-zinc-500">—</span>;
  return <div className="space-y-0.5">{lines}</div>;
}

/**
 * Super Admin + Auditor Tech department view.
 * Identical metrics for both; overrides only when user.isAdmin (super_admin).
 */
export default function TechDepartmentPage() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [searchParams, setSearchParams] = useSearchParams();
  const canWrite = user?.isAdmin === true;

  const [filter, setFilter] = useState('all');
  const section = normalizeTechSection(searchParams.get('section'));
  const setSection = (next) => {
    setSearchParams(
      (prev) => {
        const params = new URLSearchParams(prev);
        if (next === 'projects') params.delete('section');
        else params.set('section', next);
        return params;
      },
      { replace: true }
    );
  };
  const [search, setSearch] = useState('');
  const [peopleSearch, setPeopleSearch] = useState('');
  const [internSearch, setInternSearch] = useState('');
  const [internStatus, setInternStatus] = useState('all');
  const [internFromDate, setInternFromDate] = useState('');
  const [internToDate, setInternToDate] = useState('');
  const [overrideLead, setOverrideLead] = useState(null);

  const { data, isLoading, isError, error, isFetching } = useQuery({
    queryKey: ['techDepartmentReport'],
    queryFn: getTechDepartmentReport,
    placeholderData: keepPreviousData,
    refetchInterval: 30_000,
  });

  const summary = data?.summary;
  const projects = data?.projects || [];
  const personReports = data?.personReports || [];
  const internActivity = data?.internActivity || [];
  const techUsers = data?.users || [];

  const peopleRows = useMemo(() => {
    const reportById = new Map(
      personReports.map((row) => [String(row.userId), row])
    );
    // People tab shows specialists / interns only — Tech Head lives in Reports.
    return techUsers
      .filter(
        (userRow) =>
          userRow.role !== 'tech_head' && userRow.roleLabel !== 'Tech Head'
      )
      .map((userRow) => {
        const report = reportById.get(String(userRow.userId));
        const assignedProjects = Array.isArray(report?.projects)
          ? report.projects
          : [];
        const activeProjects = assignedProjects.filter(
          (p) => p.progress === 'in_progress'
        );
        return {
          userId: userRow.userId,
          fullName: userRow.fullName || report?.fullName || null,
          username: userRow.username || report?.username || null,
          email: userRow.email || report?.email || null,
          roleLabel: userRow.roleLabel || report?.roleLabel || null,
          status: userRow.status || report?.status || null,
          assignedCount: report?.assignedCount ?? assignedProjects.length,
          completedCount: report?.completedCount ?? 0,
          pendingCount: report?.pendingCount ?? activeProjects.length,
          assignedProjects,
          activeProjects,
        };
      });
  }, [techUsers, personReports]);

  const filteredPeople = useMemo(() => {
    const q = peopleSearch.trim().toLowerCase();
    if (!q) return peopleRows;
    return peopleRows.filter((row) => {
      const hay = [
        row.fullName,
        row.username,
        row.email,
        row.roleLabel,
        row.status,
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      return hay.includes(q);
    });
  }, [peopleRows, peopleSearch]);

  const limitedPeople = useLimitedList(filteredPeople, {
    resetKey: `tech-people:${peopleSearch.trim().toLowerCase()}`,
    dateFields: [],
  });

  const filteredProjects = useMemo(() => {
    const q = search.trim().toLowerCase();
    return projects.filter((row) => {
      const progress = row.progress || row.stage;
      if (filter !== 'all' && progress !== filter) return false;
      if (!q) return true;
      const memberNames = JD_ORDER.flatMap((jd) =>
        (row.membersByJd?.[jd] || []).map(
          (p) => p.fullName || p.username || ''
        )
      );
      const hay = [
        row.businessName,
        row.clientName,
        row.stageLabel,
        row.progressLabel,
        row.assignedTechHead,
        row.clientServices,
        row.developedWebsiteUrl,
        row.websiteLink,
        row.projectNumber != null ? `#${row.projectNumber}` : '',
        ...memberNames,
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      return hay.includes(q);
    });
  }, [projects, filter, search]);

  // Completed is always offered — intern tasks use Submitted as the done state.
  const internStatusFilters = INTERN_STATUS_FILTERS;

  const filteredInterns = useMemo(() => {
    const q = internSearch.trim().toLowerCase();
    return internActivity.filter((item) => {
      if (!matchesInternStatus(item, internStatus)) return false;
      if (!matchesInternDateRange(item, internFromDate, internToDate)) {
        return false;
      }
      if (!q) return true;
      const hay = [
        item.businessName,
        item.internName,
        item.mentorName,
        item.mentorJd,
        item.instructions,
        item.summary,
        item.status,
        item.event,
        item.projectNumber != null ? `#${item.projectNumber}` : '',
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      return hay.includes(q);
    });
  }, [
    internActivity,
    internSearch,
    internStatus,
    internFromDate,
    internToDate,
  ]);

  const limitedProjects = useLimitedList(filteredProjects, {
    resetKey: `tech-projects:${filter}:${search.trim().toLowerCase()}`,
    dateFields: ['assignedAt', 'updatedAt'],
  });

  const limitedInterns = useLimitedList(filteredInterns, {
    resetKey: `tech-interns:${internStatus}:${internFromDate}:${internToDate}:${internSearch.trim().toLowerCase()}`,
    dateFields: ['createdAt'],
  });

  const clearInternDateRange = () => {
    setInternFromDate('');
    setInternToDate('');
  };

  const hasInternDateRange = Boolean(internFromDate || internToDate);

  const openOverride = (row) => {
    setOverrideLead({
      _id: row.leadId,
      businessName: row.businessName,
      handover: {
        cstStatus:
          row.techStatus ||
          row.cstStatus ||
          row.milestone ||
          data?.stageMap?.[row.progress || row.stage] ||
          'assigned',
        assignedTechId: row.techMembers?.[0]?.userId || null,
      },
    });
  };

  return (
    <AdminShell title="Tech">
      <div className="space-y-6">
        <p className="text-sm text-zinc-400">
          Tech projects · People · Intern Activity
          {canWrite ? '' : ' · read-only for Auditor'}
          {isFetching && !isLoading ? ' · refreshing…' : ''}
        </p>

        {isLoading ? (
          <p className="py-10 text-center text-sm text-zinc-500">Loading…</p>
        ) : isError ? (
          <p className="py-10 text-center text-sm text-red-300">
            {error?.response?.data?.message ||
              'Failed to load Tech department report.'}
          </p>
        ) : (
          <>
            <section className="grid gap-3 sm:grid-cols-3">
              <SummaryCard
                label="All Projects"
                value={summary?.total ?? projects.length}
                hint="In progress + completed"
                active={filter === 'all'}
                onClick={() => {
                  setFilter('all');
                  setSection('projects');
                }}
              />
              <SummaryCard
                label="In Progress"
                value={summary?.inProgress ?? summary?.dev ?? 0}
                hint="Live Tech work"
                active={filter === 'in_progress'}
                onClick={() => {
                  setFilter('in_progress');
                  setSection('projects');
                }}
              />
              <SummaryCard
                label="Completed"
                value={summary?.completed ?? 0}
                hint="Finished Tech projects"
                active={filter === 'completed'}
                onClick={() => {
                  setFilter('completed');
                  setSection('projects');
                }}
              />
            </section>

            <div
              className={`${ADMIN_CARD} flex flex-wrap items-center gap-2 p-2`}
              role="tablist"
              aria-label="Tech sections"
            >
              {SECTION_TABS.map((tab) => {
                const active = section === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    onClick={() => setSection(tab.id)}
                    className={active ? ADMIN_BTN_PRIMARY : ADMIN_BTN_GHOST}
                  >
                    {tab.label}
                    {tab.id === 'interns'
                      ? ` (${internActivity.length})`
                      : tab.id === 'people'
                        ? ` (${peopleRows.length})`
                        : ''}
                  </button>
                );
              })}
            </div>

            {section === 'projects' ? (
              <>
                <div
                  className={`${ADMIN_CARD} flex flex-wrap items-center justify-between gap-3`}
                >
                  <div
                    className="flex flex-wrap gap-2"
                    role="tablist"
                    aria-label="Stage filters"
                  >
                    {STAGE_FILTERS.map((item) => {
                      const active = filter === item.id;
                      return (
                        <button
                          key={item.id}
                          type="button"
                          role="tab"
                          aria-selected={active}
                          onClick={() => setFilter(item.id)}
                          className={
                            active ? ADMIN_BTN_PRIMARY : ADMIN_BTN_GHOST
                          }
                        >
                          {item.label}
                        </button>
                      );
                    })}
                  </div>
                  <label className="block min-w-[14rem] flex-1 space-y-1.5 text-sm text-zinc-300 sm:max-w-sm">
                    <span className="sr-only">Search projects</span>
                    <input
                      type="search"
                      value={search}
                      onChange={(e) => setSearch(e.target.value)}
                      placeholder="Search client, stage, specialist…"
                      className={`w-full ${ADMIN_INPUT}`}
                    />
                  </label>
                </div>

                <section className="space-y-3">
                  <div className="flex flex-wrap items-end justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className={ADMIN_DEPT_BADGE.tech}>Tech</span>
                      <h2 className={ADMIN_SECTION_TITLE_TECH}>Tech Projects</h2>
                    </div>
                    <p className="text-sm text-zinc-500">
                      {limitedProjects.visibleCount} of{' '}
                      {filteredProjects.length} shown
                      {filter !== 'all'
                        ? ` · ${
                            STAGE_FILTERS.find((f) => f.id === filter)?.label
                          }`
                        : ''}
                    </p>
                  </div>

                  <AdminTableScroll>
                    {filteredProjects.length === 0 ? (
                      <p className="py-10 text-center text-sm text-zinc-500">
                        No Tech projects match this filter.
                      </p>
                    ) : (
                      <table className="min-w-full text-left text-sm text-zinc-200">
                        <thead className={ADMIN_THEAD}>
                          <tr>
                            <th className="px-4 py-3">Business / Client</th>
                            <th className="px-4 py-3">Stage</th>
                            <th className="px-4 py-3">Team Members</th>
                            <th className="px-4 py-3">Website URL</th>
                            <th className="px-4 py-3">Source Link</th>
                            <th className="px-4 py-3">Client Services</th>
                            {canWrite ? (
                              <th className="px-4 py-3">Override</th>
                            ) : null}
                          </tr>
                        </thead>
                        <tbody>
                          {limitedProjects.items.map((row) => (
                            <tr key={String(row.leadId)} className={ADMIN_ROW}>
                              <td className="px-4 py-3">
                                <Link
                                  to={`/admin/departments/tech/project/${row.leadId}`}
                                  className="font-medium text-[#FF4B26] underline-offset-2 hover:text-white hover:underline"
                                >
                                  {row.businessName || '—'}
                                  {row.projectNumber != null
                                    ? ` · #${row.projectNumber}`
                                    : ''}
                                </Link>
                                {row.clientName ? (
                                  <p className="mt-0.5">
                                    <Link
                                      to={`/admin/departments/tech/project/${row.leadId}`}
                                      className="text-xs text-zinc-400 underline-offset-2 hover:text-[#FF4B26] hover:underline"
                                    >
                                      {row.clientName}
                                    </Link>
                                  </p>
                                ) : (
                                  <p className="text-xs text-zinc-500">—</p>
                                )}
                              </td>
                              <td className="px-4 py-3">
                                <span className="inline-flex items-center rounded-full bg-white/[0.04] px-2.5 py-0.5 text-xs font-semibold text-zinc-200 ring-1 ring-white/10">
                                  {row.stageLabel || '—'}
                                </span>
                              </td>
                              <td className="max-w-[14rem] px-4 py-3">
                                <TeamMembersCell
                                  membersByJd={row.membersByJd}
                                />
                              </td>
                              <td className="max-w-[12rem] px-4 py-3">
                                <ExternalLink href={row.developedWebsiteUrl}>
                                  Developed by Us
                                </ExternalLink>
                              </td>
                              <td className="max-w-[12rem] px-4 py-3">
                                <ExternalLink href={row.websiteLink} />
                              </td>
                              <td className="max-w-[12rem] px-4 py-3">
                                <span className="line-clamp-3">
                                  {row.clientServices || '—'}
                                </span>
                              </td>
                              {canWrite ? (
                                <td className="px-4 py-3">
                                  <button
                                    type="button"
                                    className={ADMIN_BTN_GHOST}
                                    onClick={() => openOverride(row)}
                                  >
                                    Override
                                  </button>
                                </td>
                              ) : null}
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    )}
                  </AdminTableScroll>
                  <ShowAllBar
                    total={limitedProjects.total}
                    visibleCount={limitedProjects.visibleCount}
                    showAll={limitedProjects.showAll}
                    onToggle={limitedProjects.toggle}
                    limit={limitedProjects.limit}
                  />
                </section>
              </>
            ) : section === 'people' ? (
              <section className="space-y-3">
                <div className="flex flex-wrap items-end justify-between gap-2">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className={ADMIN_DEPT_BADGE.tech}>Tech</span>
                      <h2 className={ADMIN_SECTION_TITLE_TECH}>
                        People · Person Reports
                      </h2>
                    </div>
                    <p className="mt-1 text-sm text-zinc-500">
                      User directory with Active and Assigned projects · click a
                      name for the full list · view only for Auditor
                    </p>
                  </div>
                  <p className="text-sm text-zinc-500">
                    {limitedPeople.visibleCount} of {limitedPeople.total} shown
                  </p>
                </div>

                <div className={`${ADMIN_CARD} p-3`}>
                  <label className="block min-w-[14rem] space-y-1.5 text-sm text-zinc-300 sm:max-w-md">
                    <span className="sr-only">Search people</span>
                    <input
                      type="search"
                      value={peopleSearch}
                      onChange={(e) => setPeopleSearch(e.target.value)}
                      placeholder="Search name, email, or role…"
                      className={`w-full ${ADMIN_INPUT}`}
                    />
                  </label>
                </div>

                <AdminTableScroll>
                  {filteredPeople.length === 0 ? (
                    <p className="py-10 text-center text-sm text-zinc-500">
                      {peopleRows.length === 0
                        ? 'No Tech department people found.'
                        : 'No people match this search.'}
                    </p>
                  ) : (
                    <table className="min-w-full text-left text-sm text-zinc-200">
                      <thead className={ADMIN_THEAD}>
                        <tr>
                          <th className="px-4 py-3">User Name</th>
                          <th className="px-4 py-3">Email</th>
                          <th className="px-4 py-3">Role</th>
                          <th className="px-4 py-3">Status</th>
                          <th className="px-4 py-3">Active Projects</th>
                          <th className="px-4 py-3">Assigned Projects</th>
                        </tr>
                      </thead>
                      <tbody>
                        {limitedPeople.items.map((row) => (
                          <tr
                            key={String(row.userId)}
                            className={`${ADMIN_ROW} cursor-pointer`}
                            onClick={() => {
                              navigate(
                                `/admin/departments/tech/person/${encodeURIComponent(
                                  String(row.userId)
                                )}?tab=assigned`
                              );
                            }}
                          >
                            <td className="px-4 py-3">
                              <Link
                                to={`/admin/departments/tech/person/${encodeURIComponent(
                                  String(row.userId)
                                )}?tab=assigned`}
                                className="font-medium text-white hover:text-[#FF4B26]"
                                onClick={(e) => e.stopPropagation()}
                              >
                                {row.fullName || row.username || '—'}
                              </Link>
                              {row.username ? (
                                <p className="text-xs text-zinc-500">
                                  @{row.username}
                                </p>
                              ) : null}
                            </td>
                            <td className="px-4 py-3 text-zinc-300">
                              {row.email || '—'}
                            </td>
                            <td className="px-4 py-3">
                              <span className="inline-flex items-center rounded-full bg-white/[0.04] px-2.5 py-0.5 text-xs font-semibold text-zinc-200 ring-1 ring-white/10">
                                {row.roleLabel || '—'}
                              </span>
                            </td>
                            <td className="px-4 py-3">
                              <span
                                className={`inline-flex items-center rounded-full px-2 py-0.5 text-[10px] font-bold ring-1 ${userStatusBadgeClass(
                                  row.status
                                )}`}
                              >
                                {row.status || '—'}
                              </span>
                            </td>
                            <td className="max-w-[14rem] px-4 py-3">
                              <CompactProjectCell
                                projects={row.activeProjects}
                                personId={row.userId}
                                personTab="active"
                              />
                            </td>
                            <td className="max-w-[14rem] px-4 py-3">
                              <CompactProjectCell
                                projects={row.assignedProjects}
                                personId={row.userId}
                                personTab="assigned"
                              />
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  )}
                </AdminTableScroll>
                <ShowAllBar
                  total={limitedPeople.total}
                  visibleCount={limitedPeople.visibleCount}
                  showAll={limitedPeople.showAll}
                  onToggle={limitedPeople.toggle}
                  limit={limitedPeople.limit}
                />
              </section>
            ) : section === 'interns' ? (
              <section className="space-y-3">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className={ADMIN_DEPT_BADGE.tech}>Tech</span>
                    <h2 className={ADMIN_SECTION_TITLE_TECH}>
                      Intern Activity / Direct Reports
                    </h2>
                  </div>
                  <p className="mt-1 text-sm text-zinc-500">
                    Silent mentor → intern feed · no alerts to mentors or
                    interns
                  </p>
                </div>

                <div className={`${ADMIN_CARD} space-y-4`}>
                  <div
                    className="flex flex-wrap gap-2"
                    role="tablist"
                    aria-label="Intern activity status filters"
                  >
                    {internStatusFilters.map((item) => {
                      const active = internStatus === item.id;
                      return (
                        <button
                          key={item.id}
                          type="button"
                          role="tab"
                          aria-selected={active}
                          onClick={() => setInternStatus(item.id)}
                          className={
                            active ? ADMIN_BTN_PRIMARY : ADMIN_BTN_GHOST
                          }
                        >
                          {item.label}
                        </button>
                      );
                    })}
                  </div>

                  <div className="flex flex-wrap items-end gap-3">
                    <label className="block space-y-1.5 text-sm text-zinc-300">
                      <span>From Date</span>
                      <input
                        type="date"
                        value={internFromDate}
                        max={internToDate || undefined}
                        onChange={(e) => setInternFromDate(e.target.value)}
                        className={ADMIN_INPUT}
                        aria-label="Intern activity from date"
                      />
                    </label>
                    <label className="block space-y-1.5 text-sm text-zinc-300">
                      <span>To Date</span>
                      <input
                        type="date"
                        value={internToDate}
                        min={internFromDate || undefined}
                        onChange={(e) => setInternToDate(e.target.value)}
                        className={ADMIN_INPUT}
                        aria-label="Intern activity to date"
                      />
                    </label>
                    {hasInternDateRange ? (
                      <button
                        type="button"
                        onClick={clearInternDateRange}
                        className={ADMIN_BTN_GHOST}
                      >
                        Clear / Reset
                      </button>
                    ) : null}
                    <label className="block min-w-[14rem] flex-1 space-y-1.5 text-sm text-zinc-300 sm:max-w-md">
                      <span className="sr-only">Search intern activity</span>
                      <input
                        type="search"
                        value={internSearch}
                        onChange={(e) => setInternSearch(e.target.value)}
                        placeholder="Intern, mentor, department, or client…"
                        className={`w-full ${ADMIN_INPUT}`}
                      />
                    </label>
                  </div>
                </div>

                <p className="text-sm text-zinc-500">
                  {limitedInterns.visibleCount} of {filteredInterns.length}{' '}
                  shown
                  {internStatus !== 'all'
                    ? ` · ${
                        INTERN_STATUS_FILTERS.find((f) => f.id === internStatus)
                          ?.label
                      }`
                    : ''}
                  {hasInternDateRange
                    ? ` · ${internFromDate || '…'} → ${internToDate || '…'}`
                    : ''}
                </p>

                {filteredInterns.length === 0 ? (
                  <p className="py-10 text-center text-sm text-zinc-500">
                    {internActivity.length === 0
                      ? 'No intern updates yet.'
                      : 'No activity matches the current filters.'}
                  </p>
                ) : (
                  <ul className="space-y-3">
                    {limitedInterns.items.map((item, idx) => (
                      <li
                        key={
                          item.activityId ||
                          `${item.leadId}-${item.taskId || idx}-${item.createdAt}`
                        }
                        className={`${ADMIN_CARD} space-y-2 p-4`}
                      >
                        <div className="flex flex-wrap items-center gap-2 text-xs text-zinc-500">
                          <Link
                            to={`/admin/departments/tech/project/${item.leadId}`}
                            className="font-medium text-[#FF4B26] underline-offset-2 hover:text-white hover:underline"
                          >
                            {item.businessName || 'Client'}
                            {item.projectNumber != null
                              ? ` · #${item.projectNumber}`
                              : ''}
                          </Link>
                          <span>{formatPkt(item.createdAt)}</span>
                          {item.status ? (
                            <span
                              className={`inline-flex items-center rounded-full px-2 py-0.5 text-[10px] font-bold ring-1 ${statusBadgeClass(
                                item.status
                              )}`}
                            >
                              {item.status === 'Submitted'
                                ? 'Completed'
                                : item.status}
                            </span>
                          ) : null}
                          {item.event ? (
                            <span className="rounded-full bg-white/[0.04] px-2 py-0.5 text-[10px] uppercase tracking-wide text-zinc-400 ring-1 ring-white/10">
                              {item.event}
                            </span>
                          ) : null}
                        </div>
                        <dl className="grid gap-2 text-sm sm:grid-cols-2">
                          <div>
                            <dt className="text-[11px] uppercase tracking-wide text-zinc-500">
                              Mentor / Department
                            </dt>
                            <dd className="text-zinc-200">
                              {item.mentorName || '—'}
                              {item.mentorJd ? ` · ${item.mentorJd}` : ''}
                            </dd>
                          </div>
                          <div>
                            <dt className="text-[11px] uppercase tracking-wide text-zinc-500">
                              Intern
                            </dt>
                            <dd className="text-zinc-200">
                              {item.internName || '—'}
                            </dd>
                          </div>
                          <div className="sm:col-span-2">
                            <dt className="text-[11px] uppercase tracking-wide text-zinc-500">
                              Task instructions
                            </dt>
                            <dd className="whitespace-pre-wrap text-zinc-300">
                              {item.instructions || item.summary || '—'}
                            </dd>
                          </div>
                          <div className="sm:col-span-2">
                            <dt className="text-[11px] uppercase tracking-wide text-zinc-500">
                              Submitted link
                            </dt>
                            <dd>
                              <ExternalLink href={item.submissionLink} />
                            </dd>
                          </div>
                        </dl>
                      </li>
                    ))}
                  </ul>
                )}
                <ShowAllBar
                  total={limitedInterns.total}
                  visibleCount={limitedInterns.visibleCount}
                  showAll={limitedInterns.showAll}
                  onToggle={limitedInterns.toggle}
                  limit={limitedInterns.limit}
                />
              </section>
            ) : null}
          </>
        )}
      </div>

      {canWrite ? (
        <OverrideReassignModal
          open={Boolean(overrideLead)}
          lead={overrideLead}
          onClose={() => setOverrideLead(null)}
          statusOptions={[
            ...TECH_ADMIN_STAGE_OPTIONS,
            { value: 'completed', label: 'Completed' },
          ]}
          statusFieldLabel="Tech milestone"
          onSuccess={() => {
            queryClient.invalidateQueries({
              queryKey: ['techDepartmentReport'],
            });
          }}
        />
      ) : null}
    </AdminShell>
  );
}
