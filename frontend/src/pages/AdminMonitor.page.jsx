import AdminShell from '../components/admin/AdminShell.jsx';
import AdminConsole from '../components/AdminConsole.component.jsx';

export default function AdminMonitorPage() {
  return (
    <AdminShell>
      <AdminConsole readOnly={true} />
    </AdminShell>
  );
}
