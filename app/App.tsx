import { ChatBubbleIcon, GearIcon, PersonGridIcon } from './components/Icons.tsx';
import { CharactersTab } from './screens/CharactersTab.tsx';
import { ChatScreen } from './screens/ChatScreen.tsx';
import { ChatsTab } from './screens/ChatsTab.tsx';
import { SettingsTab } from './screens/SettingsTab.tsx';
import { AppProvider, useApp } from './state/AppContext.tsx';

function RootShell() {
  const { activeTab, setActiveTab, activeChat, toast } = useApp();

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
        >
          {toast.message}
        </div>
      )}
    </div>
  );
}

export function App() {
  return (
    <AppProvider>
      <RootShell />
    </AppProvider>
  );
}
