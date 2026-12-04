import { useCallback, useEffect, useState } from 'react';
import { useNavigate, useOutletContext } from 'react-router-dom';
import { ApiError } from '../../api/ApiClient';
import { CampaignPromptsBundle, promptApi, PromptType } from '../../api/PromptApi';
import { CampaignOutletContext } from './CampaignLayout';

export function PromptsStepPage() {
  const { campaign, reloadCampaign } = useOutletContext<CampaignOutletContext>();
  const navigate = useNavigate();

  const [bundle, setBundle] = useState<CampaignPromptsBundle | null>(null);
  const [companyContent, setCompanyContent] = useState('');
  const [titleContent, setTitleContent] = useState('');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  const loadPrompts = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await promptApi.getPrompts(campaign.id);
      setBundle(data);
      const company = data.prompts.find((p) => p.promptType === 'COMPANY_FIT');
      const title = data.prompts.find((p) => p.promptType === 'TITLE_FIT');
      setCompanyContent(company?.content ?? '');
      setTitleContent(title?.content ?? '');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to load prompts');
    } finally {
      setLoading(false);
    }
  }, [campaign.id]);

  useEffect(() => {
    void loadPrompts();
  }, [loadPrompts]);

  const handleGenerate = async () => {
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      const data = await promptApi.generate(campaign.id);
      setBundle(data);
      const company = data.prompts.find((p) => p.promptType === 'COMPANY_FIT');
      const title = data.prompts.find((p) => p.promptType === 'TITLE_FIT');
      setCompanyContent(company?.content ?? '');
      setTitleContent(title?.content ?? '');
      setMessage('Prompts generated from structured ICP.');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to generate prompts');
    } finally {
      setBusy(false);
    }
  };

  const handleSave = async (type: PromptType, content: string) => {
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      await promptApi.update(campaign.id, type, content);
      await loadPrompts();
      setMessage(`${type} prompt saved (re-approval required before qualification).`);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to save prompt');
    } finally {
      setBusy(false);
    }
  };

  const handleApproveAndQualify = async (startAfterApprove: boolean) => {
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      const approved = await promptApi.approveAll(campaign.id);
      setBundle(approved);
      if (startAfterApprove) {
        await promptApi.startQualification(campaign.id);
        await reloadCampaign();
        navigate(`/campaigns/${campaign.id}/processing`);
      } else {
        setMessage('Both prompts approved.');
      }
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Operation failed');
    } finally {
      setBusy(false);
    }
  };

  if (loading) {
    return <div className="card">Loading prompts and ICP data...</div>;
  }

  const companyMeta = bundle?.prompts.find((p) => p.promptType === 'COMPANY_FIT');
  const titleMeta = bundle?.prompts.find((p) => p.promptType === 'TITLE_FIT');

  return (
    <div style={{ display: 'grid', gap: '1.5rem' }}>
      <section className="card">
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <h2 style={{ marginTop: 0 }}>Structured ICP Summary</h2>
          <button
            type="button"
            disabled={busy || bundle?.icpStatus !== 'COMPLETED'}
            onClick={() => void handleGenerate()}
            style={{
              padding: '0.375rem 0.75rem',
              borderRadius: '6px',
              border: '1px solid #d1d5db',
              background: '#ffffff',
              cursor: busy ? 'not-allowed' : 'pointer',
            }}
          >
            Regenerate Prompts from ICP
          </button>
        </div>

        {bundle?.icpStructuredData ? (
          <div style={{ fontSize: '0.875rem', color: '#374151', display: 'grid', gap: '0.375rem' }}>
            <div><strong>Summary:</strong> {bundle.icpStructuredData.summary}</div>
            <div><strong>Target Industries:</strong> {bundle.icpStructuredData.targetIndustries.join(', ') || '—'}</div>
            <div><strong>Company Sizes:</strong> {bundle.icpStructuredData.companySizes.join(', ') || '—'}</div>
            <div><strong>Target Titles:</strong> {bundle.icpStructuredData.targetTitles.join(', ') || '—'}</div>
          </div>
        ) : (
          <p style={{ color: '#6b7280', marginBottom: 0 }}>
            ICP status: <strong>{bundle?.icpStatus ?? 'PENDING'}</strong>. Upload and extract an ICP PDF first.
          </p>
        )}
      </section>

      {error && (
        <div style={{ color: '#b91c1c', padding: '0.75rem', background: '#fef2f2', borderRadius: '6px' }}>
          {error}
        </div>
      )}
      {message && (
        <div style={{ color: '#166534', padding: '0.75rem', background: '#f0fdf4', borderRadius: '6px' }}>
          {message}
        </div>
      )}

      <section className="card">
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.5rem' }}>
          <h3 style={{ margin: 0 }}>Company-Fit Prompt</h3>
          {companyMeta && (
            <span style={{ fontSize: '0.75rem', color: '#4b5563' }}>
              v{companyMeta.version} &bull; <strong>{companyMeta.approvalStatus}</strong>
            </span>
          )}
        </div>
        <textarea
          rows={7}
          value={companyContent}
          onChange={(e) => setCompanyContent(e.target.value)}
          disabled={busy}
          style={{ width: '100%', padding: '0.625rem', borderRadius: '6px', border: '1px solid #d1d5db', fontFamily: 'inherit' }}
        />
        <div style={{ marginTop: '0.5rem' }}>
          <button
            type="button"
            disabled={busy || companyContent.trim().length < 10}
            onClick={() => void handleSave('COMPANY_FIT', companyContent)}
            style={{ padding: '0.375rem 0.875rem', borderRadius: '6px', border: '1px solid #d1d5db', background: '#ffffff' }}
          >
            Save Company-Fit Prompt
          </button>
        </div>
      </section>

      <section className="card">
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.5rem' }}>
          <h3 style={{ margin: 0 }}>Title-Fit Prompt</h3>
          {titleMeta && (
            <span style={{ fontSize: '0.75rem', color: '#4b5563' }}>
              v{titleMeta.version} &bull; <strong>{titleMeta.approvalStatus}</strong>
            </span>
          )}
        </div>
        <textarea
          rows={7}
          value={titleContent}
          onChange={(e) => setTitleContent(e.target.value)}
          disabled={busy}
          style={{ width: '100%', padding: '0.625rem', borderRadius: '6px', border: '1px solid #d1d5db', fontFamily: 'inherit' }}
        />
        <div style={{ marginTop: '0.5rem' }}>
          <button
            type="button"
            disabled={busy || titleContent.trim().length < 10}
            onClick={() => void handleSave('TITLE_FIT', titleContent)}
            style={{ padding: '0.375rem 0.875rem', borderRadius: '6px', border: '1px solid #d1d5db', background: '#ffffff' }}
          >
            Save Title-Fit Prompt
          </button>
        </div>
      </section>

      <section className="card" style={{ display: 'flex', gap: '0.75rem', alignItems: 'center' }}>
        <button
          type="button"
          disabled={busy || !companyMeta || !titleMeta}
          onClick={() => void handleApproveAndQualify(false)}
          style={{
            padding: '0.5rem 1rem',
            borderRadius: '6px',
            border: '1px solid #2563eb',
            background: '#ffffff',
            color: '#2563eb',
            fontWeight: 500,
          }}
        >
          Approve Both Prompts
        </button>
        <button
          type="button"
          disabled={busy || !companyMeta || !titleMeta}
          onClick={() => void handleApproveAndQualify(true)}
          style={{
            padding: '0.5rem 1.25rem',
            borderRadius: '6px',
            border: 'none',
            background: '#2563eb',
            color: '#ffffff',
            fontWeight: 500,
          }}
        >
          Approve & Start Qualification
        </button>
      </section>
    </div>
  );
}
