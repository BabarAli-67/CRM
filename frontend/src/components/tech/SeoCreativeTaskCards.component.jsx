import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import AssignInternButton from './AssignInternButton.component.jsx';
import ProjectNumberBadge from './ProjectNumberBadge.jsx';
import {
  getMyCreativeRequests,
  updateCreativeRequestStatus,
} from '../../services/handover.service.js';
import { getSocket } from '../../utils/socketClient.util.js';
import { techTeamClientPath } from '../../utils/techDetailNav.util.js';

const CREATIVE_JDS = new Set([
  'Content Writer',
  'Graphic Designer',
  'Social Media Manager',
]);

const statusBadgeClass = (status) => {
  if (status === 'Submitted') {
    return 'bg-emerald-500/15 text-emerald-300 ring-emerald-500/35';
  }
  if (status === 'In Progress') {
    return 'bg-amber-500/15 text-amber-300 ring-amber-500/35';
  }
  return 'bg-sky-500/15 text-sky-300 ring-sky-500/35';
};

const fieldClass =
  'w-full rounded-lg border border-zinc-700 bg-zinc-950/60 px-3 py-2 text-sm text-white outline-none focus:border-[#F25E26]/50 focus:ring-2 focus:ring-[#F25E26]/20';

const linkPlaceholder = (department) => {
  if (department === 'Content Writer') {
    return 'https://docs.google.com/...';
  }
  return 'https://drive.google.com/...';
};

function CreativeTaskActions({ task, mutation }) {
  const [submissionLink, setSubmissionLink] = useState(
    task.submissionLink || ''
  );
  const [submissionNote, setSubmissionNote] = useState(
    task.submissionNote || ''
  );
  const [formError, setFormError] = useState('');
  const status = task.status || 'Pending';

  useEffect(() => {
    setSubmissionLink(task.submissionLink || '');
    setSubmissionNote(task.submissionNote || '');
    setFormError('');
  }, [task.requestId, task.submissionLink, task.submissionNote, task.status]);

  const busy =
    mutation.isPending &&
    mutation.variables?.requestId === task.requestId;

  if (status === 'Submitted') {
    return (
      <div className="rounded-lg border border-emerald-500/25 bg-emerald-500/5 px-3 py-3">
        <p className="text-[11px] font-medium uppercase tracking-wide text-emerald-400/80">
          Submitted work link
        </p>
        {task.submissionLink ? (
          <a
            href={task.submissionLink}
            target="_blank"
            rel="noreferrer"
            className="mt-1 inline-block break-all text-sm font-semibold text-orange-400 hover:underline"
          >
            {task.submissionLink}
          </a>
        ) : (
          <p className="mt-1 text-sm text-zinc-500">—</p>
        )}
        {task.submissionNote ? (
          <p className="mt-2 whitespace-pre-wrap text-sm text-zinc-300">
            {task.submissionNote}
          </p>
        ) : null}
      </div>
    );
  }

  if (status === 'Pending') {
    return (
      <button
        type="button"
        disabled={busy}
        onClick={() =>
          mutation.mutate({
            leadId: task.leadId,
            requestId: task.requestId,
            status: 'In Progress',
          })
        }
        className="rounded-lg bg-[#F25E26] px-4 py-2 text-sm font-semibold text-white transition hover:bg-[#e05520] disabled:opacity-50"
      >
        {busy ? 'Starting…' : 'Start Work'}
      </button>
    );
  }

  return (
    <div className="space-y-3 rounded-lg border border-zinc-700/80 bg-zinc-950/40 p-3">
      <div>
        <label className="block text-xs font-medium text-zinc-400">
          Finished work link
          <input
            type="url"
            value={submissionLink}
            onChange={(e) => {
              setSubmissionLink(e.target.value);
              setFormError('');
            }}
            placeholder={linkPlaceholder(task.department)}
            className={`mt-1 ${fieldClass}`}
            disabled={busy}
          />
        </label>
        <p className="mt-1 text-[11px] text-zinc-500">
          Google Docs for content · Drive link for graphics / social posts
        </p>
      </div>
      <label className="block text-xs font-medium text-zinc-400">
        Short note (optional)
        <textarea
          value={submissionNote}
          onChange={(e) => setSubmissionNote(e.target.value)}
          rows={2}
          placeholder="Anything the SEO Expert should know…"
          className={`mt-1 resize-y ${fieldClass}`}
          disabled={busy}
        />
      </label>
      {formError ? (
        <p className="text-xs text-red-400">{formError}</p>
      ) : null}
      <button
        type="button"
        disabled={busy}
        onClick={() => {
          const link = submissionLink.trim();
          if (!link) {
            setFormError('Paste your finished work link before submitting.');
            return;
          }
          mutation.mutate({
            leadId: task.leadId,
            requestId: task.requestId,
            status: 'Submitted',
            submissionLink: link,
            submissionNote: submissionNote.trim(),
          });
        }}
        className="rounded-lg bg-emerald-600 px-4 py-2 text-sm font-semibold text-white transition hover:bg-emerald-500 disabled:opacity-50"
      >
        {busy ? 'Submitting…' : 'Submit Work'}
      </button>
    </div>
  );
}

