function DashboardSkeleton() {
  return (
    <div
      className="dashboard-skeleton"
      role="status"
      aria-live="polite"
      aria-label="Loading dashboard summary"
    >
      <div className="kpi-grid">
        {[1, 2, 3, 4].map((item) => (
          <div key={item} className="kpi-card skeleton-card">
            <div className="skeleton-line skeleton-line-sm" />
            <div className="skeleton-line skeleton-line-lg" />
            <div className="skeleton-line skeleton-line-md" />
          </div>
        ))}
      </div>

      <div className="breakdown-grid">
        {[1, 2, 3].map((item) => (
          <div key={item} className="panel-card skeleton-card">
            <div className="skeleton-line skeleton-line-md" />
            <div className="skeleton-bars">
              <div className="skeleton-line skeleton-line-bar" />
              <div className="skeleton-line skeleton-line-bar" />
              <div className="skeleton-line skeleton-line-bar" />
            </div>
          </div>
        ))}
      </div>

      <div className="recent-grid">
        {[1, 2].map((item) => (
          <div key={item} className="panel-card skeleton-card">
            <div className="skeleton-line skeleton-line-md" />
            <div className="skeleton-bars">
              <div className="skeleton-line skeleton-line-row" />
              <div className="skeleton-line skeleton-line-row" />
              <div className="skeleton-line skeleton-line-row" />
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

export default DashboardSkeleton;
