import { Component, type ErrorInfo, type ReactNode } from 'react';
import { recordDebugLog } from './bridge/debugLog.ts';
import { ChatBubbleIcon, GearIcon, PersonGridIcon } from './components/Icons.tsx';
import { CharactersTab } from './screens/CharactersTab.tsx';
import { ChatScreen } from './screens/ChatScreen.tsx';
import { ChatsTab } from './screens/ChatsTab.tsx';
import { SettingsTab } from './screens/SettingsTab.tsx';
import { AppProvider, useApp } from './state/AppContext.tsx';

class ErrorBoundary extends Component<
  { children: ReactNode },
  { hasError: boolean; message: string }
> {
  state = { hasError: false, message: '' };

  static getDerivedStateFromError(error: Error) {
    return { hasError: true, message: error.message || '界面加载出现意外' };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('AppleTavern UI error:', error, info);
    recordDebugLog(
      'error',
      'ui.error_boundary',
      `${error.message || 'UI crash'} | ${(info.componentStack || '').slice(0, 600)}`,
    );
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="empty-state" style={{ paddingTop: '24vh' }}>
          <h2 className="empty-state-title">界面遇到一点小状况</h2>
          <p className="empty-state-desc">{this.state.message}</p>
          <button
            type="button"
            className="apple-btn-primary"
            onClick={() => window.location.reload()}
          >
            重新加载界面
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}

function RootShell() {
  const { activeTab, setActiveTab, activeChat, toast, dismissToast } = useApp();

  return (
    <div className="app-shell">
      {activeTab === 'chats' && <ChatsTab />}
      {activeTab === 'characters' && <CharactersTab />}
      {activeTab === 'settings' && <SettingsTab />}

      {!activeChat && (
        <div className="floating-tab-bar-wrap">
          <nav className="floating-tab-bar apple-glass" aria-label="主导航">
            <button
              type="button"
              className={`floating-tab-item ${activeTab === 'chats' ? 'active' : ''}`}
              onClick={() => setActiveTab('chats')}
            >
              <ChatBubbleIcon size={20} />
              <span className="floating-tab-label">对话</span>
            </button>

            <button
              type="button"
              className={`floating-tab-item ${activeTab === 'characters' ? 'active' : ''}`}
              onClick={() => setActiveTab('characters')}
            >
              <PersonGridIcon size={20} />
              <span className="floating-tab-label">角色</span>
            </button>

            <button
              type="button"
              className={`floating-tab-item ${activeTab === 'settings' ? 'active' : ''}`}
              onClick={() => setActiveTab('settings')}
            >
              <GearIcon size={20} />
              <span className="floating-tab-label">设置</span>
            </button>
          </nav>
        </div>
      )}

      {activeChat && <ChatScreen />}

      {toast && (
        <div
          className={`apple-toast apple-glass ${toast.isError ? 'error' : ''}`}
          role="status"
          onClick={dismissToast}
        >
          {toast.message}
        </div>
      )}
    </div>
  );
}

export function App() {
  return (
    <ErrorBoundary>
      <AppProvider>
        <RootShell />
      </AppProvider>
    </ErrorBoundary>
  );
}
