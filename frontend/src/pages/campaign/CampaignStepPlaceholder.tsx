import { Link, useParams } from 'react-router-dom';

interface CampaignStepPlaceholderProps {
  title: string;
  description: string;
  phase: string;
}

export function CampaignStepPlaceholder({
  title,
  description,
  phase,
}: CampaignStepPlaceholderProps) {
  const { id } = useParams<{ id: string }>();

  return (
    <div className="card" style={{ display: 'grid', gap: '0.75rem' }}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '1rem' }}>
        <h2 className="card-title" style={{ fontSize: '1.0625rem' }}>
          {title}
        </h2>
        <span className="badge">{phase}</span>
      </div>
      <p style={{ margin: 0, color: 'var(--text-secondary)', fontSize: '0.875rem' }}>
        {description}
      </p>
      <div style={{ paddingTop: '0.5rem' }}>
        <Link to={`/campaigns/${id}/upload`} className="btn btn-secondary btn-sm">
          &larr; Back to Upload Step
        </Link>
      </div>
    </div>
  );
}
