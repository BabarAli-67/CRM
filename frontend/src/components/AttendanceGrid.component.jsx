import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { getAllUsers } from '../services/admin.service.js';
import {
  exportGridUrl,
  getGrid,
  overrideAttendanceStatus,
} from '../services/attendance.service.js';
import AdminTableScroll from './admin/AdminTableScroll.jsx';
import EmployeeAttendanceHistoryDrawer, {
  isEarlyLeave,
} from './admin/EmployeeAttendanceHistoryDrawer.jsx';
import {
  ADMIN_BTN_GHOST,
  ADMIN_BTN_PRIMARY,
  ADMIN_CARD,
  ADMIN_INPUT,
  ADMIN_ROW,
  ADMIN_THEAD,
  ROLE_PILL,
} from './adminBrand.js';

const DEPARTMENT_ROLES = ['sales_agent', 'closer', 'cst_manager', 'tech_team'];

const ROLE_LABELS = {
  sales_agent: 'Sales Agent',
  closer: 'Closer',
  cst_manager: 'CST Manager',
  tech_team: 'Tech Team Member',
};

/** Top-level department switcher: All / CST / Sales / Tech. */
const DEPT_TABS = [
  {
    id: 'all',
    label: 'All',
    roles: DEPARTMENT_ROLES,
  },
  {
    id: 'cst',
    label: 'CST',
    roles: ['cst_manager'],
  },
  {
    id: 'sales',
    label: 'Sales',
    roles: ['sales_agent', 'closer'],
  },
  {
    id: 'tech',
    label: 'Tech',
    roles: ['tech_team'],
  },
];

/** Sat=6, Sun=0 — standard off days (PKT calendar date). */
const WEEKEND_DAYS = new Set([0, 6]);

const DAY_BADGE = {
  P: 'bg-emerald-500/20 text-emerald-300 ring-1 ring-emerald-500/40',
  L: 'bg-amber-500/20 text-amber-200 ring-1 ring-amber-500/40',
  A: 'bg-red-500/20 text-red-300 ring-1 ring-red-500/40',
  E: 'bg-violet-500/20 text-violet-200 ring-1 ring-violet-500/40',
  O: 'bg-sky-500/10 text-sky-200/90 ring-1 ring-sky-500/25',
  '-': 'bg-white/[0.04] text-zinc-500 ring-1 ring-white/10',
};

const DAY_TITLE = {
  P: 'Present',
  L: 'Late',
  A: 'Absent',
  E: 'Early Leave',
  O: 'Off / Weekend',
  '-': 'Upcoming / No record',
};

const OVERRIDE_OPTIONS = [
  { value: 'present', label: 'Present (P)' },
  { value: 'late', label: 'Late (L)' },
  { value: 'absent', label: 'Absent (A)' },
];

const defaultDateRange = () => {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const lastDay = String(new Date(y, now.getMonth() + 1, 0).getDate()).padStart(
    2,
    '0'
  );
  return {
    from: `${y}-${m}-01`,
    to: `${y}-${m}-${lastDay}`,
  };
};

const pktTodayYmd = () =>
  new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Karachi' });

