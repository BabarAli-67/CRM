import { useEffect } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { getSocket } from '../../utils/socketClient.util.js';

const formatPktShort = (value) => {
  if (!value) return '';
  try {
    return new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Asia/Karachi',
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      hour12: true,
    }).format(new Date(value));
  } catch {
    return '';
  }
};

const normalizeStatus = (raw) => {
  const value = String(raw || '').trim();
  if (value === 'open') return 'Pending';
  if (value === 'done') return 'Submitted';
  if (value === 'Pending' || value === 'In Progress' || value === 'Submitted') {
    return value;
  }
  return 'Pending';
};

const statusBadgeClass = (status) => {
  if (status === 'Submitted') {
    return 'bg-emerald-500/15 text-emerald-300 ring-emerald-500/35';
  }
  if (status === 'In Progress') {
    return 'bg-amber-500/15 text-amber-300 ring-amber-500/35';
  }
  return 'bg-sky-500/15 text-sky-300 ring-sky-500/35';
};

/**
 * Tech Head project detail — every SEO-requested Creative / Content task.
 */
export default function TechHeadCreativeContentTasks({ lead }) {
  const queryClient = useQueryClient();
  const rows = Array.isArray(lead?.handover?.creativeRequests)
    ? [...lead.handover.creativeRequests].sort(
        (a, b) =>
          new Date(b.createdAt || 0).getTime() -
          new Date(a.createdAt || 0).getTime()
      )
    : [];

  useEffect(() => {
    if (!lead?._id) return undefined;
    const socket = getSocket();
    const refresh = (payload) => {
      if (payload?.leadId && String(payload.leadId) !== String(lead._id)) {
        return;
      }
      queryClient.invalidateQueries({
        queryKey: ['techHeadClient', lead._id],
      });
    };
    socket.on('tech:project-sync', refresh);
    socket.on('tech:creative-request', refresh);
    return () => {
      socket.off('tech:project-sync', refresh);
      socket.off('tech:creative-request', refresh);
    };
  }, [lead?._id, queryClient]);

  return (
    <div className="rounded-2xl border border-zinc-800/80 bg-zinc-900/50 px-5 py-4 shadow-xl">
      <div className="mb-3 flex flex-wrap items-end justify-between gap-2">
        <div>
          <h2 className="font-display text-base font-semibold text-white">
            Creative &amp; Content Tasks
          </h2>
          <p className="mt-0.5 text-xs text-zinc-500">
            Requests from SEO Expert · Content Writer · Graphic Designer ·
            Social Media Manager
          </p>
        </div>
        <span className="rounded-full bg-zinc-800 px-2.5 py-0.5 text-[11px] font-semibold text-zinc-300 ring-1 ring-zinc-600">
          {rows.length} task{rows.length === 1 ? '' : 's'}
        </span>
      </div>

      {rows.length === 0 ? (
        <p className="py-6 text-center text-sm text-zinc-500">
          No creative or content tasks have been requested for this client yet.
        </p>
      ) : (
        <ul className="space-y-3">
          {rows.map((row) => {
            const status = normalizeStatus(row.status);
            return (
              <li
                key={row.requestId}
                className="rounded-xl border border-zinc-800 bg-zinc-950/50 px-4 py-3.5"
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <p className="text-sm font-semibold text-white">
                      {row.department || 'Creative'}
                    </p>
                    <p className="mt-0.5 text-xs text-zinc-400">
                      Assigned to{' '}
                      <span className="font-semibold text-zinc-200">
                        {row.assignedToName || 'Specialist'}
                      </span>
                      {row.createdByName
                        ? ` · requested by ${row.createdByName}`
                        : ''}
                      {row.createdAt
                        ? ` · ${formatPktShort(row.createdAt)} PKT`
                        : ''}
                    </p>
                  </div>
                  <span
                    className={`inline-flex rounded-full px-2.5 py-0.5 text-[11px] font-bold ring-1 ${statusBadgeClass(
                      status
                    )}`}
                  >
                    {status}
                  </span>
                </div>

                <div className="mt-3 space-y-2.5">
                  <div>
                    <p className="text-[11px] font-medium uppercase tracking-wide text-zinc-500">
                      Instructions from SEO
                    </p>
                    <p className="mt-1 whitespace-pre-wrap text-sm text-zinc-200">
                      {row.notes || '—'}
                    </p>
                  </div>

                  <div>
                    <p className="text-[11px] font-medium uppercase tracking-wide text-zinc-500">
                      Submitted work link
                    </p>
                    {row.submissionLink ? (
                      <a
                        href={row.submissionLink}
                        target="_blank"
                        rel="noreferrer"
                        className="mt-1 inline-block break-all text-sm font-semibold text-orange-400 hover:underline"
                      >
                        {row.submissionLink}
                      </a>
                    ) : (
                      <p className="mt-1 text-sm text-zinc-500">
                        {status === 'Submitted'
                          ? 'No link provided.'
                          : 'Not submitted yet.'}
                      </p>
                    )}
                    {row.submissionNote ? (
                      <p className="mt-2 whitespace-pre-wrap text-sm text-zinc-300">
                        {row.submissionNote}
                      </p>
                    ) : null}
                  </div>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
