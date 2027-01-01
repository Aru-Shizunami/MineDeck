import { useEffect, useState } from 'react';
import {
  Activity,
  Terminal,
  Sliders,
  Users,
  Laptop,
  LogOut,
  Moon,
  Sun,
  Bell,
} from 'lucide-react';
import { useMineDeck } from './hooks/useMineDeck.ts';
import { AuthScreen } from './components/AuthScreen.tsx';
import { OverviewTab } from './components/OverviewTab.tsx';
import { TerminalTab } from './components/TerminalTab.tsx';
import { AdminTab } from './components/AdminTab.tsx';
import { PlayersTab } from './components/PlayersTab.tsx';
import { LaptopTab } from './components/LaptopTab.tsx';
import { NotificationsTab } from './components/NotificationsTab.tsx';
import { ErrorBoundary } from './components/ErrorBoundary.tsx';
import { getModeLabel, getStatusLabel } from './utils/format.ts';

type TabId = 'overview' | 'terminal' | 'admin' | 'players' | 'notifications' | 'laptop';

const BOTTOM_NAV_ITEMS: Array<{ id: TabId; label: string; icon: typeof Activity }> = [
  { id: 'overview', label: 'Ringkasan', icon: Activity },
  { id: 'terminal', label: 'Terminal', icon: Terminal },
  { id: 'admin', label: 'Admin', icon: Sliders },
  { id: 'players', label: 'Pemain', icon: Users },
  { id: 'laptop', label: 'Laptop', icon: Laptop },
];

const NAV_ITEMS: Array<{ id: TabId; label: string; icon: typeof Activity }> = [
  ...BOTTOM_NAV_ITEMS.slice(0, 4),
  { id: 'notifications', label: 'Notifikasi', icon: Bell },
  { id: 'laptop', label: 'Laptop', icon: Laptop },
];

