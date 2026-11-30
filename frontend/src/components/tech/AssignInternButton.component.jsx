import { useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import useAuth from '../../hooks/useAuth.hook.js';
import {
  createInternTask,
  getMyInterns,
} from '../../services/handover.service.js';

const fieldClass =
  'w-full rounded-lg border border-zinc-700 bg-zinc-950/60 px-3 py-2 text-sm text-white outline-none focus:border-[#F25E26]/50 focus:ring-2 focus:ring-[#F25E26]/20';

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
 * Mentor — Assign to Intern (hidden when the specialist has no assigned interns).
 */
export default function AssignInternButton({
  lead,
  onSubmitted,
  compact = false,
}) {
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const leadId = lead?._id;
  const canMentor = user?.role === 'tech_team' && user?.jd !== 'Intern';
  const [open, setOpen] = useState(false);
  const [assignToUserId, setAssignToUserId] = useState('');
  const [notes, setNotes] = useState('');
  const [driveFolderLink, setDriveFolderLink] = useState('');
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');

  const { data: interns = [], isFetched } = useQuery({
    queryKey: ['myInterns'],
    queryFn: getMyInterns,
    enabled: canMentor,
    staleTime: 60_000,
    retry: false,
  });

  const hasInterns = canMentor && isFetched && interns.length > 0;

  useEffect(() => {
    if (!open) return undefined;
    const onKey = (e) => {
      if (e.key === 'Escape') setOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);

  const mutation = useMutation({
    mutationFn: () =>
      createInternTask(leadId, {
        assignToUserId,
        notes: notes.trim(),
        driveFolderLink: driveFolderLink.trim(),
      }),
    onSuccess: (data) => {
      setError('');
      setMessage('Assigned to intern.');
      setNotes('');
      setDriveFolderLink('');
      setAssignToUserId('');
      queryClient.invalidateQueries({ queryKey: ['myProjects'] });
      queryClient.invalidateQueries({ queryKey: ['myPriorityProjects'] });
      queryClient.invalidateQueries({ queryKey: ['myInternTasks'] });
      queryClient.invalidateQueries({
        queryKey: ['lead', leadId, 'tech-portfolio'],
      });
      onSubmitted?.(data?.lead || data);
      window.setTimeout(() => {
        setOpen(false);
        setMessage('');
      }, 700);
    },
    onError: (err) => {
      setMessage('');
      setError(err?.response?.data?.message || 'Failed to assign intern.');
    },
  });

  const canSubmit =
    assignToUserId && notes.trim() && !mutation.isPending && leadId;

  if (!hasInterns) return null;

  return (
    <>
      <button
        type="button"
        onClick={() => {
          setOpen(true);
          setError('');
          setMessage('');
        }}
        className={
          compact
            ? 'inline-flex items-center rounded-lg border border-violet-500/40 bg-violet-500/10 px-3 py-1.5 text-xs font-semibold text-violet-300 transition hover:bg-violet-500/20'
            : 'inline-flex items-center gap-2 rounded-lg border border-violet-500/40 bg-violet-500/10 px-4 py-2 text-sm font-medium text-violet-200 transition hover:bg-violet-500/20'
        }
      >
        Assign to Intern
      </button>

      {open ? (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="assign-intern-title"
          onClick={(e) => {
            if (e.target === e.currentTarget) setOpen(false);
          }}
        >
          <div className="w-full max-w-md rounded-2xl border border-zinc-700 bg-zinc-900 p-5 shadow-2xl">
            <h3
              id="assign-intern-title"
              className="font-display text-lg font-semibold text-white"
            >
              Assign to Intern
            </h3>
            <p className="mt-1 text-xs text-zinc-500">
              {lead?.businessName || 'Client'} · pick an intern, add
              instructions, optional Drive/Docs link
            </p>

            <div className="mt-4 space-y-3">
              <label className="block text-xs font-medium text-zinc-400">
                Intern
                <select
                  value={assignToUserId}
                  onChange={(e) => setAssignToUserId(e.target.value)}
                  className={`mt-1 ${fieldClass}`}
                >
                  <option value="">Select intern…</option>
                  {interns.map((intern) => (
                    <option key={intern._id} value={intern._id}>
                      {intern.fullName || intern.username || 'Intern'}
                    </option>
                  ))}
                </select>
              </label>

              <label className="block text-xs font-medium text-zinc-400">
                Task instructions
                <textarea
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  rows={4}
                  placeholder="What should the intern do?"
                  className={`mt-1 resize-y ${fieldClass}`}
                />
              </label>

              <label className="block text-xs font-medium text-zinc-400">
                Google Drive / Docs link (optional)
                <input
                  type="url"
                  value={driveFolderLink}
                  onChange={(e) => setDriveFolderLink(e.target.value)}
                  placeholder="https://drive.google.com/… or https://docs.google.com/…"
                  className={`mt-1 ${fieldClass}`}
                />
              </label>
            </div>

            {error ? (
              <p className="mt-3 text-xs text-red-400">{error}</p>
            ) : null}
            {message ? (
              <p className="mt-3 text-xs text-emerald-400">{message}</p>
            ) : null}

            <div className="mt-5 flex flex-wrap justify-end gap-2">
              <button
                type="button"
                onClick={() => setOpen(false)}
                className="rounded-lg border border-zinc-600 px-3.5 py-2 text-sm font-medium text-zinc-300 hover:bg-zinc-800"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={!canSubmit}
                onClick={() => mutation.mutate()}
                className="rounded-lg bg-[#F25E26] px-3.5 py-2 text-sm font-semibold text-white transition hover:bg-[#e05520] disabled:opacity-50"
              >
                {mutation.isPending ? 'Assigning…' : 'Assign task'}
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </>
  );
}

/**
 * Mentor view of intern tasks they created on this lead (incl. submitted links).
 */
export function MentorInternTasksPanel({ lead, viewerUserId }) {
  const uid = String(viewerUserId || '');
  const rows = useMemo(() => {
    const all = Array.isArray(lead?.handover?.internTasks)
      ? lead.handover.internTasks
      : [];
    return [...all]
      .filter((row) => {
        if (!uid) return true;
        return String(row.createdBy?._id || row.createdBy) === uid;
      })
      .sort(
        (a, b) =>
          new Date(b.createdAt || 0).getTime() -
          new Date(a.createdAt || 0).getTime()
      );
  }, [lead?.handover?.internTasks, uid]);

  if (!rows.length) return null;

  return (
    <div className="rounded-2xl border border-zinc-800/80 bg-zinc-900/50 px-5 py-4 shadow-xl">
      <h2 className="font-display text-base font-semibold text-white">
        Tasks assigned to Interns
      </h2>
      <ul className="mt-3 space-y-3">
        {rows.map((row) => {
          const status = row.status || 'Pending';
          return (
            <li
              key={row.taskId}
              className="rounded-xl border border-zinc-800 bg-zinc-950/50 px-4 py-3"
            >
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <p className="text-sm font-semibold text-white">
                    {row.assignedToName || 'Intern'}
                  </p>
                  <p className="mt-0.5 text-xs text-zinc-500">
                    Intern task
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
              <p className="mt-2 whitespace-pre-wrap text-sm text-zinc-300">
                {row.notes || '—'}
              </p>
              {row.driveFolderLink ? (
                <a
                  href={row.driveFolderLink}
                  target="_blank"
                  rel="noreferrer"
                  className="mt-2 inline-block break-all text-xs font-semibold text-orange-400 hover:underline"
                >
                  {row.driveFolderLink}
                </a>
              ) : null}
              {row.submissionLink ? (
                <div className="mt-2 rounded-lg border border-emerald-500/25 bg-emerald-500/5 px-3 py-2">
                  <p className="text-[11px] font-medium uppercase tracking-wide text-emerald-400/80">
                    Submitted work link
                  </p>
                  <a
                    href={row.submissionLink}
                    target="_blank"
                    rel="noreferrer"
                    className="mt-1 inline-block break-all text-sm font-semibold text-orange-400 hover:underline"
                  >
                    {row.submissionLink}
                  </a>
                  {row.submissionNote ? (
                    <p className="mt-1.5 whitespace-pre-wrap text-xs text-zinc-300">
                      {row.submissionNote}
                    </p>
                  ) : null}
                </div>
              ) : null}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

/**
 * Compact intern-task badges on mentor project cards.
 */
export function MentorInternTaskBadges({ lead, viewerUserId }) {
  const uid = String(viewerUserId || '');
  const rows = Array.isArray(lead?.handover?.internTasks)
    ? lead.handover.internTasks.filter((row) =>
        uid ? String(row.createdBy?._id || row.createdBy) === uid : true
      )
    : [];
  if (!rows.length) return null;

  return (
    <div className="mt-2 flex flex-wrap gap-1.5">
      {rows.map((row) => {
        const status = row.status || 'Pending';
        return (
          <span
            key={row.taskId}
            className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-[11px] font-semibold ring-1 ${statusBadgeClass(
              status
            )}`}
            title={row.notes || ''}
          >
            Intern · {row.assignedToName || 'Intern'}: {status}
          </span>
        );
      })}
    </div>
  );
}
