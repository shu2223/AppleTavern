import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type Dispatch,
  type ReactNode,
  type SetStateAction,
} from 'react';
import { formatHostError, hostBridge } from '../bridge/hostBridge.ts';
import { installGlobalDebugLogHandlers, recordDebugLog } from '../bridge/debugLog.ts';
import { parseImportedPresetJson } from '../domain/nativeCodecs.ts';
import type {
  AppPreferences,
  CharacterCard,
  CharacterImportResult,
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
  startNewChatWithCharacter: (
    character: CharacterCard,
    greeting?: string,
  ) => Promise<ChatSession | null>;
  closeChat: () => void;
  setActiveChat: Dispatch<SetStateAction<ChatSession | null>>;
  togglePinChat: (characterId: string, fileName: string) => Promise<void>;
  deleteChatSummary: (characterId: string, fileName: string) => Promise<void>;
  saveCharacter: (card: CharacterCard) => Promise<CharacterCard>;
  deleteCharacter: (characterId: string) => Promise<void>;
  importCharactersFromPicker: () => Promise<CharacterImportResult[]>;
  importCharactersFromFiles: (files: File[]) => Promise<CharacterImportResult[]>;
  resolveCharacterLorebookAdoption: (
    characterId: string,
    choice: 'adopt' | 'update',
    token: string,
  ) => Promise<void>;
  saveWorldBook: (book: WorldBook) => Promise<void>;
  importWorldBookFiles: (files: File[]) => Promise<string[]>;
  deleteWorldBook: (name: string) => Promise<void>;
  savePreset: (preset: DialoguePreset, previousName?: string) => Promise<void>;
  importPresetFiles: (files: File[]) => Promise<DialoguePreset[]>;
  deletePreset: (name: string) => Promise<void>;
  savePersonas: (next: PersonaItem[]) => Promise<void>;
  saveConnection: (conn: ModelConnectionProfile, apiKeyPlain?: string) => Promise<void>;
  deleteConnection: (id: string) => Promise<void>;
  refreshAll: () => Promise<void>;
  showToast: (message: string, isError?: boolean) => void;
  dismissToast: () => void;
  toast: ToastState | null;
}

const AppContext = createContext<AppContextValue | null>(null);

