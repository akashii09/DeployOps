function KpiCard({ title, value, subtitle, icon: Icon, meta }) {
  return (
    <article className="kpi-card">
      <div className="kpi-card-top">
        <span className="kpi-label">{title}</span>
        {Icon && (
          <span className="kpi-icon-wrap" aria-hidden="true">
            <Icon size={18} />
          </span>
        )}
      </div>

      <div className="kpi-value">{value}</div>

      {subtitle && <p className="kpi-subtitle">{subtitle}</p>}
      {meta && <div className="kpi-meta">{meta}</div>}
    </article>
  );
}

export default KpiCard;
