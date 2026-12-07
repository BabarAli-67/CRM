import { Link } from 'react-router-dom';
import { X } from 'lucide-react';
import {
  ADMIN_BTN_GHOST,
  ADMIN_BTN_PRIMARY,
  ADMIN_ROW,
  ADMIN_THEAD,
} from '../adminBrand.js';
import TargetProgressBar from '../sales/TargetProgressBar.jsx';

const formatMoney = (value) => {
  const n = Number(value);
  if (!Number.isFinite(n)) return '—';
  return n.toLocaleString('en-US', {
    minimumFractionDigits: 0,
    maximumFractionDigits: 2,
  });
};

const formatPkt = (value) => {
  if (!value) return '—';
  return new Date(value).toLocaleString('en-PK', {
    timeZone: 'Asia/Karachi',
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  });
};

const activityHref = (item, department) => {
  if (!item?.leadId) return null;
  if (
    department === 'tech' ||
    item.kind === 'project' ||
    (department === 'tech' && item.kind === 'comment')
  ) {
    return `/admin/departments/tech/project/${item.leadId}`;
  }
  if (
    department === 'cst' ||
    item.kind === 'retention' ||
    item.kind === 'activation' ||
    item.kind === 'comment'
  ) {
    return `/admin/client/${item.leadId}`;
  }
  if (item.kind === 'sale') {
    return `/admin/client/${item.leadId}`;
  }
  return null;
};

/**
 * Read-only employee performance drill-down for Super Admin + Auditor.
 */
