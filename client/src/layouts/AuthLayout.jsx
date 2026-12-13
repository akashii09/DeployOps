import { Activity } from 'lucide-react';

function AuthLayout({ title, subtitle, children }) {
  return (
    <main className="auth-shell">
      <div className="auth-container">
        <div className="auth-brand">
          <div className="auth-logo" aria-hidden="true">
            <Activity size={20} />
          </div>
          <div>
            <span className="auth-brand-name">DeployOps</span>
            <p className="auth-brand-tagline">
              Cloud Deployment &amp; Incident Management
            </p>
          </div>
        </div>

        <section className="auth-card" aria-labelledby="auth-heading">
          <header className="auth-card-header">
            <h1 id="auth-heading" className="auth-title">
              {title}
            </h1>
            {subtitle && <p className="auth-subtitle">{subtitle}</p>}
          </header>

          {children}
        </section>
      </div>
    </main>
  );
}

export default AuthLayout;