/**
 * My Projects cards for Content Writer / Graphic Designer / Social Media Manager.
 * Privacy: business name + SEO instructions + keywords + Drive link only.
 */
export default function SeoCreativeTaskCards({
  workspaceJd,
  view = 'active',
}) {
  const queryClient = useQueryClient();
  const enabled = CREATIVE_JDS.has(workspaceJd);

  const { data: tasks = [], isLoading, isError, error } = useQuery({
    queryKey: ['myCreativeRequests'],
    queryFn: getMyCreativeRequests,
    enabled,
    refetchInterval: 15_000,
  });

  useEffect(() => {
    if (!enabled) return undefined;
    const socket = getSocket();
    const refresh = () => {
      queryClient.invalidateQueries({ queryKey: ['myCreativeRequests'] });
      queryClient.invalidateQueries({ queryKey: ['myProjects'] });
    };
    socket.on('tech:creative-request', refresh);
    socket.on('tech:project-sync', refresh);
    return () => {
      socket.off('tech:creative-request', refresh);
      socket.off('tech:project-sync', refresh);
    };
  }, [enabled, queryClient]);

  const mutation = useMutation({
    mutationFn: ({
      leadId,
      requestId,
      status,
      submissionLink,
      submissionNote,
    }) =>
      updateCreativeRequestStatus(leadId, requestId, status, {
        submissionLink,
        submissionNote,
      }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['myCreativeRequests'] });
      queryClient.invalidateQueries({ queryKey: ['myProjects'] });
    },
  });

  if (!enabled) return null;

  const visible = tasks.filter((task) => {
    const status = task.status || 'Pending';
    if (view === 'completed') return status === 'Submitted';
    return status !== 'Submitted';
  });

  return (
    <div className="mb-6 space-y-4">
      <div>
        <h3 className="font-display text-base font-semibold text-white">
          Requests from SEO
        </h3>
        <p className="mt-0.5 text-xs text-zinc-500">
          Work briefs only · no billing, phones, or emails
        </p>
      </div>

      {isLoading ? (
        <p className="py-8 text-center text-sm text-zinc-500">Loading…</p>
      ) : isError ? (
        <p className="py-8 text-center text-sm text-red-400">
          {error?.response?.data?.message || 'Failed to load SEO requests.'}
        </p>
      ) : visible.length === 0 ? (
        <p className="rounded-xl border border-zinc-800/60 bg-zinc-950/40 px-4 py-8 text-center text-sm text-zinc-500">
          {view === 'completed'
            ? 'No submitted SEO requests yet.'
            : 'No open SEO requests assigned to you yet.'}
        </p>
      ) : (
        <ul className="space-y-4">
          {visible.map((task) => {
            const status = task.status || 'Pending';
            const showKeywords =
              workspaceJd === 'Content Writer' ||
              (Array.isArray(task.keywords) && task.keywords.length > 0);
            return (
              <li
                key={`${task.leadId}-${task.requestId}`}
                className="rounded-xl border border-zinc-800/60 bg-zinc-900/40 p-5"
              >
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      {task.projectNumber ? (
                        <ProjectNumberBadge
                          lead={{
                            handover: { projectNumber: task.projectNumber },
                          }}
                          size="lg"
                        />
                      ) : null}
                      <Link
                        to={techTeamClientPath(task.leadId, {
                          from:
                            view === 'completed' ? 'completed' : 'projects',
                        })}
                        className="font-display text-lg font-semibold text-white underline-offset-2 transition hover:text-orange-300 hover:underline"
                      >
                        {task.businessName || '—'}
                      </Link>
                      <span className="rounded-full bg-zinc-800 px-2.5 py-0.5 text-[11px] font-semibold text-zinc-300 ring-1 ring-zinc-600">
                        {task.department || workspaceJd}
                      </span>
                      <span
                        className={`inline-flex rounded-full px-2.5 py-0.5 text-[11px] font-bold ring-1 ${statusBadgeClass(
                          status
                        )}`}
                      >
                        {status}
                      </span>
                    </div>
                    <p className="mt-1 text-xs text-zinc-500">
                      From {task.createdByName || 'SEO Expert'}
                    </p>
                  </div>
                </div>

                <div className="mt-4 space-y-3">
                  <div>
                    <p className="text-[11px] font-medium uppercase tracking-wide text-zinc-500">
                      Instructions from SEO
                    </p>
                    <p className="mt-1 whitespace-pre-wrap text-sm text-zinc-200">
                      {task.notes || '—'}
                    </p>
                  </div>

                  {showKeywords ? (
                    <div>
                      <p className="text-[11px] font-medium uppercase tracking-wide text-zinc-500">
                        Client keywords
                        {Array.isArray(task.keywords) && task.keywords.length
                          ? ` (${task.keywords.length})`
                          : ''}
                      </p>
                      {Array.isArray(task.keywords) && task.keywords.length ? (
                        <ul className="mt-1.5 flex flex-wrap gap-1.5">
                          {task.keywords.map((k, idx) => (
                            <li
                              key={k.keywordId || `${k.text}-${idx}`}
                              className="rounded-full bg-zinc-800 px-2.5 py-0.5 text-[11px] text-zinc-300"
                            >
                              {k.text}
                            </li>
                          ))}
                        </ul>
                      ) : (
                        <p className="mt-1 text-sm text-zinc-500">
                          No keywords attached.
                        </p>
                      )}
                    </div>
                  ) : null}

                  <div>
                    <p className="text-[11px] font-medium uppercase tracking-wide text-zinc-500">
                      Google Drive Folder Link
                    </p>
                    {task.driveFolderLink ? (
                      <a
                        href={task.driveFolderLink}
                        target="_blank"
                        rel="noreferrer"
                        className="mt-1 inline-block break-all text-sm font-semibold text-orange-400 hover:underline"
                      >
                        {task.driveFolderLink}
                      </a>
                    ) : (
                      <p className="mt-1 text-sm text-zinc-500">—</p>
                    )}
                  </div>

                  {view === 'active' ? (
                    <div className="flex flex-wrap items-center gap-2">
                      <AssignInternButton
                        lead={{
                          _id: task.leadId,
                          businessName: task.businessName,
                        }}
                        compact
                      />
                    </div>
                  ) : null}

                  {view === 'active' ? (
                    <CreativeTaskActions task={task} mutation={mutation} />
                  ) : (
                    <CreativeTaskActions
                      task={{ ...task, status: 'Submitted' }}
                      mutation={mutation}
                    />
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

export { CREATIVE_JDS };