export default function App() {
  const [activeTab, setActiveTab] = useState<TabId>('overview');
  const [darkMode, setDarkMode] = useState<boolean>(() => {
    const saved = window.localStorage.getItem('minedeck-theme');
    return saved ? saved === 'dark' : true;
  });

  useEffect(() => {
    document.documentElement.classList.toggle('dark', darkMode);
    window.localStorage.setItem('minedeck-theme', darkMode ? 'dark' : 'light');
  }, [darkMode]);

  const {
    authState,
    envPasscodeActive,
    snapshot,
    wsConnected,
    toast,
    latestAlert,
    notify,
    fetchSnapshot,
    setupPasscode,
    login,
    logout,
    changePasscode,
    sendAction,
    sendCommand,
    updateConfig,
    fetchAgentInfo,
    rotatePairingToken,
    downloadBridgeScript,
    clearLocalLogs,
    updateAlertSettings,
    registerFcmTokenBackend,
    unregisterFcmTokenBackend,
    fetchNotificationStatus,
    sendTestNotification,
  } = useMineDeck();

  if (authState === 'loading') {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-50 dark:bg-[#0B0F14] text-slate-500 dark:text-slate-400 text-sm">
        Memuat panel kontrol...
      </div>
    );
  }

  if (authState === 'setup_required' || authState === 'login_required') {
    return (
      <AuthScreen
        mode={authState}
        envPasscodeActive={envPasscodeActive}
        onSetup={setupPasscode}
        onLogin={login}
      />
    );
  }

  const currentTabMeta = NAV_ITEMS.find((i) => i.id === activeTab) || NAV_ITEMS[0];

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-[#0B0F14] text-slate-900 dark:text-slate-100 flex">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:flex lg:flex-col lg:w-60 lg:fixed lg:inset-y-0 lg:left-0 bg-white dark:bg-[#0F141C] border-r border-slate-200 dark:border-slate-800 z-30">
        <div className="h-16 px-6 flex items-center border-b border-slate-100 dark:border-slate-800/80">
          <span className="text-lg font-bold tracking-tight text-slate-900 dark:text-white whitespace-nowrap">
            MineDeck
          </span>
        </div>

        <nav className="flex-1 p-3 space-y-1" aria-label="Navigasi utama">
          {NAV_ITEMS.map(({ id, label, icon: Icon }) => {
            const active = activeTab === id;
            return (
              <button
                key={id}
                type="button"
                onClick={() => setActiveTab(id)}
                className={`w-full h-11 px-3.5 rounded-xl text-sm font-medium flex items-center gap-3 transition-colors cursor-pointer whitespace-nowrap ${
                  active
                    ? 'bg-emerald-500/12 text-emerald-700 dark:text-emerald-400'
                    : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800/70 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                <Icon className="w-[18px] h-[18px] shrink-0" />
                <span>{label}</span>
              </button>
            );
          })}
        </nav>

        <div className="p-4 border-t border-slate-100 dark:border-slate-800/80 space-y-3">
          {snapshot && (
            <div className="px-2 text-xs text-slate-500 dark:text-slate-400 space-y-0.5">
              <div className="font-medium text-slate-800 dark:text-slate-200 truncate">
                {snapshot.config.serverName}
              </div>
              <div>
                {getStatusLabel(snapshot.status)} · {getModeLabel(snapshot.config.mode)}
              </div>
            </div>
          )}
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setDarkMode((v) => !v)}
              aria-label={darkMode ? 'Beralih ke tema terang' : 'Beralih ke tema gelap'}
              className="flex-1 h-10 rounded-xl border border-slate-200 dark:border-slate-800 text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap"
            >
              {darkMode ? <Sun className="w-3.5 h-3.5" /> : <Moon className="w-3.5 h-3.5" />}
              <span>{darkMode ? 'Terang' : 'Gelap'}</span>
            </button>
            <button
              type="button"
              onClick={() => void logout()}
              aria-label="Keluar dari sesi"
              title="Keluar"
              className="h-10 w-10 rounded-xl border border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300 hover:text-red-500 hover:border-red-500/30 flex items-center justify-center cursor-pointer shrink-0"
            >
              <LogOut className="w-4 h-4" />
            </button>
          </div>
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex-1 flex flex-col min-w-0 lg:pl-60">
        {/* Compact Sticky Top Bar (<= 52px on mobile to honor 15% sticky cap) */}
        <header className="sticky top-0 z-30 h-[50px] lg:h-16 px-4 sm:px-6 lg:px-8 flex items-center justify-between gap-4 bg-white/90 dark:bg-[#0B0F14]/90 backdrop-blur-md border-b border-slate-200 dark:border-slate-800">
          <div className="flex items-center gap-3 min-w-0">
            <span className="lg:hidden text-base font-bold tracking-tight text-slate-900 dark:text-white whitespace-nowrap shrink-0">
              MineDeck
            </span>
            <h1 className="hidden lg:block text-lg font-semibold text-slate-900 dark:text-white whitespace-nowrap">
              {currentTabMeta.label}
            </h1>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {snapshot && (
              <span className="text-xs text-slate-500 dark:text-slate-400 whitespace-nowrap truncate max-w-[160px] sm:max-w-none">
                {getStatusLabel(snapshot.status)}
                <span className="hidden sm:inline"> · {getModeLabel(snapshot.config.mode)}</span>
              </span>
            )}
            <button
              type="button"
              onClick={() => setActiveTab('notifications')}
              aria-label="Buka notifikasi push"
              className={`h-9 w-9 rounded-lg flex items-center justify-center relative cursor-pointer transition-colors ${
                activeTab === 'notifications'
                  ? 'text-emerald-600 dark:text-emerald-400 bg-emerald-500/12'
                  : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
              }`}
            >
              <Bell className="w-4 h-4" />
              {snapshot && snapshot.alerts.length > 0 && (
                <span className="absolute top-1.5 right-1.5 w-2 h-2 rounded-full bg-emerald-500" aria-hidden="true" />
              )}
            </button>
            <button
              type="button"
              onClick={() => setDarkMode((v) => !v)}
              aria-label="Ubah tema"
              className="lg:hidden h-9 w-9 rounded-lg flex items-center justify-center text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              {darkMode ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
            </button>
          </div>
        </header>

        {/* Scrollable Workspace */}
        <main className="flex-1 w-full max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 py-5 pb-24 lg:py-6 lg:pb-10">
          {!snapshot ? (
            <div className="py-16 text-center space-y-4">
              <p className="text-sm text-slate-500 dark:text-slate-400">
                Menghubungkan ke server secara real-time...
              </p>
              <div className="flex items-center justify-center gap-3">
                <button
                  type="button"
                  onClick={() => void fetchSnapshot()}
                  className="h-10 px-4 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold cursor-pointer"
                >
                  Muat Ulang Data
                </button>
                <button
                  type="button"
                  onClick={() => void logout()}
                  className="h-10 px-4 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                >
                  Kembali ke Login
                </button>
              </div>
            </div>
          ) : activeTab === 'overview' ? (
            <OverviewTab
              snapshot={snapshot}
              wsConnected={wsConnected}
              onAction={sendAction}
              onOpenTerminal={() => setActiveTab('terminal')}
              onOpenLaptop={() => setActiveTab('laptop')}
              onOpenPlayers={() => setActiveTab('players')}
            />
          ) : activeTab === 'terminal' ? (
            <TerminalTab
              snapshot={snapshot}
              onSendCommand={sendCommand}
              onClearLogs={clearLocalLogs}
            />
          ) : activeTab === 'admin' ? (
            <AdminTab snapshot={snapshot} onSendCommand={sendCommand} />
          ) : activeTab === 'players' ? (
            <PlayersTab snapshot={snapshot} onSendCommand={sendCommand} />
          ) : activeTab === 'notifications' ? (
            <ErrorBoundary>
              <NotificationsTab
                snapshot={snapshot}
                latestAlert={latestAlert}
                onUpdateAlertSettings={updateAlertSettings}
                onRegisterTokenBackend={registerFcmTokenBackend}
                onUnregisterTokenBackend={unregisterFcmTokenBackend}
                onFetchStatus={fetchNotificationStatus}
                onSendTest={sendTestNotification}
                onNotify={notify}
              />
            </ErrorBoundary>
          ) : (
            <LaptopTab
              snapshot={snapshot}
              envPasscodeActive={envPasscodeActive}
              darkMode={darkMode}
              onToggleDarkMode={() => setDarkMode((v) => !v)}
              onUpdateConfig={updateConfig}
              onFetchAgentInfo={fetchAgentInfo}
              onRotateToken={rotatePairingToken}
              onDownloadBridge={downloadBridgeScript}
              onChangePasscode={changePasscode}
              onLogout={logout}
            />
          )}
        </main>
      </div>

      {/* Mobile Fixed Bottom Navigation (58px + safe area) */}
      <nav
        aria-label="Navigasi bawah"
        className="lg:hidden fixed bottom-0 left-0 right-0 z-40 bg-white/95 dark:bg-[#0F141C]/95 backdrop-blur-md border-t border-slate-200 dark:border-slate-800 pb-safe"
      >
        <div className="grid grid-cols-5 h-[58px]">
          {BOTTOM_NAV_ITEMS.map(({ id, label, icon: Icon }) => {
            const active = activeTab === id;
            return (
              <button
                key={id}
                type="button"
                onClick={() => setActiveTab(id)}
                className={`min-h-[44px] flex flex-col items-center justify-center gap-0.5 transition-colors cursor-pointer ${
                  active
                    ? 'text-emerald-600 dark:text-emerald-400'
                    : 'text-slate-500 dark:text-slate-400'
                }`}
              >
                <Icon className="w-5 h-5" />
                <span className="text-[10px] font-medium whitespace-nowrap">{label}</span>
              </button>
            );
          })}
        </div>
      </nav>

      {/* Transient Toast Notification */}
      {toast && (
        <div
          role="status"
          className={`fixed z-50 left-4 right-4 sm:left-auto sm:right-6 bottom-[72px] lg:bottom-6 sm:max-w-sm px-4 py-3 rounded-xl border text-xs font-medium shadow-xl backdrop-blur-md ${
            toast.kind === 'error'
              ? 'bg-red-950/90 border-red-500/40 text-red-100'
              : 'bg-slate-900/95 border-slate-700 text-slate-100'
          }`}
        >
          {toast.text}
        </div>
      )}
    </div>
  );
}
