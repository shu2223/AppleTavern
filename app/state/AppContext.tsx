import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
  type Dispatch,
  type ReactNode,
  type SetStateAction,
} from 'react';
import { hostBridge } from '../bridge/hostBridge.ts';
import type {
  AppPreferences,
  CharacterCard,
  ChatSession,
  ChatSummary,
  DialoguePreset,
  IosPolicyCapabilities,
  ModelConnectionProfile,
  PersonaItem,
  WorldBook,
} from '../domain/types.ts';
import { DEFAULT_APP_PREFERENCES, FONT_SCALE_STEPS } from '../domain/types.ts';

export type RootTab = 'chats' | 'characters' | 'settings';

interface ToastState {
  message: string;
  isError: boolean;
}

interface AppContextValue {
  loading: boolean;
  version: string;
  activeTab: RootTab;
  setActiveTab: (tab: RootTab) => void;
  preferences: AppPreferences;
  updatePreferences: (patch: Partial<AppPreferences>) => Promise<void>;
  characters: CharacterCard[];
  summaries: ChatSummary[];
  personas: PersonaItem[];
  worldBooks: WorldBook[];
  presets: DialoguePreset[];
  connections: ModelConnectionProfile[];
  policy: IosPolicyCapabilities;
  activeChat: ChatSession | null;
  openChat: (characterId: string, fileName?: string) => Promise<void>;
  startNewChatWithCharacter: (character: CharacterCard, greeting?: string) => Promise<void>;
  closeChat: () => void;
  setActiveChat: Dispatch<SetStateAction<ChatSession | null>>;
  togglePinChat: (characterId: string, fileName: string) => Promise<void>;
  deleteChatSummary: (characterId: string, fileName: string) => Promise<void>;
  saveCharacter: (card: CharacterCard) => Promise<CharacterCard>;
  deleteCharacter: (characterId: string) => Promise<void>;
  importCharacterFromPicker: () => Promise<void>;
  saveWorldBook: (book: WorldBook) => Promise<void>;
  deleteWorldBook: (name: string) => Promise<void>;
  savePreset: (preset: DialoguePreset) => Promise<void>;
  deletePreset: (name: string) => Promise<void>;
  savePersonas: (next: PersonaItem[]) => Promise<void>;
  saveConnection: (conn: ModelConnectionProfile, apiKeyPlain?: string) => Promise<void>;
  deleteConnection: (id: string) => Promise<void>;
  refreshAll: () => Promise<void>;
  showToast: (message: string, isError?: boolean) => void;
  toast: ToastState | null;
}

const AppContext = createContext<AppContextValue | null>(null);

