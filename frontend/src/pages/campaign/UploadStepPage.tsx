import { DragEvent, useCallback, useEffect, useRef, useState } from 'react';
import { useOutletContext } from 'react-router-dom';
import { ApiError } from '../../api/ApiClient';
import { uploadApi, UploadedFileRecord, UploadFileType } from '../../api/UploadApi';
import { DirectUploadProgress, uploadFileDirectly } from '../../utils/directUpload';
import { CampaignOutletContext } from './CampaignLayout';

interface UploadSlotState {
  selectedFile: File | null;
  dragging: boolean;
  uploading: boolean;
  progress: DirectUploadProgress | null;
  error: string | null;
}

const INITIAL_SLOT: UploadSlotState = {
  selectedFile: null,
  dragging: false,
  uploading: false,
  progress: null,
  error: null,
};

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function UploadStepPage() {
  const { campaign, reloadCampaign } = useOutletContext<CampaignOutletContext>();
  const [uploadedFiles, setUploadedFiles] = useState<UploadedFileRecord[]>([]);
  const [loadingList, setLoadingList] = useState(true);
  const [listError, setListError] = useState<string | null>(null);

  const [csvSlot, setCsvSlot] = useState<UploadSlotState>(INITIAL_SLOT);
  const [pdfSlot, setPdfSlot] = useState<UploadSlotState>(INITIAL_SLOT);

  const csvInputRef = useRef<HTMLInputElement>(null);
  const pdfInputRef = useRef<HTMLInputElement>(null);

  const loadFiles = useCallback(async () => {
    setLoadingList(true);
    setListError(null);
    try {
      const res = await uploadApi.list(campaign.id);
      setUploadedFiles(res.items);
    } catch (err) {
      setListError(err instanceof ApiError ? err.message : 'Failed to load uploaded files');
    } finally {
      setLoadingList(false);
    }
  }, [campaign.id]);

  useEffect(() => {
    void loadFiles();
  }, [loadFiles]);

  const selectFile = (
    file: File | null,
    expectedExt: string,
    setSlot: React.Dispatch<React.SetStateAction<UploadSlotState>>,
  ) => {
    if (!file) return;
    if (!file.name.toLowerCase().endsWith(expectedExt)) {
      setSlot({
        selectedFile: null,
        dragging: false,
        uploading: false,
        progress: null,
        error: `Please select a valid ${expectedExt.toUpperCase()} file.`,
      });
      return;
    }
    setSlot({
      selectedFile: file,
      dragging: false,
      uploading: false,
      progress: null,
      error: null,
    });
  };

  const handleUpload = async (
    fileType: UploadFileType,
    slot: UploadSlotState,
    setSlot: React.Dispatch<React.SetStateAction<UploadSlotState>>,
  ) => {
    if (!slot.selectedFile) return;

    setSlot((prev) => ({
      ...prev,
      uploading: true,
      error: null,
      progress: { loadedBytes: 0, totalBytes: prev.selectedFile?.size ?? 0, percent: 0 },
    }));

    try {
      await uploadFileDirectly(campaign.id, fileType, slot.selectedFile, (progress) => {
        setSlot((prev) => ({ ...prev, progress }));
      });

      setSlot((prev) => ({
        ...prev,
        selectedFile: null,
        uploading: false,
        error: null,
      }));

      await Promise.all([loadFiles(), reloadCampaign()]);
    } catch (err) {
      const message =
        err instanceof ApiError || err instanceof Error ? err.message : 'Upload failed';
      setSlot((prev) => ({
        ...prev,
        uploading: false,
        error: message,
      }));
    }
  };

  const renderSlot = (
    title: string,
    subtitle: string,
    accept: string,
    expectedExt: string,
    fileType: UploadFileType,
    slot: UploadSlotState,
    setSlot: React.Dispatch<React.SetStateAction<UploadSlotState>>,
    inputRef: React.RefObject<HTMLInputElement | null>,
  ) => {
    const latestUploaded = uploadedFiles.find(
      (f) => f.fileType === fileType && f.uploadStatus === 'UPLOADED',
    );

    const handleDrop = (e: DragEvent<HTMLDivElement>) => {
      e.preventDefault();
      if (slot.uploading) return;
      const droppedFile = e.dataTransfer.files?.[0] ?? null;
      selectFile(droppedFile, expectedExt, setSlot);
    };

    return (
      <section className="card" style={{ display: 'grid', gap: '1rem' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '0.75rem' }}>
          <div>
            <h3 className="card-title">{title}</h3>
            <p style={{ margin: '0.25rem 0 0', fontSize: '0.8125rem', color: 'var(--text-muted)' }}>
              {subtitle}
            </p>
          </div>
          {latestUploaded && (
            <span className="badge badge-ok">
              <span className="status-dot status-dot-ok" />
              Uploaded
            </span>
          )}
        </div>

        {latestUploaded && (
          <div className="alert-success" style={{ display: 'flex', justifyContent: 'space-between', gap: '0.5rem' }}>
            <span>
              Current file: <strong>{latestUploaded.filename}</strong>
            </span>
            <span className="mono" style={{ fontSize: '0.75rem' }}>
              {formatBytes(latestUploaded.sizeBytes)}
            </span>
          </div>
        )}

        <input
          ref={inputRef}
          type="file"
          accept={accept}
          disabled={slot.uploading}
          style={{ display: 'none' }}
          onChange={(e) => {
            selectFile(e.target.files?.[0] ?? null, expectedExt, setSlot);
            e.target.value = '';
          }}
        />

        <div
          className={`dropzone${slot.dragging ? ' dragging' : ''}${slot.uploading ? ' disabled' : ''}`}
          role="button"
          tabIndex={slot.uploading ? -1 : 0}
          onClick={() => {
            if (!slot.uploading) inputRef.current?.click();
          }}
          onKeyDown={(e) => {
            if (!slot.uploading && (e.key === 'Enter' || e.key === ' ')) {
              e.preventDefault();
              inputRef.current?.click();
            }
          }}
          onDragOver={(e) => {
            e.preventDefault();
            if (!slot.uploading && !slot.dragging) {
              setSlot((prev) => ({ ...prev, dragging: true }));
            }
          }}
          onDragLeave={() => {
            if (slot.dragging) {
              setSlot((prev) => ({ ...prev, dragging: false }));
            }
          }}
          onDrop={handleDrop}
        >
          <div style={{ fontSize: '0.875rem', fontWeight: 500, color: 'var(--text-primary)' }}>
            {slot.dragging
              ? `Drop ${expectedExt.toUpperCase()} file here`
              : `Drag & drop ${expectedExt.toUpperCase()} here, or click to browse`}
          </div>
          <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)', marginTop: '0.25rem' }}>
            Direct multipart upload to object storage
          </div>
        </div>

        {slot.selectedFile && (
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: '0.75rem',
              padding: '0.625rem 0.75rem',
              background: 'var(--bg-subtle)',
              border: '1px solid var(--border-default)',
              borderRadius: 'var(--radius-sm)',
              flexWrap: 'wrap',
            }}
          >
            <div style={{ minWidth: 0 }}>
              <div style={{ fontSize: '0.8125rem', fontWeight: 500, color: 'var(--text-primary)' }}>
                {slot.selectedFile.name}
              </div>
              <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)' }}>
                {formatBytes(slot.selectedFile.size)}
              </div>
            </div>

            <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                disabled={slot.uploading}
                onClick={() => setSlot(INITIAL_SLOT)}
              >
                Remove
              </button>
              <button
                type="button"
                className="btn btn-primary btn-sm"
                disabled={slot.uploading}
                onClick={() => void handleUpload(fileType, slot, setSlot)}
              >
                {slot.uploading ? 'Uploading...' : slot.error ? 'Retry Upload' : 'Start Upload'}
              </button>
            </div>
          </div>
        )}

        {slot.progress && (
          <div>
            <div
              style={{
                height: '6px',
                backgroundColor: 'var(--bg-subtle)',
                borderRadius: '9999px',
                overflow: 'hidden',
              }}
            >
              <div
                style={{
                  width: `${slot.progress.percent}%`,
                  height: '100%',
                  backgroundColor: slot.error ? 'var(--status-err-dot)' : 'var(--accent-primary)',
                  transition: 'width 0.15s ease',
                }}
              />
            </div>
            <div
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                fontSize: '0.75rem',
                color: 'var(--text-muted)',
                marginTop: '0.375rem',
              }}
            >
              <span>{slot.progress.percent}%</span>
              <span className="mono">
                {formatBytes(slot.progress.loadedBytes)} / {formatBytes(slot.progress.totalBytes)}
              </span>
            </div>
          </div>
        )}

        {slot.error && <div className="alert-error">{slot.error}</div>}
      </section>
    );
  };

  return (
    <div style={{ display: 'grid', gap: '1.25rem' }}>
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(320px, 1fr))',
          gap: '1.25rem',
        }}
      >
        {renderSlot(
          '1. Leads CSV File',
          'Upload the raw prospect list containing companies, titles, and emails.',
          '.csv,text/csv',
          '.csv',
          'LEADS_CSV',
          csvSlot,
          setCsvSlot,
          csvInputRef,
        )}
        {renderSlot(
          '2. Ideal Customer Profile (ICP) PDF',
          'Upload your ICP criteria document used to generate qualification prompts.',
          '.pdf,application/pdf',
          '.pdf',
          'ICP_PDF',
          pdfSlot,
          setPdfSlot,
          pdfInputRef,
        )}
      </div>

      <section className="card">
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            marginBottom: '1rem',
          }}
        >
          <h3 className="card-title">Upload History</h3>
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={() => void loadFiles()}
            disabled={loadingList}
          >
            {loadingList ? 'Refreshing...' : 'Refresh'}
          </button>
        </div>

        {loadingList && <div className="skeleton" style={{ width: '100%', height: '48px' }} />}
        {!loadingList && listError && <div className="alert-error">{listError}</div>}
        {!loadingList && !listError && uploadedFiles.length === 0 && (
          <p style={{ color: 'var(--text-muted)', margin: 0, fontSize: '0.8125rem' }}>
            No files uploaded for this campaign yet.
          </p>
        )}
        {!loadingList && !listError && uploadedFiles.length > 0 && (
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Type</th>
                  <th>Filename</th>
                  <th>Size</th>
                  <th>Mode</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {uploadedFiles.map((file) => (
                  <tr key={file.id}>
                    <td style={{ fontSize: '0.8125rem', fontWeight: 500 }}>{file.fileType}</td>
                    <td style={{ fontSize: '0.8125rem' }}>{file.filename}</td>
                    <td className="mono" style={{ fontSize: '0.75rem', color: 'var(--text-secondary)' }}>
                      {formatBytes(file.sizeBytes)}
                    </td>
                    <td style={{ fontSize: '0.8125rem', color: 'var(--text-secondary)' }}>
                      {file.isMultipart ? 'Multipart' : 'Single PUT'}
                    </td>
                    <td>
                      <span className={`badge ${file.uploadStatus === 'UPLOADED' ? 'badge-ok' : ''}`}>
                        <span
                          className={`status-dot ${
                            file.uploadStatus === 'UPLOADED' ? 'status-dot-ok' : 'status-dot-muted'
                          }`}
                        />
                        {file.uploadStatus}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
