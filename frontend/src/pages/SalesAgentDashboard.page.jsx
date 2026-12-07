import AttendanceHistory from '../components/AttendanceHistory.component.jsx';
import ClosedSaleCounter from '../components/dashboard/ClosedSaleCounter.jsx';
import SalesTargetProgressCard from '../components/sales/SalesTargetProgressCard.jsx';
import SalesAgentShell from '../components/sales-agent/SalesAgentShell.jsx';

export default function SalesAgentDashboardPage() {
  return (
    <SalesAgentShell title="Attendance">
      <div className="space-y-4">
        <SalesTargetProgressCard />
        <ClosedSaleCounter />
      </div>
      <AttendanceHistory variant="quickFilters" />
    </SalesAgentShell>
  );
}