export function AppProvider({ children }: { children: ReactNode }) {
  const [loading, setLoading] = useState(true);
  const [version, setVersion] = useState('1.0.1');
  const [activeTab, setActiveTab] = useState<RootTab>('chats');
  const [preferences, setPreferences] = useState<AppPreferences>(DEFAULT_APP_PREFERENCES);
  const [characters, setCharacters] = useState<CharacterCard[]>([]);
  const [summaries, setSummaries] = useState<ChatSummary[]>([]);
  const [personas, setPersonas] = useState<PersonaItem[]>([]);
  const [worldBooks, setWorldBooks] = useState<WorldBook[]>([]);
  const [presets, setPresets] = useState<DialoguePreset[]>([]);
  const [connections, setConnections] = useState<ModelConnectionProfile[]>([]);
  const [policy, setPolicy] = useState<IosPolicyCapabilities>({
    availableSources: ['openai', 'claude', 'makersuite'],
    allowEndpointOverrides: true,
    allowExternalImport: true,
  });
  const [activeChat, setActiveChat] = useState<ChatSession | null>(null);
  const [toast, setToast] = useState<ToastState | null>(null);

  const showToast = useCallback((message: string, isError = false) => {
    setToast({ message, isError });
    window.setTimeout(() => {
      setToast((prev) => (prev?.message === message ? null : prev));
    }, 2800);
  }, []);

  const applyThemeAndFont = useCallback((prefs: AppPreferences) => {
    document.documentElement.setAttribute('data-theme', prefs.theme);
    const scale = FONT_SCALE_STEPS[prefs.fontScaleIndex] ?? 1;
    document.documentElement.style.setProperty('--app-font-scale', String(scale));
    const isDark =
      prefs.theme === 'dark' ||
      (prefs.theme === 'system' &&
        window.matchMedia?.('(prefers-color-scheme: dark)').matches);
    void hostBridge.syncNativeBackdrop(Boolean(isDark));
  }, []);

  const refreshAll = useCallback(async () => {
    try {
      const data = await hostBridge.loadInitialData();
      setPreferences(data.preferences);
      applyThemeAndFont(data.preferences);
      setCharacters(data.characters);
      setSummaries(data.summaries);
      setPersonas(data.personas);
      setWorldBooks(data.worldBooks);
      setPresets(data.presets);
      setConnections(data.connections);
      setPolicy(data.policy);
      setVersion(data.version);
    } catch (err) {
      showToast(err instanceof Error ? err.message : '加载数据失败', true);
    } finally {
      setLoading(false);
    }
  }, [applyThemeAndFont, showToast]);

  useEffect(() => {
    void refreshAll();
  }, [refreshAll]);

  useEffect(() => {
    if (preferences.theme !== 'system' || !window.matchMedia) return;
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const onChange = (e: MediaQueryListEvent) => {
      void hostBridge.syncNativeBackdrop(e.matches);
    };
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, [preferences.theme]);

  const updatePreferences = useCallback(
    async (patch: Partial<AppPreferences>) => {
      const next = { ...preferences, ...patch };
      setPreferences(next);
      applyThemeAndFont(next);
      try {
        await hostBridge.savePreferences(next);
      } catch (err) {
        showToast(err instanceof Error ? err.message : '保存设置失败', true);
      }
    },
    [applyThemeAndFont, preferences, showToast],
  );

  const startNewChatWithCharacter = useCallback(
    async (character: CharacterCard, greeting?: string) => {
      try {
        const activePersona =
          personas.find((p) => p.id === preferences.activePersonaId) ??
          personas.find((p) => p.isDefault) ??
          personas[0];
        const session = await hostBridge.createChat(
          character,
          activePersona?.name || '我',
          greeting,
        );
        setActiveChat(session);
        await refreshAll();
      } catch (err) {
        showToast(err instanceof Error ? err.message : '新建对话失败', true);
      }
    },
    [personas, preferences.activePersonaId, refreshAll, showToast],
  );

  const openChat = useCallback(
    async (characterId: string, fileName?: string) => {
      try {
        if (fileName) {
          const session = await hostBridge.getChat(characterId, fileName);
          setActiveChat(session);
          return;
        }
        const existing = summaries.find((s) => s.characterId === characterId);
        if (existing) {
          const session = await hostBridge.getChat(characterId, existing.fileName);
          setActiveChat(session);
          return;
        }
        const char = characters.find((c) => c.id === characterId);
        if (char) {
          await startNewChatWithCharacter(char);
        }
      } catch (err) {
        showToast(err instanceof Error ? err.message : '打开对话失败', true);
      }
    },
    [characters, showToast, startNewChatWithCharacter, summaries],
  );

  const closeChat = useCallback(() => {
    setActiveChat(null);
    void refreshAll();
  }, [refreshAll]);

  const togglePinChat = useCallback(
    async (characterId: string, fileName: string) => {
      const exists = preferences.pinnedChats.some(
        (p) => p.characterId === characterId && p.fileName === fileName,
      );
      const nextPinned = exists
        ? preferences.pinnedChats.filter(
            (p) => !(p.characterId === characterId && p.fileName === fileName),
          )
        : [{ characterId, fileName }, ...preferences.pinnedChats];
      await updatePreferences({ pinnedChats: nextPinned });
      await refreshAll();
    },
    [preferences.pinnedChats, refreshAll, updatePreferences],
  );

  const deleteChatSummary = useCallback(
    async (characterId: string, fileName: string) => {
      try {
        await hostBridge.deleteChat(characterId, fileName);
        await refreshAll();
        showToast('已删除对话');
      } catch (err) {
        showToast(err instanceof Error ? err.message : '删除对话失败', true);
      }
    },
    [refreshAll, showToast],
  );

  const saveCharacter = useCallback(
    async (card: CharacterCard) => {
      const saved = await hostBridge.saveCharacter(card);
      await refreshAll();
      return saved;
    },
    [refreshAll],
  );

  const deleteCharacter = useCallback(
    async (characterId: string) => {
      await hostBridge.deleteCharacter(characterId);
      await refreshAll();
      showToast('已删除角色');
    },
    [refreshAll, showToast],
  );

  const importCharacterFromPicker = useCallback(async () => {
    try {
      const card = await hostBridge.importCharacterFromPicker();
      if (card) {
        await refreshAll();
        showToast(`已导入角色「${card.name}」`);
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : '导入角色失败', true);
    }
  }, [refreshAll, showToast]);

  const saveWorldBook = useCallback(
    async (book: WorldBook) => {
      await hostBridge.saveWorldBook(book);
      const enabledSet = new Set(preferences.enabledWorldBooks);
      if (book.enabled) enabledSet.add(book.name);
      else enabledSet.delete(book.name);
      await updatePreferences({ enabledWorldBooks: [...enabledSet] });
      await refreshAll();
    },
    [preferences.enabledWorldBooks, refreshAll, updatePreferences],
  );

  const deleteWorldBook = useCallback(
    async (name: string) => {
      await hostBridge.deleteWorldBook(name);
      await refreshAll();
      showToast('已删除世界书');
    },
    [refreshAll, showToast],
  );

  const savePreset = useCallback(
    async (preset: DialoguePreset) => {
      await hostBridge.savePreset(preset);
      if (preset.isDefault) {
        await updatePreferences({ activePresetName: preset.name });
      }
      await refreshAll();
    },
    [refreshAll, updatePreferences],
  );

  const deletePreset = useCallback(
    async (name: string) => {
      await hostBridge.deletePreset(name);
      await refreshAll();
      showToast('已删除预设');
    },
    [refreshAll, showToast],
  );

  const savePersonas = useCallback(
    async (next: PersonaItem[]) => {
      await hostBridge.savePersonas(next);
      const def = next.find((p) => p.isDefault);
      if (def) {
        await updatePreferences({ activePersonaId: def.id });
      }
      await refreshAll();
    },
    [refreshAll, updatePreferences],
  );

  const saveConnection = useCallback(
    async (conn: ModelConnectionProfile, apiKeyPlain?: string) => {
      const saved = await hostBridge.saveConnection(conn, apiKeyPlain);
      if (saved.isActive || !preferences.activeConnectionId) {
        await updatePreferences({ activeConnectionId: saved.id });
      }
      await refreshAll();
    },
    [preferences.activeConnectionId, refreshAll, updatePreferences],
  );

  const deleteConnection = useCallback(
    async (id: string) => {
      await hostBridge.deleteConnection(id);
      if (preferences.activeConnectionId === id) {
        await updatePreferences({ activeConnectionId: '' });
      }
      await refreshAll();
      showToast('已删除模型配置');
    },
    [preferences.activeConnectionId, refreshAll, showToast, updatePreferences],
  );

  return (
    <AppContext.Provider
      value={{
        loading,
        version,
        activeTab,
        setActiveTab,
        preferences,
        updatePreferences,
        characters,
        summaries,
        personas,
        worldBooks,
        presets,
        connections,
        policy,
        activeChat,
        openChat,
        startNewChatWithCharacter,
        closeChat,
        setActiveChat,
        togglePinChat,
        deleteChatSummary,
        saveCharacter,
        deleteCharacter,
        importCharacterFromPicker,
        saveWorldBook,
        deleteWorldBook,
        savePreset,
        deletePreset,
        savePersonas,
        saveConnection,
        deleteConnection,
        refreshAll,
        showToast,
        toast,
      }}
    >
      {children}
    </AppContext.Provider>
  );
}

export function useApp(): AppContextValue {
  const ctx = useContext(AppContext);
  if (!ctx) throw new Error('useApp 必须在 AppProvider 内使用');
  return ctx;
}