const addDaysYmd = (ymd, deltaDays) => {
  const [y, m, d] = ymd.split('-').map(Number);
  const utc = Date.UTC(y, m - 1, d) + deltaDays * 86_400_000;
  const dt = new Date(utc);
  return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}-${String(dt.getUTCDate()).padStart(2, '0')}`;
};

const enumerateDates = (from, to) => {
  if (!from || !to) return [];
  const start = from <= to ? from : to;
  const end = from <= to ? to : from;
  const dates = [];
  let cursor = start;
  for (let i = 0; i < 370 && cursor <= end; i += 1) {
    dates.push(cursor);
    cursor = addDaysYmd(cursor, 1);
  }
  return dates;
};

const formatDayHeader = (ymd) => {
  const [y, m, d] = ymd.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  const weekday = dt.toLocaleDateString('en-GB', {
    timeZone: 'UTC',
    weekday: 'short',
  });
  const day = dt.toLocaleDateString('en-GB', {
    timeZone: 'UTC',
    day: '2-digit',
    month: 'short',
  });
  return `${weekday} ${day}`;
};

const isWeekendYmd = (ymd) => {
  const [y, m, d] = String(ymd || '')
    .split('-')
    .map(Number);
  if (!y || !m || !d) return false;
  return WEEKEND_DAYS.has(new Date(Date.UTC(y, m - 1, d)).getUTCDay());
};

const countBucket = (row) => {
  if (!row) return null;
  if (row.status === 'weekend_off') return null;
  if (row.status === 'present') return 'present';
  if (row.status === 'late' || row.status === 'pending_approval') return 'late';
  if (row.status === 'absent' || row.status === 'auto_absent') return 'absent';
  return null;
};

const codeFromRecord = (row) => {
  if (!row) return null;
  if (row.status === 'weekend_off') return 'O';
  if (row.status === 'absent' || row.status === 'auto_absent') return 'A';
  if (isEarlyLeave(row)) return 'E';
  if (row.status === 'late' || row.status === 'pending_approval') return 'L';
  if (row.status === 'present') return 'P';
  return null;
};

const dayCodeForRecord = (row, dateYmd, todayYmd) => {
  if (dateYmd > todayYmd) return '-';

  const weekend = isWeekendYmd(dateYmd);
  const fromRecord = codeFromRecord(row);

  // Weekends default to Off; rare P/L/A/E records still render for inspection.
  if (weekend) {
    if (!row || row.status === 'weekend_off') return 'O';
    return fromRecord || 'O';
  }

  if (!row) return '-';
  return fromRecord || '-';
};

const statusFromCode = (code) => {
  if (code === 'P') return 'present';
  if (code === 'L') return 'late';
  if (code === 'A') return 'absent';
  return 'present';
};

const DayBadge = ({ code }) => (
  <span
    title={DAY_TITLE[code] || code}
    className={`inline-flex h-7 w-7 items-center justify-center rounded-md text-[11px] font-bold tabular-nums ${
      DAY_BADGE[code] || DAY_BADGE['-']
    }`}
  >
    {code}
  </span>
);

/** Sticky cell chrome — matches table surface so day columns can drag underneath. */
const stickyCell = (leftClass) =>
  `sticky z-[2] ${leftClass} bg-[#131518] shadow-[4px_0_8px_-6px_rgba(0,0,0,0.65)] group-hover:bg-[#191b1f]`;

export default function AttendanceGrid({ readOnly = false }) {
  const queryClient = useQueryClient();
  const initialRange = defaultDateRange();
  const [deptTab, setDeptTab] = useState('all');
  const [from, setFrom] = useState(initialRange.from);
  const [to, setTo] = useState(initialRange.to);
  const [historyEmployee, setHistoryEmployee] = useState(null);
  const [overrideTarget, setOverrideTarget] = useState(null);
  const [overrideStatus, setOverrideStatus] = useState('present');
  const [overrideReason, setOverrideReason] = useState('');
  const [overrideError, setOverrideError] = useState('');

  const activeTab = useMemo(
    () => DEPT_TABS.find((tab) => tab.id === deptTab) || DEPT_TABS[0],
    [deptTab]
  );

  const rolesParam = useMemo(
    () => (activeTab.id === 'all' ? '' : activeTab.roles.join(',')),
    [activeTab]
  );

  const range = useMemo(() => {
    if (!from || !to) return { from: '', to: '' };
    return from <= to ? { from, to } : { from: to, to: from };
  }, [from, to]);

  const dateColumns = useMemo(
    () => enumerateDates(range.from, range.to),
    [range.from, range.to]
  );

  const todayYmd = pktTodayYmd();

  const filters = useMemo(() => {
    const next = {};
    if (range.from) next.from = range.from;
    if (range.to) next.to = range.to;
    if (rolesParam) next.roles = rolesParam;
    return next;
  }, [range.from, range.to, rolesParam]);

  const { data: users = [] } = useQuery({
    queryKey: ['allUsers', 'department'],
    queryFn: () => getAllUsers({ status: 'approved' }),
  });

  const scopedUsers = useMemo(
    () =>
      users
        .filter(
          (user) =>
            DEPARTMENT_ROLES.includes(user.role) &&
            activeTab.roles.includes(user.role)
        )
        .sort((a, b) =>
          String(a.fullName || '').localeCompare(String(b.fullName || ''))
        ),
    [users, activeTab]
  );

  const {
    data: records = [],
    isLoading,
    isError,
    error,
  } = useQuery({
    queryKey: ['attendanceGrid', 'matrix', filters],
    queryFn: () => getGrid(filters),
    enabled: Boolean(range.from && range.to),
  });

  const matrixRows = useMemo(() => {
    const byUserDate = new Map();
    for (const row of records) {
      const id = String(row.user?._id || row.user || '');
      if (!id || !row.shiftDate) continue;
      byUserDate.set(`${id}|${row.shiftDate}`, row);
    }

    return scopedUsers.map((user, index) => {
      const id = String(user._id);
      const counts = { present: 0, late: 0, absent: 0 };
      const days = {};

      for (const dateYmd of dateColumns) {
        const row = byUserDate.get(`${id}|${dateYmd}`) || null;
        const code = dayCodeForRecord(row, dateYmd, todayYmd);
        days[dateYmd] = { code, record: row };

        // Weekend off / empty weekends never inflate Absent (or other) totals.
        const weekendIdle =
          isWeekendYmd(dateYmd) &&
          (!row || row.status === 'weekend_off' || code === 'O');
        if (weekendIdle) continue;

        const bucket = countBucket(row);
        if (bucket) counts[bucket] += 1;
      }

      return {
        userId: id,
        index: index + 1,
        fullName: user.fullName || user.username || '—',
        role: user.role,
        roleLabel: ROLE_LABELS[user.role] || user.role,
        ...counts,
        days,
      };
    });
  }, [scopedUsers, records, dateColumns, todayYmd]);

  const overrideMutation = useMutation({
    mutationFn: (payload) => overrideAttendanceStatus(payload),
    onSuccess: () => {
      setOverrideError('');
      setOverrideTarget(null);
      setOverrideReason('');
      queryClient.invalidateQueries({ queryKey: ['attendanceGrid'] });
    },
    onError: (err) => {
      setOverrideError(
        err?.response?.data?.message || 'Failed to override attendance status.'
      );
    },
  });

  const openOverride = (row, ymd, code) => {
    if (readOnly) return;
    if (!['P', 'L', 'A'].includes(code)) return;
    setOverrideError('');
    setOverrideReason('');
    setOverrideStatus(statusFromCode(code));
    setOverrideTarget({
      userId: row.userId,
      fullName: row.fullName,
      shiftDate: ymd,
      currentCode: code,
    });
  };

  const saveOverride = (e) => {
    e.preventDefault();
    if (!overrideTarget) return;
    overrideMutation.mutate({
      userId: overrideTarget.userId,
      shiftDate: overrideTarget.shiftDate,
      status: overrideStatus,
      reason: overrideReason.trim() || undefined,
    });
  };

  return (
    <div
      data-readonly={readOnly ? 'true' : 'false'}
      className="space-y-4"
    >
      <div className={`${ADMIN_CARD} space-y-4`}>
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <h3 className="font-display text-base font-semibold text-white">
              Department Attendance
            </h3>
            <p className="mt-1 text-sm text-zinc-500">
              Day-by-day matrix for CST, Sales, and Tech
              {readOnly
                ? ' · view only for Auditor'
                : ' · click P / L / A to override'}
            </p>
          </div>

          <div className="flex flex-wrap items-end gap-3">
            <label className="flex flex-col gap-1 text-xs font-medium text-zinc-400">
              From
              <input
                type="date"
                value={from}
                onChange={(e) => setFrom(e.target.value)}
                className={ADMIN_INPUT}
              />
            </label>
            <label className="flex flex-col gap-1 text-xs font-medium text-zinc-400">
              To
              <input
                type="date"
                value={to}
                onChange={(e) => setTo(e.target.value)}
                className={ADMIN_INPUT}
              />
            </label>
            <a
              href={exportGridUrl(filters)}
              download="attendance-export.csv"
              className={ADMIN_BTN_PRIMARY}
            >
              Export CSV
            </a>
          </div>
        </div>

        <div
          className="flex flex-wrap gap-2"
          role="tablist"
          aria-label="Attendance department filters"
        >
          {DEPT_TABS.map((tab) => {
            const active = deptTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setDeptTab(tab.id)}
                className={active ? ADMIN_BTN_PRIMARY : ADMIN_BTN_GHOST}
              >
                {tab.label}
              </button>
            );
          })}
        </div>

        <div className="flex flex-wrap gap-3 text-xs text-zinc-500">
          <span className="inline-flex items-center gap-1.5">
            <DayBadge code="P" /> Present
          </span>
          <span className="inline-flex items-center gap-1.5">
            <DayBadge code="L" /> Late
          </span>
          <span className="inline-flex items-center gap-1.5">
            <DayBadge code="A" /> Absent
          </span>
          <span className="inline-flex items-center gap-1.5">
            <DayBadge code="E" /> Early Leave
          </span>
          <span className="inline-flex items-center gap-1.5">
            <DayBadge code="O" /> Off / Weekend
          </span>
          <span className="inline-flex items-center gap-1.5">
            <DayBadge code="-" /> Upcoming / No record
          </span>
        </div>
      </div>

      <section className={`${ADMIN_CARD} space-y-3 !p-0 overflow-hidden`}>
        <div className="space-y-1 px-6 pt-6">
          <h3 className="font-display text-base font-semibold text-white">
            {activeTab.label} · Attendance Matrix
          </h3>
          <p className="text-sm text-zinc-500">
            Summary counts + every date from {range.from || '—'} to{' '}
            {range.to || '—'}. Click an employee name for comment history.
            Saturday &amp; Sunday show as Off by default.
          </p>
        </div>

        {isLoading ? (
          <p className="px-6 py-10 text-center text-sm text-zinc-400">
            Loading…
          </p>
        ) : isError ? (
          <p className="px-6 py-10 text-center text-sm text-red-400">
            {error?.response?.data?.message ||
              'Failed to load attendance matrix.'}
          </p>
        ) : matrixRows.length === 0 ? (
          <p className="px-6 py-10 text-center text-sm text-zinc-400">
            No employees in this department.
          </p>
        ) : (
          <AdminTableScroll className="rounded-none border-0 bg-transparent shadow-none">
            <table className="min-w-full border-separate border-spacing-0 text-left text-sm text-white">
              <thead className={ADMIN_THEAD}>
                <tr>
                  <th className={`${stickyCell('left-0')} w-10 px-3 py-3 font-medium`}>
                    #
                  </th>
                  <th
                    className={`${stickyCell('left-10')} min-w-[11rem] px-3 py-3 font-medium`}
                  >
                    Employee
                  </th>
                  <th
                    className={`${stickyCell('left-[12.5rem]')} px-3 py-3 font-medium`}
                  >
                    <span className="inline-flex min-w-[2.75rem] items-center justify-center rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-2 py-1 text-[11px] font-semibold uppercase tracking-wide text-emerald-300">
                      Present
                    </span>
                  </th>
                  <th
                    className={`${stickyCell('left-[16.75rem]')} px-3 py-3 font-medium`}
                  >
                    <span className="inline-flex min-w-[2.75rem] items-center justify-center rounded-lg border border-amber-500/30 bg-amber-500/10 px-2 py-1 text-[11px] font-semibold uppercase tracking-wide text-amber-200">
                      Late
                    </span>
                  </th>
                  <th
                    className={`${stickyCell('left-[21rem]')} px-3 py-3 font-medium`}
                  >
                    <span className="inline-flex min-w-[2.75rem] items-center justify-center rounded-lg border border-red-500/30 bg-red-500/10 px-2 py-1 text-[11px] font-semibold uppercase tracking-wide text-red-300">
                      Absent
                    </span>
                  </th>
                  {dateColumns.map((ymd) => (
                    <th
                      key={ymd}
                      className={`whitespace-nowrap px-2 py-3 text-center font-medium ${
                        isWeekendYmd(ymd) ? 'text-sky-300/80' : ''
                      }`}
                    >
                      {formatDayHeader(ymd)}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {matrixRows.map((row) => (
                  <tr key={row.userId} className={`${ADMIN_ROW} group`}>
                    <td
                      className={`${stickyCell('left-0')} w-10 px-3 py-3 tabular-nums text-zinc-500`}
                    >
                      {row.index}.
                    </td>
                    <td
                      className={`${stickyCell('left-10')} min-w-[11rem] px-3 py-3`}
                    >
                      <button
                        type="button"
                        onClick={() =>
                          setHistoryEmployee({
                            userId: row.userId,
                            fullName: row.fullName,
                            roleLabel: row.roleLabel,
                          })
                        }
                        className="text-left font-medium text-[#FF4B26] underline-offset-2 transition hover:text-white hover:underline"
                      >
                        {row.fullName}
                      </button>
                      <div className="mt-1">
                        <span className={ROLE_PILL}>{row.roleLabel}</span>
                      </div>
                    </td>
                    <td className={`${stickyCell('left-[12.5rem]')} px-3 py-3`}>
                      <span className="inline-flex min-w-[2.5rem] items-center justify-center rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-1 text-sm font-semibold tabular-nums text-emerald-300">
                        {row.present}
                      </span>
                    </td>
                    <td className={`${stickyCell('left-[16.75rem]')} px-3 py-3`}>
                      <span className="inline-flex min-w-[2.5rem] items-center justify-center rounded-lg border border-amber-500/30 bg-amber-500/10 px-2.5 py-1 text-sm font-semibold tabular-nums text-amber-200">
                        {row.late}
                      </span>
                    </td>
                    <td className={`${stickyCell('left-[21rem]')} px-3 py-3`}>
                      <span className="inline-flex min-w-[2.5rem] items-center justify-center rounded-lg border border-red-500/30 bg-red-500/10 px-2.5 py-1 text-sm font-semibold tabular-nums text-red-300">
                        {row.absent}
                      </span>
                    </td>
                    {dateColumns.map((ymd) => {
                      const code = row.days[ymd]?.code || '-';
                      const canOverride =
                        !readOnly && ['P', 'L', 'A'].includes(code);
                      return (
                        <td key={ymd} className="px-2 py-3 text-center">
                          {canOverride ? (
                            <button
                              type="button"
                              onClick={() => openOverride(row, ymd, code)}
                              className="rounded-md transition hover:ring-2 hover:ring-[#FF4B26]/50 focus:outline-none focus:ring-2 focus:ring-[#FF4B26]/60"
                              title={`Override ${DAY_TITLE[code] || code}`}
                              aria-label={`Override ${row.fullName} on ${ymd}`}
                            >
                              <DayBadge code={code} />
                            </button>
                          ) : (
                            <DayBadge code={code} />
                          )}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </AdminTableScroll>
        )}
        <div className="h-4" />
      </section>

      {historyEmployee ? (
        <EmployeeAttendanceHistoryDrawer
          employee={historyEmployee}
          from={range.from}
          to={range.to}
          readOnly={readOnly}
          onClose={() => setHistoryEmployee(null)}
        />
      ) : null}

      {overrideTarget ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4">
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="override-attendance-title"
            className="w-full max-w-md rounded-2xl border border-white/10 bg-[#131518] p-5 shadow-2xl"
          >
            <h3
              id="override-attendance-title"
              className="font-display text-lg font-semibold text-white"
            >
              Override Attendance
            </h3>
            <p className="mt-1 text-sm text-zinc-400">
              {overrideTarget.fullName} · {formatDayHeader(overrideTarget.shiftDate)}{' '}
              ({overrideTarget.shiftDate})
            </p>

            <form onSubmit={saveOverride} className="mt-4 space-y-3">
              <label className="block space-y-1.5 text-sm text-zinc-300">
                <span>Status</span>
                <select
                  value={overrideStatus}
                  onChange={(e) => setOverrideStatus(e.target.value)}
                  className={`${ADMIN_INPUT} w-full`}
                >
                  {OVERRIDE_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </label>
              <label className="block space-y-1.5 text-sm text-zinc-300">
                <span>Note / reason (optional)</span>
                <textarea
                  value={overrideReason}
                  onChange={(e) => setOverrideReason(e.target.value)}
                  rows={2}
                  className={`${ADMIN_INPUT} w-full resize-y`}
                  placeholder="Optional audit note"
                />
              </label>
              {overrideError ? (
                <p className="text-sm text-red-400" role="alert">
                  {overrideError}
                </p>
              ) : null}
              <div className="flex flex-wrap justify-end gap-2 pt-1">
                <button
                  type="button"
                  disabled={overrideMutation.isPending}
                  onClick={() => {
                    setOverrideTarget(null);
                    setOverrideError('');
                  }}
                  className={ADMIN_BTN_GHOST}
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={overrideMutation.isPending}
                  className={ADMIN_BTN_PRIMARY}
                >
                  {overrideMutation.isPending ? 'Saving…' : 'Save'}
                </button>
              </div>
            </form>
          </div>
        </div>
      ) : null}
    </div>
  );
}
