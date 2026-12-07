import AttendanceHistory from '../components/AttendanceHistory.component.jsx';
import ClosedSaleCounter from '../components/dashboard/ClosedSaleCounter.jsx';
import SalesTargetProgressCard from '../components/sales/SalesTargetProgressCard.jsx';
import CloserShell from '../components/closer/CloserShell.jsx';

export default function CloserDashboardPage() {
  return (
    <CloserShell title="Attendance">
      <div className="space-y-4">
        <SalesTargetProgressCard />
        <ClosedSaleCounter />
      </div>
      <AttendanceHistory />
    </CloserShell>
  );
}
