import { useState, useEffect, useRef } from 'react';
import type { AppSection } from './adb/types';
import { ConnectionGate } from './components/ConnectionGate';
import { NavigationRail } from './components/NavigationRail';
import { SnackbarHost } from './components/SnackbarHost';
import { TopAppBar } from './components/TopAppBar';
import { TransferDrawer } from './components/TransferDrawer';
import { TerminalPage } from './features/terminal/TerminalPage';
import { AppManagerPage } from './features/apps/AppManagerPage';
import { DeviceDetailsPage } from './features/details/DeviceDetailsPage';
import { FileManagerPage } from './features/files/FileManagerPage';
import { OverviewPage } from './features/overview/OverviewPage';
import { ShizukuPage } from './features/shizuku/ShizukuPage';
import { TelemetryPage } from './features/telemetry/TelemetryPage';
import { I18nProvider, useI18n } from './i18n';
import { AdbProvider, useAdb } from './state/adb-context';
import { SnackbarProvider } from './state/snackbar-context';
import { ThemeProvider } from './state/theme';
import { TransferProvider, useTransfers } from './state/transfer-context';

function SessionWorkspace() {
  const { client } = useAdb();
  return (
    <TransferProvider key={client?.transportInfo.sessionId ?? 'disconnected'}>
      <WorkspaceShell />
    </TransferProvider>
  );
}

function WorkspaceShell() {
  const { phase, client, selectedUserId, overview } = useAdb();
  const { drawerOpen, activeCount, setDrawerOpen } = useTransfers();
  const { t } = useI18n();
  const [activeSection, setActiveSection] = useState<AppSection>('overview');
  const [shellRunning, setShellRunning] = useState(false);
  const [railExpanded, setRailExpanded] = useState(false);
  const prevSectionRef = useRef<AppSection>(activeSection);

  useEffect(() => {
    if (prevSectionRef.current !== activeSection) {
      prevSectionRef.current = activeSection;
      if (drawerOpen && activeCount === 0) {
        setDrawerOpen(false);
      }
    }
  }, [activeSection, activeCount, drawerOpen, setDrawerOpen]);

  useEffect(() => {
    const query = matchMedia('(max-width: 760px)');
    const collapse = () => {
      if (query.matches) setRailExpanded(false);
      else document.querySelector<HTMLElement>('#nav-more:popover-open')?.hidePopover();
    };
    query.addEventListener('change', collapse);
    return () => query.removeEventListener('change', collapse);
  }, []);

  const isConnected = phase === 'connected' && client !== null;

  return (
    <div className="app-shell" data-connected={isConnected}>
      {isConnected && (
        <NavigationRail
          activeSection={activeSection}
          onSelectSection={setActiveSection}
          expanded={railExpanded}
          shellRunning={shellRunning}
          onToggleExpand={() => setRailExpanded((prev) => !prev)}
        />
      )}

      <div className="app-main">
        <div className="workspace-frame">
          <TopAppBar activeSection={activeSection} />
          {isConnected && (
            <TerminalPage active={activeSection === 'terminal'} client={client}
              onNavigate={setActiveSection} onRunning={setShellRunning} />
          )}
          {activeSection !== 'terminal' && <main className="workspace-body" key={activeSection}>
            {!isConnected ? (
              <ConnectionGate />
            ) : activeSection === 'overview' ? (
              <OverviewPage onNavigate={setActiveSection} shellRunning={shellRunning} />
            ) : activeSection === 'details' ? (
              <DeviceDetailsPage key={selectedUserId} onNavigate={setActiveSection} />
            ) : activeSection === 'files' ? (
              <FileManagerPage />
            ) : !overview ? (
              <OverviewPage onNavigate={setActiveSection} shellRunning={shellRunning} />
            ) : selectedUserId < 0 && activeSection !== 'shizuku' ? (
              <div className="page-container">
                <p className="notice-banner notice-banner--warning" role="alert">{t.apps.userUnknown}</p>
                <OverviewPage onNavigate={setActiveSection} shellRunning={shellRunning} />
              </div>
            ) : activeSection === 'telemetry' ? (
              <TelemetryPage key={selectedUserId} onNavigate={setActiveSection} />
            ) : activeSection === 'shizuku' ? (
              <ShizukuPage />
            ) : (
              <AppManagerPage key={selectedUserId} />
            )}
          </main>}
        </div>
      </div>

      <TransferDrawer />
      <SnackbarHost />
    </div>
  );
}

export function App() {
  return (
    <ThemeProvider>
      <I18nProvider>
        <SnackbarProvider>
          <AdbProvider>
            <SessionWorkspace />
          </AdbProvider>
        </SnackbarProvider>
      </I18nProvider>
    </ThemeProvider>
  );
}
