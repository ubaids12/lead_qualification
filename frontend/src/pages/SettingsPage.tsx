import { useCallback, useEffect, useState } from 'react';
import { apiClient, HealthResponse } from '../api/ApiClient';

export function SettingsPage() {
  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadHealth = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await apiClient.getHealth();
      setHealth(data);
    } catch {
      setError('Unable to reach backend health endpoint.');
      setHealth(null);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadHealth();
  }, [loadHealth]);

  return (
    <div style={{ display: 'grid', gap: '1.25rem' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <div>
          <h1 style={{ margin: 0, fontSize: '1.375rem', fontWeight: 600 }}>Settings</h1>
          <p style={{ margin: '0.25rem 0 0', fontSize: '0.875rem', color: 'var(--text-muted)' }}>
            Infrastructure health and runtime connectivity status.
          </p>
        </div>
        <button
          type="button"
          className="btn btn-secondary btn-sm"
          onClick={() => void loadHealth()}
          disabled={loading}
        >
          {loading ? 'Checking...' : 'Refresh Health'}
        </button>
      </div>

      {error && <div className="alert-error">{error}</div>}

      <section className="card" style={{ display: 'grid', gap: '0.875rem' }}>
        <h2 className="card-title">Connected Services</h2>
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))',
            gap: '0.75rem',
          }}
        >
          {[
            { label: 'PostgreSQL Database', ok: health?.services.database },
            { label: 'pg-boss Job Queue', ok: health?.services.queue },
            { label: 'Object Storage (S3/MinIO)', ok: health?.services.storage },
          ].map((svc) => (
            <div
              key={svc.label}
              style={{
                padding: '0.875rem',
                border: '1px solid var(--border-default)',
                borderRadius: 'var(--radius-md)',
                background: 'var(--bg-canvas)',
              }}
            >
              <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)' }}>{svc.label}</div>
              <div style={{ marginTop: '0.375rem', display: 'flex', alignItems: 'center', gap: '0.5rem', fontWeight: 600 }}>
                <span className={`status-dot ${svc.ok ? 'status-dot-ok' : 'status-dot-err'}`} />
                <span>{svc.ok ? 'Connected' : 'Unavailable'}</span>
              </div>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}
