import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { X } from 'lucide-react';
import {
  forceAbsent,
  getGrid,
} from '../../services/attendance.service.js';
import { formatLateDuration } from '../../utils/formatLateDuration.util.js';
import {
  ADMIN_BTN_GHOST,
  ADMIN_BTN_PRIMARY,
  ADMIN_INPUT,
} from '../adminBrand.js';

const HISTORY_FILTERS = [
  { id: 'all', label: 'All' },
  { id: 'complete', label: 'Complete / On-Time' },
  { id: 'late', label: 'Late' },
  { id: 'absent', label: 'Absent' },
  { id: 'early', label: 'Early Leave' },
];

const CATEGORY_BADGE = {
  complete:
    'bg-emerald-500/15 text-emerald-300 ring-1 ring-emerald-500/35',
  late: 'bg-amber-500/15 text-amber-200 ring-1 ring-amber-500/35',
  absent: 'bg-red-500/15 text-red-300 ring-1 ring-red-500/35',
  early: 'bg-violet-500/15 text-violet-200 ring-1 ring-violet-500/40',
  weekend: 'bg-white/5 text-zinc-400 ring-1 ring-white/10',
  pending: 'bg-sky-500/15 text-sky-200 ring-1 ring-sky-500/35',
};

const formatDateTime = (value) => {
  if (!value) return '—';
  return new Date(value).toLocaleString('en-PK', {
    timeZone: 'Asia/Karachi',
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
};

const formatWorkedDuration = (workedMinutes) => {
  if (workedMinutes === null || workedMinutes === undefined) return '—';
  const hours = Math.floor(workedMinutes / 60);
  const minutes = workedMinutes % 60;
  return `${hours}h ${minutes}m`;
};

const formatShiftDay = (ymd) => {
  if (!ymd) return '—';
  const [y, m, d] = String(ymd).split('-').map(Number);
  if (!y || !m || !d) return ymd;
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString('en-GB', {
    timeZone: 'UTC',
    weekday: 'short',
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
};

/** Manual checkout before scheduled shift end (not auto checkout). */
export const isEarlyLeave = (row) => {
  if (!row?.checkOutTime || !row?.shiftEndAt) return false;
  if (row.autoCheckedOut) return false;
  if (!['present', 'late'].includes(row.status)) return false;
  const outMs = new Date(row.checkOutTime).getTime();
  const endMs = new Date(row.shiftEndAt).getTime();
  if (Number.isNaN(outMs) || Number.isNaN(endMs)) return false;
  return outMs < endMs - 2 * 60 * 1000;
};

export const categorizeAttendance = (row) => {
  if (!row) return null;
  if (row.status === 'weekend_off') {
    return { id: 'weekend', label: 'Weekend Off' };
  }
  if (row.status === 'absent' || row.status === 'auto_absent') {
    return { id: 'absent', label: 'Absent' };
  }
  if (isEarlyLeave(row)) {
    return { id: 'early', label: 'Early Leave' };
  }
  if (row.status === 'late' || row.status === 'pending_approval') {
    return {
      id: row.status === 'pending_approval' ? 'pending' : 'late',
      label:
        row.status === 'pending_approval' ? 'Pending Approval' : 'Late',
    };
  }
  if (row.status === 'present') {
    return { id: 'complete', label: 'Complete / On-Time' };
  }
  return { id: 'weekend', label: row.status || 'Unknown' };
};

const noteBlocks = (row) => {
  const notes = [];
  if (row.lateReason) {
    notes.push({ label: 'Late reason', text: row.lateReason });
  }
  if (row.forcedAbsentReason) {
    notes.push({
      label: 'Force absent reason',
      text: row.forcedAbsentReason,
    });
  }
  if (isEarlyLeave(row)) {
    notes.push({
      label: 'Early leave note',
      text: `Checked out before shift end (${formatDateTime(row.checkOutTime)} · scheduled end ${formatDateTime(row.shiftEndAt)}).`,
    });
  }
  if (row.approvalAction) {
    notes.push({
      label: 'Approval action',
      text: `Marked as ${row.approvalAction}${
        row.approvedAt ? ` on ${formatDateTime(row.approvedAt)}` : ''
      }.`,
    });
  }
  if (row.autoCheckedOut) {
    notes.push({
      label: 'System note',
      text: 'Auto-checked out after shift window.',
    });
  }
  return notes;
};

/**
 * Full-height drawer: attendance comments, late/early notes, and status logs
 * for one employee. Super Admin may Force Absent; Auditor is view-only.
 */
export default function EmployeeAttendanceHistoryDrawer({
  employee,
  from,
  to,
  readOnly = false,
  onClose,
}) {
  const queryClient = useQueryClient();
  const [historyFilter, setHistoryFilter] = useState('all');
  const [forceTargetId, setForceTargetId] = useState(null);
  const [forceReason, setForceReason] = useState('');
  const [actionError, setActionError] = useState('');

  const filters = useMemo(() => {
    const next = { userId: employee?.userId };
    if (from) next.from = from;
    if (to) next.to = to;
    return next;
  }, [employee?.userId, from, to]);

  const {
    data: records = [],
    isLoading,
    isError,
    error,
  } = useQuery({
    queryKey: ['attendanceGrid', 'employeeHistory', filters],
    queryFn: () => getGrid(filters),
    enabled: Boolean(employee?.userId),
  });

  const sorted = useMemo(
    () =>
      [...records].sort((a, b) =>
        String(b.shiftDate).localeCompare(String(a.shiftDate))
      ),
    [records]
  );

  const filtered = useMemo(() => {
    if (historyFilter === 'all') return sorted;
    return sorted.filter((row) => {
      const cat = categorizeAttendance(row);
      if (historyFilter === 'complete') return cat?.id === 'complete';
      if (historyFilter === 'late')
        return cat?.id === 'late' || cat?.id === 'pending';
      if (historyFilter === 'absent') return cat?.id === 'absent';
      if (historyFilter === 'early') return cat?.id === 'early';
      return true;
    });
  }, [sorted, historyFilter]);

  const forceAbsentMutation = useMutation({
    mutationFn: ({ id, reason }) => forceAbsent(id, reason),
    onSuccess: () => {
      setActionError('');
      setForceTargetId(null);
      setForceReason('');
      queryClient.invalidateQueries({ queryKey: ['attendanceGrid'] });
      queryClient.invalidateQueries({ queryKey: ['lateRequests'] });
    },
    onError: (err) => {
      setActionError(
        err.response?.data?.message || 'Failed to mark employee absent.'
      );
    },
  });

  if (!employee) return null;

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-black/60 backdrop-blur-sm">
      <button
        type="button"
        className="absolute inset-0 cursor-default"
        aria-label="Close attendance history"
        onClick={onClose}
      />
      <aside
        className="relative flex h-full w-full max-w-2xl flex-col border-l border-white/[0.08] bg-[#0B0C0E] shadow-2xl"
        role="dialog"
        aria-modal="true"
        aria-label="Employee Attendance History"
      >
        <header className="flex items-start justify-between gap-3 border-b border-white/[0.07] px-5 py-4">
          <div className="min-w-0">
            <p className="text-[11px] font-medium uppercase tracking-wide text-zinc-500">
              Attendance History
              {readOnly ? ' · View only' : ''}
            </p>
            <h2 className="mt-1 truncate font-display text-xl font-semibold text-white">
              {employee.fullName}
            </h2>
            <p className="mt-0.5 text-sm text-zinc-400">
              {employee.roleLabel}
              {from && to ? ` · ${from} → ${to}` : ''}
            </p>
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

        <div className="flex flex-wrap gap-2 border-b border-white/[0.06] px-5 py-3">
          {HISTORY_FILTERS.map((tab) => {
            const active = historyFilter === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setHistoryFilter(tab.id)}
                className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                  active
                    ? 'bg-gradient-to-r from-[#FF4B26] to-[#D92A06] text-white'
                    : 'border border-white/10 text-zinc-400 hover:text-white'
                }`}
              >
                {tab.label}
              </button>
            );
          })}
        </div>

        <div className="flex-1 space-y-4 overflow-y-auto px-5 py-5">
          {actionError ? (
            <p className="rounded-xl border border-red-500/30 bg-red-500/10 px-3 py-2 text-sm text-red-300">
              {actionError}
            </p>
          ) : null}

          {isLoading ? (
            <p className="py-10 text-center text-sm text-zinc-500">Loading…</p>
          ) : isError ? (
            <p className="py-10 text-center text-sm text-red-300">
              {error?.response?.data?.message ||
                'Failed to load attendance history.'}
            </p>
          ) : filtered.length === 0 ? (
            <p className="py-10 text-center text-sm text-zinc-500">
              No attendance logs match this filter.
            </p>
          ) : (
            filtered.map((row) => {
              const cat = categorizeAttendance(row);
              const notes = noteBlocks(row);
              const canForce =
                !readOnly && row.status !== 'weekend_off';
              const prompting = forceTargetId === row._id;
              const busy =
                forceAbsentMutation.isPending &&
                forceAbsentMutation.variables?.id === row._id;
              const lateLabel =
                row.lateMinutes != null &&
                (row.status === 'late' ||
                  row.status === 'pending_approval' ||
                  row.approvalAction === 'late')
                  ? formatLateDuration(row.lateMinutes)
                  : null;

              return (
                <article
                  key={row._id}
                  className="space-y-3 rounded-2xl border border-white/[0.07] bg-[#131518]/90 p-4"
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <p className="font-display text-sm font-semibold text-white">
                        {formatShiftDay(row.shiftDate)}
                      </p>
                      <p className="mt-0.5 text-xs text-zinc-500">
                        {row.shiftDate}
                      </p>
                    </div>
                    {cat ? (
                      <span
                        className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-semibold ${
                          CATEGORY_BADGE[cat.id] || CATEGORY_BADGE.weekend
                        }`}
                      >
                        {cat.label}
                      </span>
                    ) : null}
                  </div>

                  <dl className="grid gap-2 text-sm sm:grid-cols-2">
                    <div className="rounded-xl border border-white/[0.05] bg-black/20 px-3 py-2">
                      <dt className="text-[11px] uppercase tracking-wide text-zinc-500">
                        Check-In
                      </dt>
                      <dd className="mt-0.5 text-zinc-200">
                        {formatDateTime(row.checkInTime)}
                      </dd>
                    </div>
                    <div className="rounded-xl border border-white/[0.05] bg-black/20 px-3 py-2">
                      <dt className="text-[11px] uppercase tracking-wide text-zinc-500">
                        Check-Out
                      </dt>
                      <dd className="mt-0.5 text-zinc-200">
                        {formatDateTime(row.checkOutTime)}
                      </dd>
                    </div>
                    <div className="rounded-xl border border-white/[0.05] bg-black/20 px-3 py-2">
                      <dt className="text-[11px] uppercase tracking-wide text-zinc-500">
                        Worked
                      </dt>
                      <dd className="mt-0.5 text-zinc-200">
                        {formatWorkedDuration(row.workedMinutes)}
                      </dd>
                    </div>
                    <div className="rounded-xl border border-white/[0.05] bg-black/20 px-3 py-2">
                      <dt className="text-[11px] uppercase tracking-wide text-zinc-500">
                        Late By
                      </dt>
                      <dd className="mt-0.5 text-zinc-200">
                        {lateLabel || '—'}
                      </dd>
                    </div>
                  </dl>

                  {notes.length ? (
                    <div className="space-y-2">
                      <p className="text-[11px] font-medium uppercase tracking-wide text-zinc-500">
                        Comments & notes
                      </p>
                      {notes.map((note) => (
                        <div
                          key={`${row._id}-${note.label}`}
                          className="rounded-xl border border-white/[0.06] bg-black/25 px-3 py-2"
                        >
                          <p className="text-xs font-medium text-zinc-400">
                            {note.label}
                          </p>
                          <p className="mt-1 whitespace-pre-wrap text-sm text-zinc-200">
                            {note.text}
                          </p>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <p className="text-xs text-zinc-500">
                      No comments or reasons logged for this shift.
                    </p>
                  )}

                  {canForce ? (
                    <div className="border-t border-white/[0.06] pt-3">
                      {prompting ? (
                        <div className="flex flex-col gap-2">
                          <input
                            type="text"
                            value={forceReason}
                            onChange={(e) => setForceReason(e.target.value)}
                            placeholder="Reason (optional)"
                            maxLength={300}
                            className={ADMIN_INPUT}
                          />
                          <div className="flex flex-wrap gap-2">
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() =>
                                forceAbsentMutation.mutate({
                                  id: row._id,
                                  reason: forceReason.trim() || undefined,
                                })
                              }
                              className="rounded-xl bg-red-700 px-3 py-1.5 text-xs font-semibold text-white shadow-lg shadow-red-950/40 transition hover:brightness-110 disabled:opacity-60"
                            >
                              {busy ? 'Saving…' : 'Confirm Absent'}
                            </button>
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => {
                                setForceTargetId(null);
                                setForceReason('');
                              }}
                              className={ADMIN_BTN_GHOST}
                            >
                              Cancel
                            </button>
                          </div>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => {
                            setActionError('');
                            setForceTargetId(row._id);
                            setForceReason('');
                          }}
                          className="rounded-xl border border-red-500/40 px-3 py-1.5 text-xs font-semibold text-red-300 transition hover:bg-red-500/10"
                        >
                          Force Absent
                        </button>
                      )}
                    </div>
                  ) : null}
                </article>
              );
            })
          )}
        </div>

        <footer className="border-t border-white/[0.07] px-5 py-3">
          <button type="button" onClick={onClose} className={ADMIN_BTN_PRIMARY}>
            Close
          </button>
        </footer>
      </aside>
    </div>
  );
}
