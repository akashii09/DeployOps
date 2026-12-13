function BreakdownCard({ title, subtitle, total, items }) {
  return (
    <section className="panel-card" aria-label={title}>
      <header className="panel-header">
        <div>
          <h2 className="panel-title">{title}</h2>
          {subtitle && <p className="panel-subtitle">{subtitle}</p>}
        </div>
        <span className="panel-total" aria-label={`Total ${total}`}>
          {total} total
        </span>
      </header>

      <div className="breakdown-list" role="list">
        {items.map((item) => {
          const percent =
            total > 0 ? Math.min(100, Math.round((item.count / total) * 100)) : 0;

          return (
            <div key={item.key} className="breakdown-row" role="listitem">
              <div className="breakdown-row-meta">
                <span className="breakdown-label">{item.label}</span>
                <span className="breakdown-count">
                  <strong>{item.count}</strong>
                  <span className="breakdown-pct">({percent}%)</span>
                </span>
              </div>
              <div className="breakdown-track" aria-hidden="true">
                <div
                  className={`breakdown-fill breakdown-fill-${item.tone || 'neutral'}`}
                  style={{ width: `${percent}%` }}
                />
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
}

export default BreakdownCard;