export function AppProvider({ children }: { children: ReactNode }) {
  const [loading, setLoading] = useState(true);
  const [version, setVersion] = useState('1.0.5');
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
  const preferencesRef = useRef<AppPreferences>(DEFAULT_APP_PREFERENCES);
  preferencesRef.current = preferences;
  const toastTimerRef = useRef<number | null>(null);
  const notificationPermissionCheckedRef = useRef(false);

  const dismissToast = useCallback(() => {
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
      toastTimerRef.current = null;
    }
    setToast(null);
  }, []);

  const showToast = useCallback((message: string, isError = false) => {
    if (isError) {
      recordDebugLog('error', 'ui.toast', message);
    }
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
    }
    setToast({ message, isError });
    toastTimerRef.current = window.setTimeout(() => {
      toastTimerRef.current = null;
      setToast(null);
    }, isError ? 5500 : 2800);
  }, []);

  useEffect(() => {
    installGlobalDebugLogHandlers();
    return () => {
      if (toastTimerRef.current !== null) {
        window.clearTimeout(toastTimerRef.current);
      }
    };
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
      preferencesRef.current = data.preferences;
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
      if (!notificationPermissionCheckedRef.current) {
        notificationPermissionCheckedRef.current = true;
        if (data.preferences.notifyOnBackgroundDone) {
          void hostBridge.ensureNotificationPermissionIfNeeded();
        }
      }
    } catch (err) {
      showToast(formatHostError(err, '加载数据失败'), true);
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
      const next = { ...preferencesRef.current, ...patch };
      preferencesRef.current = next;
      setPreferences(next);
      applyThemeAndFont(next);
      try {
        await hostBridge.savePreferences(next);
      } catch (err) {
        showToast(formatHostError(err, '保存设置失败'), true);
      }
    },
    [applyThemeAndFont, showToast],
  );

  const startNewChatWithCharacter = useCallback(
    async (character: CharacterCard, greeting?: string): Promise<ChatSession | null> => {
      try {
        const curPrefs = preferencesRef.current;
        const activePersona =
          personas.find((p) => p.id === curPrefs.activePersonaId) ??
          personas.find((p) => p.isDefault) ??
          personas[0];
        const session = await hostBridge.createChat(
          character,
          activePersona?.name || '我',
          greeting,
        );
        setActiveChat(session);
        await refreshAll();
        return session;
      } catch (err) {
        showToast(formatHostError(err, '新建对话失败'), true);
        return null;
      }
    },
    [personas, refreshAll, showToast],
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
        showToast(formatHostError(err, '打开对话失败'), true);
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
      const curPinned = preferencesRef.current.pinnedChats;
      const exists = curPinned.some(
        (p) => p.characterId === characterId && p.fileName === fileName,
      );
      const nextPinned = exists
        ? curPinned.filter(
            (p) => !(p.characterId === characterId && p.fileName === fileName),
          )
        : [{ characterId, fileName }, ...curPinned];
      await updatePreferences({ pinnedChats: nextPinned });
      await refreshAll();
    },
    [refreshAll, updatePreferences],
  );

  const deleteChatSummary = useCallback(
    async (characterId: string, fileName: string) => {
      try {
        await hostBridge.deleteChat(characterId, fileName);
        await refreshAll();
        showToast('已删除对话');
      } catch (err) {
        showToast(formatHostError(err, '删除对话失败'), true);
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

  const summarizeCharacterImports = useCallback(
    (results: CharacterImportResult[]) => {
      if (results.length === 0) return;
      if (results.length === 1) {
        const one = results[0];
        const wbTip = one.linkedLorebook ? `（并已关联内置世界书「${one.linkedLorebook}」）` : '';
        showToast(`已导入角色「${one.character.name}」${wbTip}`);
      } else {
        showToast(`已成功导入 ${results.length} 位角色`);
      }
    },
    [showToast],
  );

  const importCharactersFromPicker = useCallback(async (): Promise<CharacterImportResult[]> => {
    try {
      const results = await hostBridge.importCharactersFromPicker();
      if (results.length > 0) {
        await refreshAll();
        summarizeCharacterImports(results);
      }
      return results;
    } catch (err) {
      showToast(formatHostError(err, '导入角色失败'), true);
      return [];
    }
  }, [refreshAll, showToast, summarizeCharacterImports]);

  const importCharactersFromFiles = useCallback(
    async (files: File[]): Promise<CharacterImportResult[]> => {
      if (files.length === 0) return [];
      try {
        const results = await hostBridge.importCharactersFromFiles(files);
        if (results.length > 0) {
          await refreshAll();
          summarizeCharacterImports(results);
        }
        return results;
      } catch (err) {
        showToast(formatHostError(err, '导入角色失败'), true);
        return [];
      }
    },
    [refreshAll, showToast, summarizeCharacterImports],
  );

  const resolveCharacterLorebookAdoption = useCallback(
    async (characterId: string, choice: 'adopt' | 'update', token: string) => {
      try {
        const res = await hostBridge.resolveCharacterLorebookAdoption(characterId, choice, token);
        await refreshAll();
        if (res.world) {
          showToast(
            choice === 'update'
              ? `已用角色卡更新世界书「${res.world}」`
              : `已另存为新世界书「${res.world}」`,
          );
        } else {
          showToast('已处理角色附带世界书');
        }
      } catch (err) {
        showToast(formatHostError(err, '处理附带世界书失败'), true);
      }
    },
    [refreshAll, showToast],
  );

  const saveWorldBook = useCallback(
    async (book: WorldBook) => {
      await hostBridge.saveWorldBook(book);
      const enabledSet = new Set(preferencesRef.current.enabledWorldBooks);
      if (book.enabled) enabledSet.add(book.name);
      else enabledSet.delete(book.name);
      await updatePreferences({ enabledWorldBooks: [...enabledSet] });
      await refreshAll();
    },
    [refreshAll, updatePreferences],
  );

  const importWorldBookFiles = useCallback(
    async (files: File[]): Promise<string[]> => {
      if (files.length === 0) return [];
      const importedNames: string[] = [];
      for (const file of files) {
        const name = await hostBridge.importWorldBookFromFile(file);
        importedNames.push(name);
      }
      if (importedNames.length > 0) {
        const enabledSet = new Set(preferencesRef.current.enabledWorldBooks);
        for (const name of importedNames) enabledSet.add(name);
        await updatePreferences({ enabledWorldBooks: [...enabledSet] });
        await refreshAll();
        showToast(
          importedNames.length === 1
            ? `已导入并启用世界书「${importedNames[0]}」`
            : `已导入并启用 ${importedNames.length} 本世界书`,
        );
      }
      return importedNames;
    },
    [refreshAll, showToast, updatePreferences],
  );

  const deleteWorldBook = useCallback(
    async (name: string) => {
      await hostBridge.deleteWorldBook(name);
      const nextEnabled = preferencesRef.current.enabledWorldBooks.filter((n) => n !== name);
      if (nextEnabled.length !== preferencesRef.current.enabledWorldBooks.length) {
        await updatePreferences({ enabledWorldBooks: nextEnabled });
      }
      await refreshAll();
      showToast('已删除世界书');
    },
    [refreshAll, showToast, updatePreferences],
  );

  const savePreset = useCallback(
    async (preset: DialoguePreset, previousName?: string) => {
      await hostBridge.savePreset(preset);
      if (previousName && previousName !== preset.name) {
        await hostBridge.deletePreset(previousName).catch(() => {});
        if (preferencesRef.current.activePresetName === previousName || preset.isDefault) {
          await updatePreferences({ activePresetName: preset.name });
        }
      } else if (preset.isDefault) {
        await updatePreferences({ activePresetName: preset.name });
      }
      await refreshAll();
    },
    [refreshAll, updatePreferences],
  );

  const importPresetFiles = useCallback(
    async (files: File[]): Promise<DialoguePreset[]> => {
      if (files.length === 0) return [];
      const existingNames = presets.map((p) => p.name);
      const imported: DialoguePreset[] = [];
      for (const file of files) {
        const text = await file.text();
        const parsed = parseImportedPresetJson(file.name, text, existingNames);
        existingNames.push(parsed.name);
        await hostBridge.savePreset(parsed);
        imported.push(parsed);
      }
      if (imported.length > 0) {
        const last = imported[imported.length - 1];
        await updatePreferences({ activePresetName: last.name });
        await refreshAll();
        showToast(
          imported.length === 1
            ? `已导入并启用预设「${last.name}」`
            : `已导入 ${imported.length} 套预设，当前已启用「${last.name}」`,
        );
      }
      return imported;
    },
    [presets, refreshAll, showToast, updatePreferences],
  );

  const deletePreset = useCallback(
    async (name: string) => {
      await hostBridge.deletePreset(name);
      if (preferencesRef.current.activePresetName === name) {
        await updatePreferences({ activePresetName: '' });
      }
      await refreshAll();
      showToast('已删除预设');
    },
    [refreshAll, showToast, updatePreferences],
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
      const curPrefs = preferencesRef.current;
      const nextModels = {
        ...curPrefs.connectionModels,
        [saved.id]: saved.model,
      };
      const nextActiveId =
        saved.isActive || !curPrefs.activeConnectionId ? saved.id : curPrefs.activeConnectionId;
      await updatePreferences({
        connectionModels: nextModels,
        activeConnectionId: nextActiveId,
      });
      await refreshAll();
    },
    [refreshAll, updatePreferences],
  );

  const deleteConnection = useCallback(
    async (id: string) => {
      await hostBridge.deleteConnection(id);
      const curPrefs = preferencesRef.current;
      const nextModels = { ...curPrefs.connectionModels };
      delete nextModels[id];
      const patch: Partial<AppPreferences> = { connectionModels: nextModels };
      if (curPrefs.activeConnectionId === id) {
        patch.activeConnectionId = '';
      }
      await updatePreferences(patch);
      await refreshAll();
      showToast('已删除模型配置');
    },
    [refreshAll, showToast, updatePreferences],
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
        importCharactersFromPicker,
        importCharactersFromFiles,
        resolveCharacterLorebookAdoption,
        saveWorldBook,
        importWorldBookFiles,
        deleteWorldBook,
        savePreset,
        importPresetFiles,
        deletePreset,
        savePersonas,
        saveConnection,
        deleteConnection,
        refreshAll,
        showToast,
        dismissToast,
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
