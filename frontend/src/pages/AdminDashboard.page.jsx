import AdminShell from '../components/admin/AdminShell.jsx';
import AdminConsole from '../components/AdminConsole.component.jsx';

export default function AdminDashboardPage() {
  return (
    <AdminShell>
      <AdminConsole readOnly={false} />
    </AdminShell>
  );
}