export default function PerformanceDetailDrawer({
  employee,
  periodLabel,
  onClose,
}) {
  if (!employee) return null;

  const attendance = employee.attendance || {};
  const activities = Array.isArray(employee.recentActivities)
    ? employee.recentActivities
    : [];

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-black/60 backdrop-blur-sm">
      <button
        type="button"
        className="absolute inset-0 cursor-default"
        aria-label="Close performance detail"
        onClick={onClose}
      />
      <aside
        className="relative flex h-full w-full max-w-xl flex-col border-l border-white/[0.08] bg-[#0B0C0E] shadow-2xl"
        role="dialog"
        aria-modal="true"
        aria-label="Employee performance detail"
      >
        <header className="flex items-start justify-between gap-3 border-b border-white/[0.07] px-5 py-4">
          <div className="min-w-0">
            <p className="text-[11px] font-medium uppercase tracking-wide text-zinc-500">
              Performance · {periodLabel || '—'} · View only
            </p>
            <h2 className="mt-1 truncate font-display text-xl font-semibold text-white">
              {employee.fullName || employee.username || 'Employee'}
            </h2>
            <p className="mt-0.5 text-sm text-zinc-400">
              {employee.roleLabel}
              {employee.username ? ` · @${employee.username}` : ''}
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

        <div className="flex-1 space-y-6 overflow-y-auto px-5 py-5">
          <section className="space-y-3">
            <h3 className="font-display text-base font-semibold text-white">
              Progress
            </h3>
            <TargetProgressBar
              percent={employee.progressPercent || 0}
              size="lg"
            />
            {employee.department === 'sales' ? (
              <dl className="grid gap-2 sm:grid-cols-3">
                <div className="rounded-xl border border-white/[0.06] bg-black/20 px-3 py-2">
                  <dt className="text-[11px] uppercase tracking-wide text-zinc-500">
                    Assigned
                  </dt>
                  <dd className="mt-1 tabular-nums text-white">
                    {formatMoney(employee.targetAssigned)}
                  </dd>
                </div>
                <div className="rounded-xl border border-white/[0.06] bg-black/20 px-3 py-2">
                  <dt className="text-[11px] uppercase tracking-wide text-zinc-500">
                    Achieved
                  </dt>
                  <dd className="mt-1 tabular-nums text-emerald-300">
                    {formatMoney(employee.targetAchieved)}
                  </dd>
                </div>
                <div className="rounded-xl border border-white/[0.06] bg-black/20 px-3 py-2">
                  <dt className="text-[11px] uppercase tracking-wide text-zinc-500">
                    Remaining
                  </dt>
                  <dd className="mt-1 tabular-nums text-amber-200">
                    {formatMoney(employee.targetRemaining)}
                  </dd>
                </div>
              </dl>
            ) : null}
            {employee.department === 'tech' ? (
              <dl className="grid gap-2 sm:grid-cols-3">
                <div className="rounded-xl border border-white/[0.06] bg-black/20 px-3 py-2">
                  <dt className="text-[11px] uppercase tracking-wide text-zinc-500">
                    Assigned
                  </dt>
                  <dd className="mt-1 tabular-nums text-white">
                    {employee.assignedProjects ?? 0}
                  </dd>
                </div>
                <div className="rounded-xl border border-white/[0.06] bg-black/20 px-3 py-2">
                  <dt className="text-[11px] uppercase tracking-wide text-zinc-500">
                    Completed
                  </dt>
                  <dd className="mt-1 tabular-nums text-emerald-300">
                    {employee.completedTasks ?? 0}
                  </dd>
                </div>
                <div className="rounded-xl border border-white/[0.06] bg-black/20 px-3 py-2">
                  <dt className="text-[11px] uppercase tracking-wide text-zinc-500">
                    Pending
                  </dt>
                  <dd className="mt-1 tabular-nums text-amber-200">
                    {employee.pendingTasks ?? 0}
                  </dd>
                </div>
              </dl>
            ) : null}
            {employee.department === 'cst' ? (
              <dl className="grid gap-2 sm:grid-cols-3">
                <div className="rounded-xl border border-white/[0.06] bg-black/20 px-3 py-2">
                  <dt className="text-[11px] uppercase tracking-wide text-zinc-500">
                    Active Clients
                  </dt>
                  <dd className="mt-1 tabular-nums text-white">
                    {employee.activeClients ?? 0}
                  </dd>
                </div>
                <div className="rounded-xl border border-white/[0.06] bg-black/20 px-3 py-2">
                  <dt className="text-[11px] uppercase tracking-wide text-zinc-500">
                    Activations
                  </dt>
                  <dd className="mt-1 tabular-nums text-emerald-300">
                    {employee.activationCalls ?? 0}
                  </dd>
                </div>
                <div className="rounded-xl border border-white/[0.06] bg-black/20 px-3 py-2">
                  <dt className="text-[11px] uppercase tracking-wide text-zinc-500">
                    Collected
                  </dt>
                  <dd className="mt-1 tabular-nums text-amber-200">
                    {formatMoney(employee.retentionUpsellCollected)}
                  </dd>
                </div>
              </dl>
            ) : null}
          </section>

          <section className="space-y-3">
            <h3 className="font-display text-base font-semibold text-white">
              Attendance Score
            </h3>
            <p className="font-display text-3xl font-semibold tabular-nums text-white">
              {employee.attendanceScore == null
                ? '—'
                : `${employee.attendanceScore}%`}
            </p>
            <div className="overflow-hidden rounded-xl border border-white/[0.07]">
              <table className="min-w-full text-left text-sm text-zinc-200">
                <thead className={ADMIN_THEAD}>
                  <tr>
                    <th className="px-3 py-2">Present</th>
                    <th className="px-3 py-2">Late</th>
                    <th className="px-3 py-2">Absent</th>
                  </tr>
                </thead>
                <tbody>
                  <tr className={ADMIN_ROW}>
                    <td className="px-3 py-2 tabular-nums text-emerald-300">
                      {attendance.present ?? 0}
                    </td>
                    <td className="px-3 py-2 tabular-nums text-amber-200">
                      {attendance.late ?? 0}
                    </td>
                    <td className="px-3 py-2 tabular-nums text-red-300">
                      {attendance.absent ?? 0}
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
          </section>

          <section className="space-y-3">
            <h3 className="font-display text-base font-semibold text-white">
              Recent Activity
            </h3>
            {activities.length === 0 ? (
              <p className="text-sm text-zinc-500">No recent activity logged.</p>
            ) : (
              <ul className="space-y-2">
                {activities.map((item, idx) => {
                  const href = activityHref(item, employee.department);
                  const key = `${item.leadId || 'x'}-${item.at || idx}-${item.label}`;
                  return (
                    <li
                      key={key}
                      className="rounded-xl border border-white/[0.06] bg-black/20 px-3 py-2.5"
                    >
                      {href ? (
                        <Link
                          to={href}
                          className="font-medium text-[#FF4B26] hover:underline"
                          onClick={onClose}
                        >
                          {item.label}
                        </Link>
                      ) : (
                        <p className="font-medium text-zinc-200">{item.label}</p>
                      )}
                      <p className="mt-1 text-xs text-zinc-500">
                        {formatPkt(item.at)}
                      </p>
                    </li>
                  );
                })}
              </ul>
            )}

            {employee.department === 'tech' &&
            Array.isArray(employee.projects) &&
            employee.projects.length > 0 ? (
              <div className="space-y-2 pt-2">
                <p className="text-sm font-medium text-zinc-300">Projects</p>
                <ul className="space-y-1.5">
                  {employee.projects.map((project) => (
                    <li key={String(project.leadId)}>
                      <Link
                        to={`/admin/departments/tech/project/${project.leadId}`}
                        className="text-sm text-[#FF4B26] hover:underline"
                        onClick={onClose}
                      >
                        {project.businessName ||
                          project.clientName ||
                          'Project'}
                        {project.projectNumber != null
                          ? ` · #${project.projectNumber}`
                          : ''}
                      </Link>
                      <span className="ml-2 text-[11px] text-zinc-500">
                        {project.progress === 'completed'
                          ? 'Completed'
                          : 'In Progress'}
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
          </section>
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
