import { useEffect, useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import ProjectNumberBadge from '../../components/tech/ProjectNumberBadge.jsx';
import TechProjectsFilterBar from '../../components/tech/TechProjectsFilterBar.jsx';
import TechHeadShell from '../../components/tech-head/TechHeadShell.jsx';
import { getInternActivity } from '../../services/techHead.service.js';
import { getSocket } from '../../utils/socketClient.util.js';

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

const TYPE_LABEL = {
  status: 'Status',
  keyword: 'Keywords',
  report: 'Report',
  work_log: 'Work log',
  intern_task: 'Intern task',
};

const EVENT_LABEL = {
  assigned: 'Assigned',
  started: 'Started',
  submitted: 'Submitted',
};

const statusBadgeClass = (status) => {
  if (status === 'Submitted') {
    return 'bg-emerald-500/15 text-emerald-300 ring-emerald-500/35';
  }
  if (status === 'In Progress') {
    return 'bg-amber-500/15 text-amber-300 ring-amber-500/35';
  }
  if (status === 'Pending') {
    return 'bg-sky-500/15 text-sky-300 ring-sky-500/35';
  }
  return 'bg-zinc-800 text-zinc-300 ring-zinc-600';
};

const matchesInternActivitySearch = (item, query) => {
  const q = String(query || '')
    .trim()
    .toLowerCase();
  if (!q) return true;

  const projectNum = item?.projectNumber;
  const asProjectQuery = q.replace(/^#/, '');
  if (/^\d+$/.test(asProjectQuery)) {
    if (projectNum != null && String(projectNum) === asProjectQuery) {
      return true;
    }
  }

  const haystack = [
    item?.businessName,
    item?.internName,
    item?.mentorName,
    item?.mentorJd,
    item?.instructions,
    item?.summary,
    item?.status,
    item?.event,
    item?.tag,
  ]
    .filter(Boolean)
    .join(' ')
    .toLowerCase();

  return haystack.includes(q);
};

export default function TechHeadInternActivityPage() {
  const queryClient = useQueryClient();
  const [search, setSearch] = useState('');
  const {
    data: items = [],
    isLoading,
    isError,
    error,
  } = useQuery({
    queryKey: ['techHeadInternActivity'],
    queryFn: getInternActivity,
    refetchInterval: 12_000,
  });

  useEffect(() => {
    const socket = getSocket();
    const refresh = () => {
      queryClient.invalidateQueries({ queryKey: ['techHeadInternActivity'] });
    };
    socket.on('tech:intern-activity', refresh);
    socket.on('tech:project-sync', refresh);
    socket.on('tech:intern-task', refresh);
    return () => {
      socket.off('tech:intern-activity', refresh);
      socket.off('tech:project-sync', refresh);
      socket.off('tech:intern-task', refresh);
    };
  }, [queryClient]);

  const filtered = useMemo(
    () => items.filter((item) => matchesInternActivitySearch(item, search)),
    [items, search]
  );

  return (
    <TechHeadShell title="Intern Activity">
      <section className="w-full rounded-2xl border border-zinc-800/80 bg-zinc-900/50 p-6 shadow-xl sm:p-8">
        <div className="mb-6">
          <h2 className="font-display text-xl font-semibold text-white">
            Intern Activity / Direct Reports
          </h2>
          <p className="mt-1 text-sm text-zinc-500">
            Live mentor → intern task assignments and status updates across all
            tech departments.
          </p>
        </div>

        <TechProjectsFilterBar
          search={search}
          onSearchChange={setSearch}
          searchPlaceholder="Intern, mentor, department, or client…"
          onReset={() => setSearch('')}
          hasActiveFilters={Boolean(search.trim())}
        />

        {isLoading ? (
          <p className="py-12 text-center text-sm text-zinc-500">Loading…</p>
        ) : isError ? (
          <p className="py-12 text-center text-sm text-red-400">
            {error?.response?.data?.message || 'Failed to load intern activity.'}
          </p>
        ) : filtered.length === 0 ? (
          <p className="py-12 text-center text-sm text-zinc-500">
            {items.length === 0
              ? 'No intern updates yet.'
              : 'No activity matches the current filters.'}
          </p>
        ) : (
          <ul className="space-y-3">
            {filtered.map((item) => {
              const status = item.status || null;
              const eventLabel = EVENT_LABEL[item.event] || null;
              return (
                <li
                  key={item.activityId}
                  className="rounded-xl border border-zinc-800/60 bg-zinc-900/40 px-4 py-3.5"
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0 flex-1">
                      <p className="text-[11px] font-semibold uppercase tracking-wide text-[#F25E26]">
                        {item.tag}
                      </p>
                      <div className="mt-1 flex flex-wrap items-center gap-2">
                        <ProjectNumberBadge lead={item} />
                        <Link
                          to={`/dashboard/tech-head/client/${item.leadId}`}
                          className="inline-block font-display font-semibold text-white hover:text-orange-300"
                        >
                          {item.businessName}
                        </Link>
                        {status ? (
                          <span
                            className={`inline-flex rounded-full px-2.5 py-0.5 text-[11px] font-bold ring-1 ${statusBadgeClass(
                              status
                            )}`}
                          >
                            {status}
                          </span>
                        ) : null}
                        {eventLabel ? (
                          <span className="rounded-full bg-violet-500/15 px-2.5 py-0.5 text-[11px] font-semibold text-violet-300 ring-1 ring-violet-500/30">
                            {eventLabel}
                          </span>
                        ) : null}
                      </div>

                      <dl className="mt-3 grid gap-2 sm:grid-cols-2 text-sm">
                        <div>
                          <dt className="text-[11px] uppercase tracking-wide text-zinc-500">
                            Intern
                          </dt>
                          <dd className="text-zinc-200">
                            {item.internName || '—'}
                          </dd>
                        </div>
                        <div>
                          <dt className="text-[11px] uppercase tracking-wide text-zinc-500">
                            Mentor
                          </dt>
                          <dd className="text-zinc-200">
                            {item.mentorName || '—'}
                            {item.mentorJd ? (
                              <span className="text-zinc-500">
                                {' '}
                                · {item.mentorJd}
                              </span>
                            ) : null}
                          </dd>
                        </div>
                      </dl>

                      {item.instructions ? (
                        <div className="mt-3">
                          <p className="text-[11px] font-medium uppercase tracking-wide text-zinc-500">
                            Instructions
                          </p>
                          <p className="mt-1 whitespace-pre-wrap text-sm text-zinc-300">
                            {item.instructions}
                          </p>
                        </div>
                      ) : (
                        <p className="mt-2 text-sm text-zinc-300">
                          {item.summary}
                        </p>
                      )}

                      {item.submissionLink ? (
                        <div className="mt-3 rounded-lg border border-emerald-500/25 bg-emerald-500/5 px-3 py-2.5">
                          <p className="text-[11px] font-medium uppercase tracking-wide text-emerald-400/80">
                            Submitted work link
                          </p>
                          <a
                            href={item.submissionLink}
                            target="_blank"
                            rel="noreferrer"
                            className="mt-1 inline-block break-all text-sm font-semibold text-orange-400 hover:underline"
                          >
                            {item.submissionLink}
                          </a>
                        </div>
                      ) : null}
                    </div>
                    <div className="text-right">
                      <span className="rounded-full bg-zinc-800 px-2 py-0.5 text-[11px] font-semibold text-zinc-300">
                        {TYPE_LABEL[item.type] || item.type}
                      </span>
                      <p className="mt-1 text-xs text-zinc-500">
                        {formatPkt(item.createdAt)} PKT
                      </p>
                    </div>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </TechHeadShell>
  );
}
