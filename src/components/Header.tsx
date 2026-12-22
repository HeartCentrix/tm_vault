import { useState, useEffect, useRef, useSyncExternalStore } from 'react';
import { useNavigate } from 'react-router-dom';
import { getDataSources } from '../services/datasource';
import type { DataSourceType } from '../services/datasource';
import { MicrosoftLogo, AzureLogo } from './BrandLogos';
import VersionBadge from './VersionBadge';
import './Header.css';

declare global {
  interface Window {
    tmTheme: {
      current: () => 'dark' | 'light';
      subscribe: (listener: () => void) => () => void;
      choose: (value: 'dark' | 'light' | 'system') => void;
    };
  }
}

interface HeaderProps {
  selectedSource: DataSourceType | null;
  onSelectSource: (source: DataSourceType | null) => void;
  onOpenAddSource: () => void;
  onOpenNavigation?: () => void;
}

export default function Header({ selectedSource, onSelectSource, onOpenAddSource, onOpenNavigation }: HeaderProps) {
  const navigate = useNavigate();
  const [isDropdownOpen, setIsDropdownOpen] = useState(false);
  const [isUserMenuOpen, setIsUserMenuOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [dataSources, setDataSources] = useState<DataSourceType[]>([]);
  const theme = useSyncExternalStore(window.tmTheme.subscribe, window.tmTheme.current);
  const toggleTheme = () => window.tmTheme.choose(theme === 'dark' ? 'light' : 'dark');
  const sourceTrigger = useRef<HTMLButtonElement>(null);
  const accountTrigger = useRef<HTMLButtonElement>(null);
  const dropdownRef = useRef<HTMLDivElement>(null);
  const userMenuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    getDataSources().then(setDataSources).catch(console.error);
  }, []);

  const displaySourceName = selectedSource?.name || 'All data sources';
  const filteredDataSources = dataSources.filter(ds =>
    ds.name.toLowerCase().includes(searchQuery.toLowerCase())
  );

  const selectAllDataSources = () => {
    onSelectSource(null);
    localStorage.removeItem('selected_datasource');
    setIsDropdownOpen(false);
    navigate('/tenants');
  };

  const selectDataSource = (source: DataSourceType) => {
    onSelectSource(source);
    localStorage.setItem('selected_datasource', JSON.stringify({ id: source.id, type: source.type, name: source.name, status: source.status }));
    setIsDropdownOpen(false);
    navigate(`/tenants/${source.id}/${source.type}/overview`);
  };

  const toggleDropdown = () => {
    setIsDropdownOpen(!isDropdownOpen);
  };

  const toggleUserMenu = () => {
    setIsUserMenuOpen(!isUserMenuOpen);
  };

  const dismissSources = () => {
    sourceTrigger.current?.focus();
    setIsDropdownOpen(false);
  };

  const dismissAccount = () => {
    accountTrigger.current?.focus();
    setIsUserMenuOpen(false);
  };

  // Close dropdowns on outside click
  useEffect(() => {
    function handleClickOutside(event: MouseEvent) {
      if (dropdownRef.current && !dropdownRef.current.contains(event.target as Node)) {
        setIsDropdownOpen(false);
      }
      if (userMenuRef.current && !userMenuRef.current.contains(event.target as Node)) {
        setIsUserMenuOpen(false);
      }
    }
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  return (
      <header className="header">
        {onOpenNavigation && (
          <button type="button" className="nav-open" aria-label="Open navigation" aria-haspopup="dialog"
            onClick={onOpenNavigation}>
            <svg aria-hidden="true" width="22" height="22" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2">
              <path d="M3 5h18M3 12h18M3 19h18" />
            </svg>
          </button>
        )}
        <div className="header-left">
          <div className="data-source-selector" ref={dropdownRef}
            onBlur={e => { if (!e.currentTarget.contains(e.relatedTarget)) setIsDropdownOpen(false); }}
            onKeyDown={e => { if (e.key === 'Escape' && isDropdownOpen) dismissSources(); }}>
            <button className="selector-btn" ref={sourceTrigger} onClick={toggleDropdown}
              aria-label={`Choose data source, ${displaySourceName}`} aria-expanded={isDropdownOpen}
              aria-controls={isDropdownOpen ? 'source-picker' : undefined}>
              <svg className="home-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <path d="M3 9l9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>
                <polyline points="9 22 9 12 15 12 15 22"/>
              </svg>
              <span className="source-name">{displaySourceName}</span>
              <svg className={`dropdown-arrow ${isDropdownOpen ? 'open' : ''}`} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <polyline points="6 9 12 15 18 9"/>
              </svg>
            </button>

            {isDropdownOpen && (
              <div className="dropdown-menu" id="source-picker">
                {selectedSource && (
                  <div className="dropdown-header">
                    <div className={`header-icon ${selectedSource.type === 'azure' ? 'azure' : 'microsoft'}`}>
                      {selectedSource.type === 'azure' ? <AzureLogo /> : <MicrosoftLogo />}
                    </div>
                    <span className="header-tenant-name">{selectedSource.name}</span>
                    <button className="collapse-btn" aria-label="Clear data source selection" onClick={selectAllDataSources}>
                      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                        <polyline points="18 15 12 9 6 15"/>
                      </svg>
                    </button>
                  </div>
                )}

                <div className="dropdown-search">
                  <input
                    type="text"
                    aria-label="Filter data sources" placeholder="Search"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                  />
                </div>

                <div className="dropdown-section">
                  <button
                    className={`dropdown-item ${!selectedSource ? 'active' : ''}`}
                    onClick={selectAllDataSources}
                  >
                    <svg className="home-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                      <path d="M3 9l9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>
                      <polyline points="9 22 9 12 15 12 15 22"/>
                    </svg>
                    <span>All data sources</span>
                  </button>
                </div>

                {filteredDataSources.length > 0 && (
                  <div className="dropdown-section">
                    <div className="dropdown-label">Data sources</div>
                    {filteredDataSources.map((source) => (
                      <button
                        key={`${source.id}-${source.type}`}
                        aria-label={`Open ${source.name} ${source.type === 'm365' ? 'Microsoft 365' : 'Azure'}`}
                        className={`dropdown-item ${selectedSource?.id === source.id && selectedSource?.type === source.type ? 'active' : ''}`}
                        onClick={() => selectDataSource(source)}
                      >
                        {source.type === 'm365' ? (
                          <span className="source-icon microsoft">
                            <MicrosoftLogo />
                          </span>
                        ) : source.type === 'azure' ? (
                          <span className="source-icon azure">
                            <AzureLogo />
                          </span>
                        ) : null}
                        <span>{source.name}</span>
                        {source.status === 'DISCOVERING' && (
                          <span className="status-badge discovering">Discovering</span>
                        )}
                        {source.status === 'ACTIVE' && (
                          <span className="status-badge active">Active</span>
                        )}
                      </button>
                    ))}
                  </div>
                )}

                <div className="dropdown-section">
                  <button className="dropdown-item add-source" aria-haspopup="dialog" onClick={() => {
                    dismissSources();
                    onOpenAddSource();
                  }}>
                    <svg className="add-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                      <line x1="12" y1="5" x2="12" y2="19"/>
                      <line x1="5" y1="12" x2="19" y2="12"/>
                    </svg>
                    <span>Add data source</span>
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>

        <div className="header-right">
          <VersionBadge />
          <button
            className="icon-btn theme-toggle-btn"
            onClick={toggleTheme}
            aria-label={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
            title={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
          >
            {theme === 'dark' ? (
              <svg className="theme-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
                <circle cx="12" cy="12" r="4"/>
                <path d="M12 2v2"/><path d="M12 20v2"/>
                <path d="m4.93 4.93 1.41 1.41"/><path d="m17.66 17.66 1.41 1.41"/>
                <path d="M2 12h2"/><path d="M20 12h2"/>
                <path d="m6.34 17.66-1.41 1.41"/><path d="m19.07 4.93-1.41 1.41"/>
              </svg>
            ) : (
              <svg className="theme-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
                <path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/>
              </svg>
            )}
          </button>

          <div className="user-menu" ref={userMenuRef}
            onBlur={e => { if (!e.currentTarget.contains(e.relatedTarget)) setIsUserMenuOpen(false); }}
            onKeyDown={e => { if (e.key === 'Escape' && isUserMenuOpen) dismissAccount(); }}>
            <button className="avatar" onClick={toggleUserMenu} aria-label="Account options"
              ref={accountTrigger} aria-expanded={isUserMenuOpen}
              aria-controls={isUserMenuOpen ? 'account-options' : undefined}>
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/>
                <circle cx="12" cy="7" r="4"/>
              </svg>
            </button>

            {isUserMenuOpen && (
              <div className="user-dropdown" id="account-options">
                <div className="user-info">
                  <div className="user-name">{(() => { try { return JSON.parse(localStorage.getItem('user') || '{}').name || 'User'; } catch { return 'User'; } })()}</div>
                  <div className="user-email">{(() => { try { return JSON.parse(localStorage.getItem('user') || '{}').email || ''; } catch { return ''; } })()}</div>
                </div>
                <div className="dropdown-divider"></div>
                <button className="use-system-theme" onClick={() => {
                  window.tmTheme.choose('system');
                  dismissAccount();
                }}>Use system theme</button>
                <button className="logout-item" onClick={() => {
                  localStorage.removeItem('access_token');
                  localStorage.removeItem('refresh_token');
                  window.location.href = '/signin';
                }}>
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                    <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/>
                    <polyline points="16 17 21 12 16 7"/>
                    <line x1="21" y1="12" x2="9" y2="12"/>
                  </svg>
                  <span>Logout</span>
                </button>
              </div>
            )}
          </div>
        </div>
      </header>
  );
}
