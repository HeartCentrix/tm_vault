import { useLayoutEffect, useRef, useState } from 'react';
import { authService } from '../services/auth';
import { MicrosoftLogo, AzureLogo } from './BrandLogos';

interface AddDataSourceModalProps {
  onClose: () => void;
}

export default function AddDataSourceModal({ onClose }: AddDataSourceModalProps) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [error, setError] = useState('');
  useLayoutEffect(() => {
    const node = dialog.current;
    node?.showModal();
    return () => node?.close();
  }, []);

  const handleM365Connect = async () => {
    try {
      const { url } = await authService.getDatasourceUrl();
      window.location.href = url;
    } catch {
      setError('Could not connect to M365. Please try again.');
    }
  };

  const handleAzureConnect = async () => {
    try {
      const { url } = await authService.getAzureDatasourceUrl();
      window.location.href = url;
    } catch {
      setError('Could not connect to Azure. Please try again.');
    }
  };

  return (
    <dialog ref={dialog} className="modal-overlay source-dialog" onCancel={onClose}
      aria-labelledby="source-dialog-title" onClick={event => {
        if (event.target === event.currentTarget) onClose();
      }}>
      <div className="modal-content">
        <button className="modal-close" aria-label="Close add data source" onClick={onClose}>
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
            <line x1="18" y1="6" x2="6" y2="18"/>
            <line x1="6" y1="6" x2="18" y2="18"/>
          </svg>
        </button>

        <div className="modal-header">
          <h3 id="source-dialog-title" className="modal-title">Add Data Source</h3>
        </div>

        <div className="modal-body">
          {error && <p role="alert">{error}</p>}
          <div className="data-sources-grid">
            <div className="data-source-item">
              <div className="source-logo microsoft365">
                <MicrosoftLogo size={48} />
              </div>
              <span className="source-name">Microsoft 365</span>
              <button className="source-btn microsoft" aria-label="Connect Microsoft 365" onClick={handleM365Connect}>Connect</button>
            </div>

            <div className="data-source-item">
              <div className="source-logo azure">
                <AzureLogo size={48} />
              </div>
              <span className="source-name">Azure</span>
              <button className="source-btn azure" aria-label="Connect Azure" onClick={handleAzureConnect}>Connect</button>
            </div>
          </div>
        </div>
      </div>
    </dialog>
  );
}
