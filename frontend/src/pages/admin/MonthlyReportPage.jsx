import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Download } from 'lucide-react';
import { getMonthlyReport } from '../../services/report.service.js';
import AdminShell from '../../components/admin/AdminShell.jsx';
import AdminTableScroll from '../../components/admin/AdminTableScroll.jsx';
import {
  ADMIN_BTN_PRIMARY,
  ADMIN_CARD,
  ADMIN_DEPT_BADGE,
  ADMIN_INPUT,
  ADMIN_ROW,
  ADMIN_SECTION_TITLE,
  ADMIN_THEAD,
} from '../../components/adminBrand.js';

const MONTH_OPTIONS = [
  { value: 1, label: 'January' },
  { value: 2, label: 'February' },
  { value: 3, label: 'March' },
  { value: 4, label: 'April' },
  { value: 5, label: 'May' },
  { value: 6, label: 'June' },
  { value: 7, label: 'July' },
  { value: 8, label: 'August' },
  { value: 9, label: 'September' },
  { value: 10, label: 'October' },
  { value: 11, label: 'November' },
  { value: 12, label: 'December' },
];

const pktNow = () => {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Karachi',
    year: 'numeric',
    month: 'numeric',
  }).formatToParts(new Date());
  const year = Number(parts.find((p) => p.type === 'year')?.value);
  const month = Number(parts.find((p) => p.type === 'month')?.value);
  return { month, year };
};

