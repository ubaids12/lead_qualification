import { useCallback, useEffect, useState } from 'react';
import { Link, NavLink, Outlet, useParams } from 'react-router-dom';
import { ApiError } from '../../api/ApiClient';
import { Campaign, campaignApi, CampaignStatus, CampaignStatusResponse } from '../../api/CampaignApi';

export interface CampaignOutletContext {
  campaign: Campaign;
  statusInfo: CampaignStatusResponse | null;
  reloadCampaign: () => Promise<void>;
}

const TABS = [
  { path: 'overview', label: 'Overview' },
  { path: 'prompts', label: 'Prompts' },
  { path: 'upload', label: 'Files' },
  { path: 'processing', label: 'Processing' },
  { path: 'results', label: 'Leads' },
];

function getStatusBadge(status: CampaignStatus): { label: string; className: string } {
  switch (status) {
    case 'COMPLETED':
      return { label: 'Completed', className: 'badge badge-ok' };
    case 'ACTIVE':
      return { label: 'Processing', className: 'badge' };
    case 'PAUSED':
      return { label: 'Paused', className: 'badge badge-warn' };
    case 'FAILED':
      return { label: 'Failed', className: 'badge badge-err' };
    default:
      return { label: 'Draft', className: 'badge' };
  }
}

export function CampaignLayout() {
  const { id } = useParams<{ id: string }>();
  const [campaign, setCampaign] = useState<Campaign | null>(null);
  const [statusInfo, setStatusInfo] = useState<CampaignStatusResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadCampaign = useCallback(async () => {
    if (!id) {
      return;
    }
    setLoading((prev) => (campaign ? prev : true));
    setError(null);
    try {
      const [details, status] = await Promise.all([
        campaignApi.getById(id),
        campaignApi.getStatus(id),
      ]);
      setCampaign(details);
      setStatusInfo(status);
    } catch (err) {
      const msg = err instanceof ApiError ? err.message : 'Failed to load campaign';
      setError(msg);
      setCampaign(null);
    } finally {
      setLoading(false);
    }
  }, [id]);

  useEffect(() => {
    void loadCampaign();
  }, [loadCampaign]);

  if (loading && !campaign) {
    return (
      <div className="card" style={{ display: 'grid', gap: '0.75rem' }}>
        <div className="skeleton" style={{ width: '140px', height: '12px' }} />
        <div className="skeleton" style={{ width: '280px', height: '24px' }} />
        <div className="skeleton" style={{ width: '100%', height: '38px', marginTop: '0.5rem' }} />
      </div>
    );
  }

  if (error || !campaign) {
    return (
      <div className="card">
        <h2 className="card-title" style={{ marginBottom: '0.5rem' }}>
          Campaign Unavailable
        </h2>
        <div className="alert-error" style={{ marginBottom: '1rem' }}>
          {error ?? 'Campaign not found'}
        </div>
        <Link to="/campaigns" className="btn btn-secondary btn-sm">
          &larr; Back to Campaigns
        </Link>
      </div>
    );
  }

  const activeStatus = statusInfo?.status ?? campaign.status;
  const badge = getStatusBadge(activeStatus);

  return (
    <div>
      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          gap: '1rem',
          marginBottom: '0.875rem',
          flexWrap: 'wrap',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.625rem' }}>
          <Link
            to="/campaigns"
            title="Back to Campaigns"
            style={{
              color: 'var(--text-secondary)',
              fontSize: '1.125rem',
              lineHeight: 1,
              padding: '0.25rem 0.375rem',
              borderRadius: 'var(--radius-sm)',
            }}
          >
            &larr;
          </Link>
          <h1 style={{ margin: 0, fontSize: '1.25rem', fontWeight: 600 }}>{campaign.name}</h1>
        </div>

        <span
          className={badge.className}
          style={
            activeStatus === 'ACTIVE'
              ? { background: '#eff6ff', color: '#1d4ed8', borderColor: '#bfdbfe' }
              : undefined
          }
        >
          {badge.label}
        </span>
      </div>

      <nav className="underline-tabs" aria-label="Campaign sections">
        {TABS.map((tab) => (
          <NavLink
            key={tab.path}
            to={tab.path}
            className={({ isActive }) => `underline-tab${isActive ? ' active' : ''}`}
          >
            {tab.label}
          </NavLink>
        ))}
      </nav>

      <Outlet context={{ campaign, statusInfo, reloadCampaign: loadCampaign }} />
    </div>
  );
}
