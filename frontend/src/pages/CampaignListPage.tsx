import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ApiError } from '../api/ApiClient';
import { Campaign, campaignApi, CampaignStatus } from '../api/CampaignApi';

type StatusFilter = 'ALL' | CampaignStatus;

const STATUS_FILTERS: { value: StatusFilter; label: string }[] = [
  { value: 'ALL', label: 'All' },
  { value: 'DRAFT', label: 'Draft' },
  { value: 'ACTIVE', label: 'Processing' },
  { value: 'PAUSED', label: 'Paused' },
  { value: 'COMPLETED', label: 'Completed' },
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

function formatStage(stage: string): string {
  return stage
    .toLowerCase()
    .replace(/_/g, ' ')
    .replace(/\b\w/g, (ch) => ch.toUpperCase());
}

function getDefaultTargetRoute(campaign: Campaign): string {
  if (campaign.status === 'COMPLETED' || campaign.currentStage === 'COMPLETED') {
    return `/campaigns/${campaign.id}/overview`;
  }
  if (campaign.currentStage === 'AWAITING_PROMPT_REVIEW') {
    return `/campaigns/${campaign.id}/prompts`;
  }
  if (campaign.currentStage === 'CREATED') {
    return `/campaigns/${campaign.id}/upload`;
  }
  return `/campaigns/${campaign.id}/processing`;
}

export function CampaignListPage() {
  const navigate = useNavigate();
  const [campaigns, setCampaigns] = useState<Campaign[]>([]);
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(0);
  const [totalItems, setTotalItems] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('ALL');
  const [deletingId, setDeletingId] = useState<string | null>(null);

  const pageSize = 10;

  const loadCampaigns = useCallback(async (targetPage: number) => {
    setLoading(true);
    setError(null);
    try {
      const data = await campaignApi.list(targetPage, pageSize);
      setCampaigns(data.items);
      setTotalPages(data.pagination.totalPages);
      setTotalItems(data.pagination.totalItems);
    } catch (err) {
      const msg = err instanceof ApiError ? err.message : 'Failed to load campaigns';
      setError(msg);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadCampaigns(page);
  }, [page, loadCampaigns]);

  const handleDelete = async (campaign: Campaign) => {
    const confirmed = window.confirm(
      `Delete campaign "${campaign.name}"? This will permanently remove all leads, companies, prompts, and exports for this campaign.`,
    );
    if (!confirmed) return;

    setDeletingId(campaign.id);
    setError(null);
    try {
      await campaignApi.remove(campaign.id);
      await loadCampaigns(page);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to delete campaign');
    } finally {
      setDeletingId(null);
    }
  };

  const filteredCampaigns = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return campaigns.filter((c) => {
      if (statusFilter !== 'ALL' && c.status !== statusFilter) {
        return false;
      }
      if (!q) return true;
      return (
        c.name.toLowerCase().includes(q) ||
        (c.description ?? '').toLowerCase().includes(q)
      );
    });
  }, [campaigns, searchQuery, statusFilter]);

  return (
    <div style={{ display: 'grid', gap: '1.25rem' }}>
      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          gap: '1rem',
          flexWrap: 'wrap',
        }}
      >
        <div>
          <p style={{ margin: '0 0 5px', color: 'var(--accent-primary)', fontSize: '10px', fontWeight: 700, letterSpacing: '1.2px', textTransform: 'uppercase' }}>
            YOUR WORKSPACE
          </p>
          <h1 className="page-title">Campaigns</h1>
          <p className="page-subtitle">Find, manage, and qualify your best-fit leads.</p>
        </div>
        <Link to="/campaigns/new" className="btn btn-primary">
          <span aria-hidden="true">＋</span> Create campaign
        </Link>
      </div>

      <section className="card" style={{ padding: 0, overflow: 'hidden' }}>
        <div
          style={{
            padding: '0.875rem 1.25rem',
            borderBottom: '1px solid var(--border-default)',
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            gap: '0.75rem',
            flexWrap: 'wrap',
          }}
        >
          <div style={{ display: 'flex', gap: '0.375rem', flexWrap: 'wrap' }}>
            {STATUS_FILTERS.map((f) => (
              <button
                key={f.value}
                type="button"
                className={`btn btn-sm ${
                  statusFilter === f.value ? 'btn-primary' : 'btn-secondary'
                }`}
                onClick={() => setStatusFilter(f.value)}
              >
                {f.label}
              </button>
            ))}
          </div>

          <input
            type="search"
            className="input"
            aria-label="Search campaigns"
            placeholder="Search campaigns..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            style={{ width: 'min(280px, 100%)', height: '38px' }}
          />
        </div>

        {error && (
          <div
            className="alert-error"
            style={{ margin: '1rem 1.25rem', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '1rem', flexWrap: 'wrap' }}
          >
            <span>{error}</span>
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => void loadCampaigns(page)}>
              Try again
            </button>
          </div>
        )}

        {loading ? (
          <div style={{ padding: '1.25rem', display: 'grid', gap: '0.75rem' }}>
            <div className="skeleton" style={{ width: '100%', height: '36px' }} />
            <div className="skeleton" style={{ width: '100%', height: '36px' }} />
            <div className="skeleton" style={{ width: '100%', height: '36px' }} />
          </div>
        ) : error && campaigns.length === 0 ? null : filteredCampaigns.length === 0 ? (
          <div style={{ padding: '2.5rem 1.25rem', textAlign: 'center', color: 'var(--text-muted)' }}>
            {campaigns.length === 0
              ? <>No campaigns yet. <Link to="/campaigns/new" style={{ color: 'var(--accent-primary)', fontWeight: 600 }}>Create your first campaign</Link> to get started.</>
              : 'No campaigns match your search and filters. Try changing your criteria.'}
          </div>
        ) : (
          <div className="table-wrap" style={{ border: 'none', borderRadius: 0 }}>
            <table className="table">
              <thead>
                <tr>
                  <th>Campaign Name</th>
                  <th>Stage</th>
                  <th>Status</th>
                  <th>Created</th>
                  <th style={{ textAlign: 'right' }}>Actions</th>
                </tr>
              </thead>
              <tbody>
                {filteredCampaigns.map((c) => {
                  const badge = getStatusBadge(c.status);
                  const isActive = c.status === 'ACTIVE';
                  return (
                    <tr
                      key={c.id}
                      onClick={() => navigate(getDefaultTargetRoute(c))}
                      style={{ cursor: 'pointer' }}
                    >
                      <td style={{ fontWeight: 600, color: 'var(--text-primary)' }}>
                        <div style={{ display: 'grid', gap: '2px' }}>
                          <span>{c.name}</span>
                          {c.description && (
                            <span style={{ maxWidth: '360px', overflow: 'hidden', color: 'var(--text-muted)', fontSize: '11px', fontWeight: 400, textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                              {c.description}
                            </span>
                          )}
                        </div>
                      </td>
                      <td style={{ fontSize: '0.8125rem', color: 'var(--text-secondary)' }}>
                        {formatStage(c.currentStage)}
                      </td>
                      <td>
                        <span
                          className={badge.className}
                          style={
                            isActive
                              ? { background: '#eff6ff', color: '#1d4ed8', borderColor: '#bfdbfe' }
                              : undefined
                          }
                        >
                          {badge.label}
                        </span>
                      </td>
                      <td style={{ fontSize: '0.8125rem', color: 'var(--text-muted)' }}>
                        {new Date(c.createdAt).toLocaleDateString(undefined, {
                          month: 'short',
                          day: 'numeric',
                          year: 'numeric',
                        })}
                      </td>
                      <td
                        style={{ textAlign: 'right', whiteSpace: 'nowrap' }}
                        onClick={(e) => e.stopPropagation()}
                      >
                        <div style={{ display: 'inline-flex', gap: '0.5rem', alignItems: 'center' }}>
                          <Link
                            to={getDefaultTargetRoute(c)}
                            className="btn btn-secondary btn-sm"
                            title="Open campaign"
                          >
                            Open
                          </Link>
                          <button
                            type="button"
                            className="btn btn-secondary btn-sm"
                            onClick={() => void handleDelete(c)}
                            disabled={deletingId === c.id}
                            title="Delete campaign"
                            style={{ color: '#dc2626', borderColor: '#fecaca' }}
                          >
                            {deletingId === c.id ? 'Deleting...' : 'Delete'}
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        {totalPages > 1 && (
          <div
            style={{
              padding: '0.75rem 1.25rem',
              borderTop: '1px solid var(--border-default)',
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              fontSize: '0.8125rem',
              color: 'var(--text-muted)',
            }}
          >
            <span>
              Page {page} of {totalPages} ({totalItems} total)
            </span>
            <div style={{ display: 'flex', gap: '0.5rem' }}>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                disabled={page <= 1}
                onClick={() => setPage((p) => p - 1)}
              >
                Previous
              </button>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                disabled={page >= totalPages}
                onClick={() => setPage((p) => p + 1)}
              >
                Next
              </button>
            </div>
          </div>
        )}
      </section>
    </div>
  );
}
