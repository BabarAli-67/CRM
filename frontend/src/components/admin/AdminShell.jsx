import { useMemo } from 'react';
import { useLocation } from 'react-router-dom';
import {
  Activity,
  BriefcaseBusiness,
  ClipboardList,
  Gauge,
  Headphones,
  PieChart as PieChartIcon,
  Users,
  Wrench,
  Workflow,
} from 'lucide-react';
import DepartmentShell from '../department/DepartmentShell.jsx';
import useAuth from '../../hooks/useAuth.hook.js';

const TITLE_BY_TAB = {
  operations: 'Live Operations',
  directory: 'User Directory',
  logs: 'Attendance Logs',
};

function resolveAdminHome(role) {
  return role === 'admin' ? '/admin/monitor' : '/admin';
}

function resolveAdminRoleLabel(role) {
  if (role === 'admin') return 'Admin Auditor';
  return 'Super Admin';
}

function resolveAdminTitle(pathname, search, overrideTitle) {
  if (overrideTitle) return overrideTitle;
  if (pathname.startsWith('/admin/performance')) return 'Performance';
  if (pathname.startsWith('/admin/departments/sales')) return 'Sales';
  if (pathname.startsWith('/admin/departments/tech/person/')) {
    return 'Tech Person';
  }
  if (pathname.startsWith('/admin/departments/tech')) return 'Tech';
  if (pathname.startsWith('/admin/departments/cst')) return 'CST';
  if (pathname.startsWith('/admin/pipeline')) return 'Pipeline';
  if (pathname.startsWith('/admin/reports')) return 'Reports';
  const tab = new URLSearchParams(search).get('tab') || 'operations';
  return TITLE_BY_TAB[tab] || 'Live Operations';
}

/**
 * Shared Super Admin + Auditor left-sidebar shell (matches Tech Head / Tech Team).
 * Layout only — does not change permissions or read-only behavior.
 */
export default function AdminShell({ title, children }) {
  const { user } = useAuth();
  const location = useLocation();
  const role = user?.role;
  const homePath = resolveAdminHome(role);
  const roleLabel = resolveAdminRoleLabel(role);
  const pageTitle = resolveAdminTitle(
    location.pathname,
    location.search,
    title
  );

  const navItems = useMemo(
    () => [
      {
        to: `${homePath}?tab=operations`,
        label: 'Live Operations',
        end: true,
        matchTab: 'operations',
        defaultTab: 'operations',
        icon: Activity,
      },
      {
        to: `${homePath}?tab=logs`,
        label: 'Attendance Logs',
        end: true,
        matchTab: 'logs',
        defaultTab: 'operations',
        icon: ClipboardList,
      },
      {
        to: '/admin/departments/sales',
        label: 'Sales',
        icon: BriefcaseBusiness,
      },
      {
        to: '/admin/departments/tech',
        label: 'Tech',
        icon: Wrench,
      },
      {
        to: '/admin/departments/cst',
        label: 'CST',
        icon: Headphones,
      },
      {
        to: '/admin/performance',
        label: 'Performance',
        icon: Gauge,
      },
      {
        to: `${homePath}?tab=directory`,
        label: 'User Directory',
        end: true,
        matchTab: 'directory',
        defaultTab: 'operations',
        icon: Users,
      },
      {
        to: '/admin/pipeline',
        label: 'Pipeline',
        icon: Workflow,
      },
      {
        to: '/admin/reports/monthly',
        label: 'Reports',
        icon: PieChartIcon,
      },
    ],
    [homePath]
  );

  return (
    <DepartmentShell
      title={pageTitle}
      roleLabel={roleLabel}
      navItems={navItems}
      showAttendanceChrome={false}
      showAttendancePulse={false}
    >
      {children}
    </DepartmentShell>
  );
}