const escapeCsv = (value) => {
  if (value === null || value === undefined) return '';
  const s = String(value);
  if (/[",\n\r]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
  return s;
};

const downloadCsv = (filename, rows) => {
  const csv = rows.map((row) => row.map(escapeCsv).join(',')).join('\r\n');
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
};

const YEAR_OPTIONS = (() => {
  const { year } = pktNow();
  const years = [];
  for (let y = year; y >= year - 5; y -= 1) years.push(y);
  return years;
})();

/**
 * Month-end performance report for super_admin / admin (auditor read-only OK).
 */
export default function MonthlyReportPage() {
  const initial = pktNow();
  const [month, setMonth] = useState(initial.month);
  const [year, setYear] = useState(initial.year);

  const { data, isLoading, isError, error, isFetching } = useQuery({
    queryKey: ['monthlyReport', month, year],
    queryFn: () => getMonthlyReport({ month, year }),
  });

  const periodLabel = useMemo(() => {
    const name =
      MONTH_OPTIONS.find((m) => m.value === month)?.label || String(month);
    return `${name} ${year}`;
  }, [month, year]);

  const handleExport = () => {
    if (!data) return;

    const rows = [
      ['Section', 'Name', 'Username', 'Metric', 'Value'],
      ...(data.perAgent || []).map((r) => [
        'Agent',
        r.fullName || '',
        r.username || r.email || '',
        'closedCount',
        r.closedCount,
      ]),
      ...(data.perAgent || []).map((r) => [
        'Agent',
        r.fullName || '',
        r.username || r.email || '',
        'totalSalesAmount',
        r.totalSalesAmount,
      ]),
      ...(data.perCloser || []).map((r) => [
        'Closer',
        r.fullName || '',
        r.username || r.email || '',
        'closedCount',
        r.closedCount,
      ]),
      ...(data.perCloser || []).map((r) => [
        'Closer',
        r.fullName || '',
        r.username || r.email || '',
        'totalSalesAmount',
        r.totalSalesAmount,
      ]),
      ...(data.perTechHead || []).flatMap((r) => [
        [
          'Tech Head',
          r.fullName || '',
          r.username || r.email || '',
          'incomingQueueCount',
          r.incomingQueueCount,
        ],
        [
          'Tech Head',
          r.fullName || '',
          r.username || r.email || '',
          'assignedProjectsCount',
          r.assignedProjectsCount,
        ],
        [
          'Tech Head',
          r.fullName || '',
          r.username || r.email || '',
          'completedProjectsCount',
          r.completedProjectsCount,
        ],
      ]),
      ...(data.perTech || []).map((r) => [
        'Tech',
        r.fullName || '',
        r.username || r.email || '',
        'completedCount',
        r.completedCount,
      ]),
      ...(data.perTech || []).map((r) => [
        'Tech',
        r.fullName || '',
        r.username || r.email || '',
        'avgCompletionHours',
        r.avgCompletionHours,
      ]),
      ...(data.perIntern || []).flatMap((r) => [
        [
          'Intern',
          r.fullName || '',
          r.username || r.email || '',
          'assignedCount',
          r.assignedCount,
        ],
        [
          'Intern',
          r.fullName || '',
          r.username || r.email || '',
          'completedCount',
          r.completedCount,
        ],
        [
          'Intern',
          r.fullName || '',
          r.username || r.email || '',
          'pendingCount',
          r.pendingCount,
        ],
        [
          'Intern',
          r.fullName || '',
          r.username || r.email || '',
          'inProgressCount',
          r.inProgressCount,
        ],
        [
          'Intern',
          r.fullName || '',
          r.username || r.email || '',
          'avgCompletionHours',
          r.avgCompletionHours,
        ],
      ]),
    ];

    downloadCsv(
      `flash-monthly-report-${year}-${String(month).padStart(2, '0')}.csv`,
      rows
    );
  };

  return (
    <AdminShell title="Reports">
      <div className="space-y-6">
        <p className="text-sm text-zinc-400">
          Agents · Closers · Tech Head · Tech · Interns · Asia/Karachi calendar
          month · read-only for Auditor
        </p>

        <div
          className={`${ADMIN_CARD} flex flex-wrap items-end justify-between gap-4`}
        >
          <div className="flex flex-wrap gap-3">
            <label className="block space-y-1.5 text-sm text-zinc-300">
              <span>Month</span>
              <select
                value={month}
                onChange={(e) => setMonth(Number(e.target.value))}
                className={ADMIN_INPUT}
              >
                {MONTH_OPTIONS.map((m) => (
                  <option key={m.value} value={m.value}>
                    {m.label}
                  </option>
                ))}
              </select>
            </label>
            <label className="block space-y-1.5 text-sm text-zinc-300">
              <span>Year</span>
              <select
                value={year}
                onChange={(e) => setYear(Number(e.target.value))}
                className={ADMIN_INPUT}
              >
                {YEAR_OPTIONS.map((y) => (
                  <option key={y} value={y}>
                    {y}
                  </option>
                ))}
              </select>
            </label>
          </div>

          <button
            type="button"
            onClick={handleExport}
            disabled={!data || isLoading}
            className={ADMIN_BTN_PRIMARY}
          >
            <Download className="mr-2 h-4 w-4" aria-hidden />
            Export CSV
          </button>
        </div>

        <p className="text-sm text-zinc-400">
          Showing <span className="text-zinc-200">{periodLabel}</span>
          {isFetching && !isLoading ? ' · refreshing…' : ''}
        </p>

        {isLoading ? (
          <p className="py-10 text-center text-sm text-zinc-500">Loading…</p>
        ) : isError ? (
          <p className="py-10 text-center text-sm text-red-300">
            {error?.response?.data?.message || 'Failed to load report.'}
          </p>
        ) : (
          <div className="space-y-8">
            <ReportTable
              title="Sales Agents"
              empty="No approved Sales Agents found."
              columns={['Name', 'Username', 'Closed', 'Total sales']}
              rows={(data?.perAgent || []).map((r) => [
                r.fullName || '—',
                r.username || r.email || '—',
                r.closedCount ?? 0,
                formatAmount(r.totalSalesAmount),
              ])}
            />
            <ReportTable
              title="Closers"
              empty="No approved Closers found."
              columns={['Name', 'Username', 'Closed', 'Total sales']}
              rows={(data?.perCloser || []).map((r) => [
                r.fullName || '—',
                r.username || r.email || '—',
                r.closedCount ?? 0,
                formatAmount(r.totalSalesAmount),
              ])}
            />
            <ReportTable
              title="Tech Head"
              empty="No approved Tech Head accounts found."
              columns={[
                'Name',
                'Username',
                'Incoming Queue',
                'Assigned Projects',
                'Completed Projects',
              ]}
              rows={(data?.perTechHead || []).map((r) => [
                r.fullName || '—',
                r.username || r.email || '—',
                r.incomingQueueCount ?? 0,
                r.assignedProjectsCount ?? 0,
                r.completedProjectsCount ?? 0,
              ])}
            />
            <ReportTable
              title="Tech Team"
              empty="No approved Tech accounts found."
              columns={[
                'Name',
                'Username',
                'Completed',
                'Avg completion (hrs)',
              ]}
              rows={(data?.perTech || []).map((r) => [
                r.fullName || '—',
                r.username || r.email || '—',
                r.completedCount ?? 0,
                r.avgCompletionHours ?? '—',
              ])}
            />
            <ReportTable
              title="Interns"
              empty="No approved Intern accounts found."
              columns={[
                'Name',
                'Username',
                'Assigned',
                'Completed',
                'Pending',
                'In Progress',
                'Avg completion (hrs)',
              ]}
              rows={(data?.perIntern || []).map((r) => [
                r.fullName || '—',
                r.username || r.email || '—',
                r.assignedCount ?? 0,
                r.completedCount ?? 0,
                r.pendingCount ?? 0,
                r.inProgressCount ?? 0,
                r.avgCompletionHours ?? '—',
              ])}
            />
          </div>
        )}
      </div>
    </AdminShell>
  );
}

function formatAmount(value) {
  if (value === null || value === undefined) return '—';
  const n = Number(value);
  if (Number.isNaN(n)) return String(value);
  return n.toLocaleString('en-US', {
    minimumFractionDigits: 0,
    maximumFractionDigits: 2,
  });
}

function ReportTable({ title, columns, rows, empty }) {
  return (
    <section className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <span className={ADMIN_DEPT_BADGE.pipeline}>Reports</span>
        <h2 className={ADMIN_SECTION_TITLE}>{title}</h2>
      </div>
      <AdminTableScroll>
        {rows.length === 0 ? (
          <p className="py-8 text-center text-sm text-zinc-500">{empty}</p>
        ) : (
          <table className="min-w-full text-left text-sm text-zinc-200">
            <thead className={ADMIN_THEAD}>
              <tr>
                {columns.map((col) => (
                  <th key={col} className="px-4 py-3">
                    {col}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((row, idx) => (
                <tr key={`${title}-${idx}`} className={ADMIN_ROW}>
                  {row.map((cell, cIdx) => (
                    <td
                      key={cIdx}
                      className={[
                        'px-4 py-3',
                        cIdx === 0 ? 'font-medium text-white' : '',
                      ].join(' ')}
                    >
                      {cell}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </AdminTableScroll>
    </section>
  );
}
