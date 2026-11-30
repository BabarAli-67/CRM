import { useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  createCreativeRequest,
  getCreativeTeam,
  updateCreativeRequestStatus,
} from '../../services/handover.service.js';
import { getSocket } from '../../utils/socketClient.util.js';

const DEPARTMENTS = [
  'Content Writer',
  'Graphic Designer',
  'Social Media Manager',
];

const fieldClass =
  'w-full rounded-lg border border-zinc-700 bg-zinc-950/60 px-3 py-2 text-sm text-white outline-none focus:border-[#F25E26]/50 focus:ring-2 focus:ring-[#F25E26]/20';

/**
 * SEO Expert — Request Creative / Content form (department + notes + Drive link).
 * Content Writer requests auto-attach the client's existing keywords server-side.
 */
export default function SeoCreativeRequestButton({ lead, onSubmitted }) {
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const [department, setDepartment] = useState('');
  const [assignToUserId, setAssignToUserId] = useState('');
  const [notes, setNotes] = useState('');
  const [driveFolderLink, setDriveFolderLink] = useState('');
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');

  const { data: members = [] } = useQuery({
    queryKey: ['creativeTeam'],
    queryFn: getCreativeTeam,
    enabled: open,
    staleTime: 60_000,
  });

  const filteredMembers = useMemo(
    () =>
      department
        ? members.filter((m) => String(m.jd || '') === department)
        : [],
    [members, department]
  );

  const keywordCount = Array.isArray(lead?.handover?.portfolioKeywords)
    ? lead.handover.portfolioKeywords.filter((k) => String(k?.text || '').trim())
        .length
    : 0;

  useEffect(() => {
    if (!open) return undefined;
    const onKey = (e) => {
      if (e.key === 'Escape') setOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);

  useEffect(() => {
    setAssignToUserId('');
  }, [department]);

  const mutation = useMutation({
    mutationFn: () =>
      createCreativeRequest(lead._id, {
        department,
        assignToUserId,
        notes: notes.trim(),
        driveFolderLink: driveFolderLink.trim(),
      }),
    onSuccess: (data) => {
      setError('');
      setMessage('Request sent.');
      setNotes('');
      setDriveFolderLink('');
      setDepartment('');
      setAssignToUserId('');
      queryClient.invalidateQueries({ queryKey: ['myProjects'] });
      queryClient.invalidateQueries({ queryKey: ['myPriorityProjects'] });
      queryClient.invalidateQueries({
        queryKey: ['lead', lead._id, 'tech-portfolio'],
      });
      onSubmitted?.(data?.lead || data);
      window.setTimeout(() => {
        setOpen(false);
        setMessage('');
      }, 700);
    },
    onError: (err) => {
      setMessage('');
      setError(err?.response?.data?.message || 'Failed to send request.');
    },
  });

  const canSubmit =
    department &&
    assignToUserId &&
    notes.trim() &&
    !mutation.isPending;

  return (
    <>
      <button
        type="button"
        onClick={() => {
          setError('');
          setMessage('');
          setOpen(true);
        }}
        className="rounded-lg border border-[#F25E26]/40 bg-[#F25E26]/10 px-3 py-1.5 text-xs font-semibold text-[#F25E26] transition hover:bg-[#F25E26]/20"
      >
        Request Creative / Content
      </button>

      {open ? (
        <div
          className="fixed inset-0 z-[80] flex items-center justify-center bg-black/60 p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="seo-creative-request-title"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) setOpen(false);
          }}
        >
          <div className="w-full max-w-lg rounded-2xl border border-zinc-700 bg-[#111111] p-5 shadow-2xl">
            <h2
              id="seo-creative-request-title"
              className="font-display text-lg font-semibold text-white"
            >
              Request Creative / Content
            </h2>
            <p className="mt-1 text-xs text-zinc-500">
              {lead?.businessName || 'Client'} · notify the selected specialist
            </p>

            <div className="mt-4 space-y-3">
              <label className="block space-y-1 text-xs font-medium text-zinc-400">
                <span>Department</span>
                <select
                  value={department}
                  onChange={(e) => setDepartment(e.target.value)}
                  className={fieldClass}
                >
                  <option value="">Select department…</option>
                  {DEPARTMENTS.map((jd) => (
                    <option key={jd} value={jd}>
                      {jd}
                    </option>
                  ))}
                </select>
              </label>

              <label className="block space-y-1 text-xs font-medium text-zinc-400">
                <span>Team member</span>
                <select
                  value={assignToUserId}
                  onChange={(e) => setAssignToUserId(e.target.value)}
                  disabled={!department}
                  className={fieldClass}
                >
                  <option value="">
                    {department ? 'Select member…' : 'Choose department first'}
                  </option>
                  {filteredMembers.map((m) => (
                    <option key={m._id} value={m._id}>
                      {m.fullName || m.username}
                    </option>
                  ))}
                </select>
              </label>

              <label className="block space-y-1 text-xs font-medium text-zinc-400">
                <span>Instructions / notes</span>
                <textarea
                  rows={4}
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="What do you need from this specialist?"
                  className={fieldClass}
                />
              </label>

              <label className="block space-y-1 text-xs font-medium text-zinc-400">
                <span>Google Drive Folder Link</span>
                <input
                  type="url"
                  value={driveFolderLink}
                  onChange={(e) => setDriveFolderLink(e.target.value)}
                  placeholder="https://drive.google.com/…"
                  className={fieldClass}
                />
              </label>

              {department === 'Content Writer' ? (
                <p className="rounded-lg border border-sky-500/30 bg-sky-500/10 px-3 py-2 text-xs text-sky-200">
                  This client&apos;s keywords ({keywordCount}) will be attached
                  automatically for the Content Writer.
                </p>
              ) : null}

              {message ? (
                <p className="text-sm text-emerald-300" role="status">
                  {message}
                </p>
              ) : null}
              {error ? (
                <p className="text-sm text-red-400" role="alert">
                  {error}
                </p>
              ) : null}
            </div>

            <div className="mt-5 flex flex-wrap justify-end gap-2">
              <button
                type="button"
                onClick={() => setOpen(false)}
                className="rounded-lg border border-zinc-700 px-3.5 py-2 text-xs font-semibold text-zinc-300 hover:bg-zinc-800"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={!canSubmit}
                onClick={() => mutation.mutate()}
                className="rounded-lg bg-[#F25E26] px-3.5 py-2 text-xs font-semibold text-white hover:brightness-110 disabled:opacity-50"
              >
                {mutation.isPending ? 'Sending…' : 'Send Request'}
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </>
  );
}

const CREATIVE_STATUS_OPTIONS = ['Pending', 'In Progress', 'Submitted'];

const normalizeCreativeStatus = (raw) => {
  const value = String(raw || '').trim();
  if (value === 'open') return 'Pending';
  if (value === 'done') return 'Submitted';
  if (CREATIVE_STATUS_OPTIONS.includes(value)) return value;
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

const formatPktShort = (value) => {
  if (!value) return '';
  return new Date(value).toLocaleString('en-PK', {
    timeZone: 'Asia/Karachi',
    day: '2-digit',
    month: 'short',
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  });
};

/**
 * SEO Expert project detail — live list of Creative / Content tasks sent for this client.
 */
export function SeoCreativeRequestsList({ lead, onLeadUpdated }) {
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
        queryKey: ['lead', lead._id, 'tech-portfolio'],
      });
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
            Tasks sent to Creative / Content
          </h2>
          <p className="mt-0.5 text-xs text-zinc-500">
            Content Writer · Graphic Designer · Social Media Manager · live
            updates
          </p>
        </div>
        <span className="rounded-full bg-zinc-800 px-2.5 py-0.5 text-[11px] font-semibold text-zinc-300 ring-1 ring-zinc-600">
          {rows.length} request{rows.length === 1 ? '' : 's'}
        </span>
      </div>

      {rows.length === 0 ? (
        <p className="py-6 text-center text-sm text-zinc-500">
          No creative / content requests sent for this client yet.
        </p>
      ) : (
        <ul className="space-y-3">
          {rows.map((row) => {
            const status = normalizeCreativeStatus(row.status);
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
                      Sent to{' '}
                      <span className="font-semibold text-zinc-200">
                        {row.assignedToName || 'Specialist'}
                      </span>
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

                <div className="mt-3 space-y-2">
                  <div>
                    <p className="text-[11px] font-medium uppercase tracking-wide text-zinc-500">
                      Instructions
                    </p>
                    <p className="mt-1 whitespace-pre-wrap text-sm text-zinc-200">
                      {row.notes || '—'}
                    </p>
                  </div>

                  <div>
                    <p className="text-[11px] font-medium uppercase tracking-wide text-zinc-500">
                      Google Drive Folder
                    </p>
                    {row.driveFolderLink ? (
                      <a
                        href={row.driveFolderLink}
                        target="_blank"
                        rel="noreferrer"
                        className="mt-1 inline-block break-all text-sm font-semibold text-orange-400 hover:underline"
                      >
                        {row.driveFolderLink}
                      </a>
                    ) : (
                      <p className="mt-1 text-sm text-zinc-500">—</p>
                    )}
                  </div>

                  {Array.isArray(row.keywords) && row.keywords.length > 0 ? (
                    <div>
                      <p className="text-[11px] font-medium uppercase tracking-wide text-zinc-500">
                        Attached keywords ({row.keywords.length})
                      </p>
                      <ul className="mt-1.5 flex flex-wrap gap-1.5">
                        {row.keywords.map((k, idx) => (
                          <li
                            key={k.keywordId || `${k.text}-${idx}`}
                            className="rounded-full bg-zinc-800 px-2 py-0.5 text-[11px] text-zinc-300"
                          >
                            {k.text}
                          </li>
                        ))}
                      </ul>
                    </div>
                  ) : null}

                  {row.submissionLink || status === 'Submitted' ? (
                    <div className="rounded-lg border border-emerald-500/25 bg-emerald-500/5 px-3 py-2.5">
                      <p className="text-[11px] font-medium uppercase tracking-wide text-emerald-400/80">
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
                        <p className="mt-1 text-sm text-zinc-500">—</p>
                      )}
                      {row.submissionNote ? (
                        <p className="mt-2 whitespace-pre-wrap text-sm text-zinc-300">
                          {row.submissionNote}
                        </p>
                      ) : null}
                    </div>
                  ) : null}
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

/**
 * Assignee view of creative requests (with Start Work / Submit Work).
 */
export function CreativeRequestsPanel({ lead, viewerUserId, onLeadUpdated }) {
  const queryClient = useQueryClient();
  const uid = String(viewerUserId || '');
  const rows = Array.isArray(lead?.handover?.creativeRequests)
    ? [...lead.handover.creativeRequests].sort(
        (a, b) =>
          new Date(b.createdAt || 0).getTime() -
          new Date(a.createdAt || 0).getTime()
      )
    : [];

  const mutation = useMutation({
    mutationFn: ({ requestId, status, submissionLink, submissionNote }) =>
      updateCreativeRequestStatus(lead._id, requestId, status, {
        submissionLink,
        submissionNote,
      }),
    onSuccess: (updatedLead) => {
      onLeadUpdated?.(updatedLead);
      queryClient.invalidateQueries({
        queryKey: ['lead', lead._id, 'tech-portfolio'],
      });
      queryClient.invalidateQueries({ queryKey: ['myProjects'] });
      queryClient.invalidateQueries({ queryKey: ['myCreativeRequests'] });
    },
  });

  useEffect(() => {
    if (!lead?._id) return undefined;
    const socket = getSocket();
    const refresh = (payload) => {
      if (payload?.leadId && String(payload.leadId) !== String(lead._id)) {
        return;
      }
      queryClient.invalidateQueries({
        queryKey: ['lead', lead._id, 'tech-portfolio'],
      });
    };
    socket.on('tech:project-sync', refresh);
    socket.on('tech:creative-request', refresh);
    return () => {
      socket.off('tech:project-sync', refresh);
      socket.off('tech:creative-request', refresh);
    };
  }, [lead?._id, queryClient]);

  if (!rows.length) return null;

  return (
    <div className="rounded-2xl border border-zinc-800/80 bg-zinc-900/50 px-5 py-4 shadow-xl">
      <h2 className="font-display text-base font-semibold text-white">
        Creative / Content Requests
      </h2>
      <ul className="mt-3 space-y-3">
        {rows.map((row) => {
          const mine =
            uid &&
            String(row.assignedToUserId?._id || row.assignedToUserId) === uid;
          const status = normalizeCreativeStatus(row.status);
          return (
            <li
              key={row.requestId}
              className={`rounded-xl border px-3.5 py-3 ${
                mine
                  ? 'border-[#F25E26]/35 bg-[#F25E26]/5'
                  : 'border-zinc-800 bg-zinc-950/40'
              }`}
            >
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-sm font-semibold text-white">
                  {row.department}
                </span>
                <span className="text-xs text-zinc-500">
                  → {row.assignedToName || 'Specialist'}
                </span>
                <span
                  className={`inline-flex rounded-full px-2 py-0.5 text-[10px] font-bold ring-1 ${statusBadgeClass(
                    status
                  )}`}
                >
                  {status}
                </span>
                {mine ? (
                  <span className="rounded-full bg-[#F25E26]/15 px-2 py-0.5 text-[10px] font-bold text-[#F25E26]">
                    Assigned to you
                  </span>
                ) : null}
              </div>
              <p className="mt-2 whitespace-pre-wrap text-sm text-zinc-300">
                {row.notes}
              </p>
              {row.driveFolderLink ? (
                <a
                  href={row.driveFolderLink}
                  target="_blank"
                  rel="noreferrer"
                  className="mt-2 inline-block text-xs font-semibold text-orange-400 hover:underline"
                >
                  Open Drive folder
                </a>
              ) : null}
              {Array.isArray(row.keywords) && row.keywords.length > 0 ? (
                <div className="mt-2">
                  <p className="text-[11px] font-medium uppercase tracking-wide text-zinc-500">
                    Keywords ({row.keywords.length})
                  </p>
                  <ul className="mt-1 flex flex-wrap gap-1.5">
                    {row.keywords.map((k, idx) => (
                      <li
                        key={k.keywordId || `${k.text}-${idx}`}
                        className="rounded-full bg-zinc-800 px-2 py-0.5 text-[11px] text-zinc-300"
                      >
                        {k.text}
                      </li>
                    ))}
                  </ul>
                </div>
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
                    className="mt-1 inline-block break-all text-xs font-semibold text-orange-400 hover:underline"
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
              {mine && status === 'Pending' ? (
                <button
                  type="button"
                  disabled={mutation.isPending}
                  onClick={() =>
                    mutation.mutate({
                      requestId: row.requestId,
                      status: 'In Progress',
                    })
                  }
                  className="mt-3 rounded-lg bg-[#F25E26] px-3.5 py-1.5 text-xs font-semibold text-white transition hover:bg-[#e05520] disabled:opacity-50"
                >
                  Start Work
                </button>
              ) : null}
              {mine && status === 'In Progress' ? (
                <AssigneeSubmitForm
                  busy={
                    mutation.isPending &&
                    mutation.variables?.requestId === row.requestId
                  }
                  department={row.department}
                  onSubmit={({ submissionLink, submissionNote }) =>
                    mutation.mutate({
                      requestId: row.requestId,
                      status: 'Submitted',
                      submissionLink,
                      submissionNote,
                    })
                  }
                />
              ) : null}
              <p className="mt-2 text-[10px] text-zinc-500">
                From {row.createdByName || 'SEO Expert'}
              </p>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function AssigneeSubmitForm({ busy, department, onSubmit }) {
  const [submissionLink, setSubmissionLink] = useState('');
  const [submissionNote, setSubmissionNote] = useState('');
  const [formError, setFormError] = useState('');

  return (
    <div className="mt-3 space-y-2 rounded-lg border border-zinc-700/80 bg-zinc-950/40 p-3">
      <label className="block text-xs font-medium text-zinc-400">
        Finished work link
        <input
          type="url"
          value={submissionLink}
          onChange={(e) => {
            setSubmissionLink(e.target.value);
            setFormError('');
          }}
          placeholder={
            department === 'Content Writer'
              ? 'https://docs.google.com/...'
              : 'https://drive.google.com/...'
          }
          className={`mt-1 ${fieldClass}`}
          disabled={busy}
        />
      </label>
      <label className="block text-xs font-medium text-zinc-400">
        Short note (optional)
        <textarea
          value={submissionNote}
          onChange={(e) => setSubmissionNote(e.target.value)}
          rows={2}
          className={`mt-1 resize-y ${fieldClass}`}
          disabled={busy}
        />
      </label>
      {formError ? <p className="text-xs text-red-400">{formError}</p> : null}
      <button
        type="button"
        disabled={busy}
        onClick={() => {
          const link = submissionLink.trim();
          if (!link) {
            setFormError('Paste your finished work link before submitting.');
            return;
          }
          onSubmit({
            submissionLink: link,
            submissionNote: submissionNote.trim(),
          });
        }}
        className="rounded-lg bg-emerald-600 px-3.5 py-1.5 text-xs font-semibold text-white transition hover:bg-emerald-500 disabled:opacity-50"
      >
        {busy ? 'Submitting…' : 'Submit Work'}
      </button>
    </div>
  );
}
