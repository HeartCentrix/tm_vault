import { useState, useEffect, useRef, useSyncExternalStore } from 'react';
import { Outlet, useLocation } from 'react-router-dom';
import Sidebar from './Sidebar';
import Header from './Header';
import ServiceNav from './ServiceNav';
import AddDataSourceModal from './AddDataSourceModal';
import { useTrackNavigation } from '../hooks/useTrackNavigation';
import { getDataSources, type DataSourceType } from '../services/datasource';
import './Layout.css';

const compactQuery = '(max-width: 900px)';
function watchWidth(update: () => void) {
  const media = window.matchMedia(compactQuery);
  media.addEventListener('change', update);
  return () => media.removeEventListener('change', update);
}

export default function Layout() {
  useTrackNavigation();
  const compact = useSyncExternalStore(watchWidth, () => window.matchMedia(compactQuery).matches);
  const drawer = useRef<HTMLDialogElement>(null);

  const location = useLocation();
  const [source, setSelectedSource] = useState<DataSourceType | null>(() => {
    const raw = localStorage.getItem('selected_datasource');
    if (!raw) return null;
    try {
      const parsed = JSON.parse(raw) as DataSourceType;
      if (parsed && parsed.id && parsed.name && (parsed.type === 'm365' || parsed.type === 'azure')) {
        return parsed;
      }
      return null;
    } catch {
      return null;
    }
  });
  const [isAddSourceModalOpen, setIsAddSourceModalOpen] = useState(false);

  // A delayed lookup for an earlier route must never relabel this tenant.
  const [, tenantId, serviceType] = location.pathname.match(/^\/tenants\/([^/]+)\/([^/]+)/) ?? [];
  const selectedSource = source?.id === tenantId && source?.type === serviceType ? source : null;
  useEffect(() => {
    if (!tenantId || !serviceType) return;
    let active = true;
    getDataSources().then(sources => {
      if (active) setSelectedSource(sources.find(s => s.id === tenantId && s.type === serviceType) ?? null);
    }).catch(console.error);
    return () => { active = false; };
  }, [tenantId, serviceType]);

  return (
    <>
      <a className="skip-nav" href="#main-content">Skip to main content</a>
      {compact ? (
        <dialog className="nav-drawer" aria-label="Main navigation" ref={drawer}
          onClick={event => { if (event.target === event.currentTarget) drawer.current?.close(); }}>
          <button type="button" className="nav-close" aria-label="Close navigation"
            onClick={() => drawer.current?.close()}>×</button>
          <Sidebar onNavigate={() => drawer.current?.close()} />
        </dialog>
      ) : <Sidebar />}
      <Header
        onOpenNavigation={compact ? () => drawer.current?.showModal() : undefined}
        selectedSource={selectedSource}
        onSelectSource={setSelectedSource}
        onOpenAddSource={() => setIsAddSourceModalOpen(true)}
      />
      <main id="main-content" tabIndex={-1} className="main-content">
        <ServiceNav />
        <Outlet />
      </main>

      {isAddSourceModalOpen && (
        <AddDataSourceModal onClose={() => setIsAddSourceModalOpen(false)} />
      )}
    </>
  );
}
