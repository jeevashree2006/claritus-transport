/**
 * Placeholder shapes shown while the dashboard loads for the first time.
 * Styles live in DashboardPage.css (.dashboard-skeleton).
 */
export default function DashboardSkeleton() {
  return (
    <div className="dashboard-skeleton" role="status" aria-live="polite">
      <span className="sr-only">Loading dashboard</span>
      <div className="dashboard__kpis" aria-hidden="true">
        {[0, 1, 2, 3].map((i) => (
          <div key={i} className="dashboard-skeleton__block dashboard-skeleton__block--kpi" />
        ))}
      </div>
      <div className="dashboard__row dashboard__row--three" aria-hidden="true">
        {[0, 1, 2].map((i) => (
          <div key={i} className="dashboard-skeleton__block dashboard-skeleton__block--panel" />
        ))}
      </div>
      <div className="dashboard-skeleton__block dashboard-skeleton__block--wide" aria-hidden="true" />
    </div>
  );
}
