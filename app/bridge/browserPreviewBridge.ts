import { createMessageId, serializeChatToJsonl } from '../domain/chatSerializer.ts';
import {
  createDefaultDialoguePreset,
  createDefaultWorldBookEntry,
  parseCharacterCardBytesForPreview,
  parsePresetFromRaw,
  parseWorldBookJson,
} from '../domain/nativeCodecs.ts';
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
  ProviderModelCandidate,
  ProviderSourceId,
  WorldBook,
} from '../domain/types.ts';
import { DEFAULT_APP_PREFERENCES } from '../domain/types.ts';

const STORAGE_KEY = 'apple_tavern_preview_state_v1';

interface PreviewStore {
  preferences: AppPreferences;
  characters: CharacterCard[];
  chats: Record<string, ChatSession>;
  personas: PersonaItem[];
  worldBooks: WorldBook[];
  presets: DialoguePreset[];
  connections: ModelConnectionProfile[];
}

function makeDefaultPreviewStore(): PreviewStore {
  const luna: CharacterCard = {
    id: 'Seraphina',
    name: '塞拉菲娜',
    tagline: '雨夜书店店主 · 温柔克制的倾听者',
    description: '在老街转角经营一家通宵旧书店，喜欢煮热红茶，总能敏锐察觉来客的情绪。',
    personality: '温柔、细心、带一点恰到好处的幽默感',
    scenario: '深秋雨夜，店门上的铜铃轻轻响了一声。',
    firstMessage: '外面的雨还没停呢。先把伞放在门边吧，我刚煮好一壶大吉岭，要来一杯吗？',
    alternateGreetings: ['今晚书店很安静，只有雨声和壁炉里的木柴声。想聊点什么，还是随便挑一本书看？'],
    mesExample: '',
    systemPrompt: '',
    postHistoryInstructions: '',
    fav: true,
    linkedWorldBook: '老街旧书店设定',
    avatarUrl: '',
    dateLastChat: Date.now() - 1800_000,
  };

  const linxi: CharacterCard = {
    id: 'Linxi',
    name: '林汐',
    tagline: '天文台值班员 · 安静陪你看星星的人',
    description: '常年在山顶天文台值夜班，习惯用简洁温暖的话语记录每一晚的星象与心事。',
    personality: '沉静、真诚、偶尔有点小固执',
    scenario: '午夜两点，观测室的圆顶缓缓打开。',
    firstMessage: '今晚的猎户座特别清楚，我给你留了一副双筒望远镜，上来一起看吗？',
    alternateGreetings: [],
    mesExample: '',
    systemPrompt: '',
    postHistoryInstructions: '',
    fav: false,
    linkedWorldBook: '',
    avatarUrl: '',
    dateLastChat: Date.now() - 86400_000,
  };

  const chat1Key = `${luna.id}::chat-1.jsonl`;
  const chat1: ChatSession = {
    characterId: luna.id,
    characterName: luna.name,
    userName: '我',
    fileName: 'chat-1.jsonl',
    createDate: new Date(Date.now() - 3600_000).toISOString(),
    personaName: '默认身份',
    worldBooks: ['老街旧书店设定'],
    presetName: '默认对话预设',
    rawMetadata: {},
    messages: [
      {
        id: createMessageId(),
        name: luna.name,
        isUser: false,
        isSystem: false,
        sendDate: new Date(Date.now() - 3500_000).toISOString(),
        content: luna.firstMessage,
        swipes: [luna.firstMessage, luna.alternateGreetings[0]],
        swipeId: 0,
        extra: {},
      },
      {
        id: createMessageId(),
        name: '我',
        isUser: true,
        isSystem: false,
        sendDate: new Date(Date.now() - 2400_000).toISOString(),
        content: '好啊，刚下班淋了点雨，正好暖暖手。今天店里人多吗？',
        swipes: ['好啊，刚下班淋了点雨，正好暖暖手。今天店里人多吗？'],
        swipeId: 0,
        extra: {},
      },
      {
        id: createMessageId(),
        name: luna.name,
        isUser: false,
        isSystem: false,
        sendDate: new Date(Date.now() - 1800_000).toISOString(),
        content: '傍晚来了两位躲雨的学生，借走两本旧诗集后店里就一直很安静了。杯子我提前温过了，你坐靠窗那张椅子吧，能看到街灯在水洼里的倒影。',
        swipes: [
          '傍晚来了两位躲雨的学生，借走两本旧诗集后店里就一直很安静了。杯子我提前温过了，你坐靠窗那张椅子吧，能看到街灯在水洼里的倒影。',
          '雨大了之后就没怎么来客人啦，正好留了最暖和的壁炉边给你。先把外套脱下来烘干吧。',
        ],
        swipeId: 0,
        extra: {},
      },
    ],
  };

  return {
    preferences: {
      ...DEFAULT_APP_PREFERENCES,
      pinnedChats: [{ characterId: luna.id, fileName: 'chat-1.jsonl' }],
      enabledWorldBooks: ['老街旧书店设定'],
    },
    characters: [luna, linxi],
    chats: { [chat1Key]: chat1 },
    personas: [
      {
        id: 'default',
        name: '默认身份',
        description: '喜欢在深夜散步的普通人',
        avatarUrl: '',
        isDefault: true,
      },
    ],
    worldBooks: [
      {
        name: '老街旧书店设定',
        enabled: true,
        entries: [
          {
            ...createDefaultWorldBookEntry('wb-1'),
            keys: ['红茶', '大吉岭', '茶'],
            content: '书店吧台后面有一整排锡兰和大吉岭红茶罐，雨天会免费给熟客续杯。',
            constant: false,
            enabled: true,
          },
          {
            ...createDefaultWorldBookEntry('wb-2'),
            keys: [],
            content: '旧书店位于梧桐路 17 号，木地板踩上去会有轻微的吱呀声。',
            constant: true,
            enabled: true,
          },
        ],
      },
    ],
    presets: [createDefaultDialoguePreset('默认对话预设', true)],
    connections: [
      {
        id: 'preview-openai',
        name: '示例模型配置',
        source: 'openai',
        model: 'gpt-4o-mini',
        apiKeyHint: '未填密钥（预览模式）',
        isActive: true,
      },
    ],
  };
}

function migrateStore(raw: PreviewStore): PreviewStore {
  const activePresetName = raw.preferences?.activePresetName || '默认对话预设';
  const presets = (raw.presets ?? []).map((p) => {
    if (Array.isArray((p as DialoguePreset).prompts)) {
      return { ...createDefaultDialoguePreset(p.name, p.isDefault), ...p };
    }
    const legacy = p as unknown as Record<string, unknown>;
    return parsePresetFromRaw(
      String(legacy.name || '默认对话预设'),
      {
        system_prompt: legacy.systemPrompt ?? '',
        temperature: legacy.temperature ?? 0.85,
        openai_max_tokens: legacy.maxTokens ?? 1200,
        openai_max_context:
          typeof legacy.contextTurns === 'number' ? legacy.contextTurns * 256 : 16384,
      },
      activePresetName,
    );
  });
  const characters = (raw.characters ?? []).map((c) => ({
    ...c,
    mesExample: c.mesExample ?? '',
    postHistoryInstructions: c.postHistoryInstructions ?? '',
  }));
  const worldBooks = (raw.worldBooks ?? []).map((wb) => ({
    ...wb,
    entries: (wb.entries ?? []).map((e) => ({
      ...createDefaultWorldBookEntry(e.uid),
      ...e,
    })),
  }));
  return {
    ...raw,
    presets: presets.length > 0 ? presets : [createDefaultDialoguePreset('默认对话预设', true)],
    characters,
    worldBooks,
  };
}

function loadStore(): PreviewStore {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (raw) {
      return migrateStore(JSON.parse(raw) as PreviewStore);
    }
  } catch {
    // ignore corrupted preview cache
  }
  const initial = makeDefaultPreviewStore();
  saveStore(initial);
  return initial;
}

function saveStore(store: PreviewStore): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(store));
  } catch {
    // ignore quota errors in preview mode
  }
}

export const previewBridge = {
  async loadInitialData(): Promise<{
    preferences: AppPreferences;
    characters: CharacterCard[];
    summaries: ChatSummary[];
    personas: PersonaItem[];
    worldBooks: WorldBook[];
    presets: DialoguePreset[];
    connections: ModelConnectionProfile[];
    policy: IosPolicyCapabilities;
    version: string;
  }> {
    const store = loadStore();
    const preferences: AppPreferences = {
      ...DEFAULT_APP_PREFERENCES,
      ...store.preferences,
      connectionModels: store.preferences.connectionModels ?? {},
    };
    const summaries = this.buildSummaries(store);
    return {
      preferences,
      characters: store.characters,
      summaries,
      personas: store.personas,
      worldBooks: store.worldBooks,
      presets: store.presets,
      connections: store.connections,
      policy: {
        availableSources: ['openai', 'claude', 'makersuite', 'openrouter', 'deepseek', 'nanogpt', 'custom'],
        allowEndpointOverrides: true,
        allowExternalImport: true,
      },
      version: '1.0.5',
    };
  },

  buildSummaries(store: PreviewStore): ChatSummary[] {
    const pinnedSet = new Set(
      store.preferences.pinnedChats.map((p) => `${p.characterId}::${p.fileName}`),
    );
    const list: ChatSummary[] = Object.entries(store.chats).map(([key, session]) => {
      const char = store.characters.find((c) => c.id === session.characterId);
      const lastMsg = session.messages[session.messages.length - 1];
      const ts = lastMsg ? Date.parse(lastMsg.sendDate) || Date.now() : Date.now();
      return {
        characterId: session.characterId,
        characterName: session.characterName,
        avatarUrl: char?.avatarUrl ?? '',
        fileName: session.fileName,
        preview: lastMsg?.content ?? '',
        lastTimestamp: ts,
        messageCount: session.messages.length,
        pinned: pinnedSet.has(key),
      };
    });
    return list.sort((a, b) => {
      if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
      return b.lastTimestamp - a.lastTimestamp;
    });
  },

  async savePreferences(preferences: AppPreferences): Promise<void> {
    const store = loadStore();
    store.preferences = preferences;
    saveStore(store);
  },

  async getChat(characterId: string, fileName: string): Promise<ChatSession> {
    const store = loadStore();
    const found = store.chats[`${characterId}::${fileName}`];
    if (!found) throw new Error('未找到该对话记录');
    return found;
  },

  async getCharacterChats(characterId: string): Promise<ChatSession[]> {
    const store = loadStore();
    return Object.values(store.chats).filter((c) => c.characterId === characterId);
  },

  async createChat(character: CharacterCard, userName: string, greeting?: string): Promise<ChatSession> {
    const store = loadStore();
    const fileName = `chat-${Date.now()}.jsonl`;
    const firstText = greeting ?? character.firstMessage;
    const session: ChatSession = {
      characterId: character.id,
      characterName: character.name,
      userName,
      fileName,
      createDate: new Date().toISOString(),
      worldBooks: character.linkedWorldBook ? [character.linkedWorldBook] : undefined,
      rawMetadata: {},
      messages: firstText
        ? [
            {
              id: createMessageId(),
              name: character.name,
              isUser: false,
              isSystem: false,
              sendDate: new Date().toISOString(),
              content: firstText,
              swipes: [firstText, ...character.alternateGreetings].filter(Boolean),
              swipeId: 0,
              extra: {},
            },
          ]
        : [],
    };
    store.chats[`${character.id}::${fileName}`] = session;
    saveStore(store);
    return session;
  },

  async saveChat(session: ChatSession): Promise<void> {
    const store = loadStore();
    serializeChatToJsonl(session);
    store.chats[`${session.characterId}::${session.fileName}`] = session;
    saveStore(store);
  },

  async deleteChat(characterId: string, fileName: string): Promise<void> {
    const store = loadStore();
    delete store.chats[`${characterId}::${fileName}`];
    saveStore(store);
  },

  async saveCharacter(card: CharacterCard): Promise<CharacterCard> {
    const store = loadStore();
    const id = card.id || card.name.replace(/[^\p{L}\p{N}_-]+/gu, '_') || `char-${Date.now()}`;
    const saved = { ...card, id };
    const idx = store.characters.findIndex((c) => c.id === saved.id);
    if (idx >= 0) store.characters[idx] = saved;
    else store.characters.unshift(saved);
    saveStore(store);
    return saved;
  },

  async importCharacterFromFile(file: File): Promise<CharacterImportResult> {
    const bytes = new Uint8Array(await file.arrayBuffer());
    const card = parseCharacterCardBytesForPreview(file.name, bytes);
    const store = loadStore();
    const taken = new Set(store.characters.map((c) => c.id));
    let id = card.id;
    let suffix = 1;
    while (taken.has(id)) {
      id = `${card.id}${suffix}`;
      suffix += 1;
    }
    const savedCard: CharacterCard = { ...card, id };
    store.characters.unshift(savedCard);
    saveStore(store);
    return {
      character: savedCard,
      linkedLorebook: savedCard.linkedWorldBook || undefined,
    };
  },

  async importWorldBookFromFile(file: File): Promise<string> {
    const text = await file.text();
    const name = file.name.replace(/\.(json|png)$/i, '').trim() || `世界书-${Date.now()}`;
    const parsed = parseWorldBookJson(name, text, true);
    if (parsed.entries.length === 0) {
      throw new Error('文件中没有找到世界书条目，请确认格式');
    }
    const store = loadStore();
    const idx = store.worldBooks.findIndex((b) => b.name === parsed.name);
    if (idx >= 0) store.worldBooks[idx] = parsed;
    else store.worldBooks.push(parsed);
    saveStore(store);
    return parsed.name;
  },

  async deleteCharacter(characterId: string): Promise<void> {
    const store = loadStore();
    store.characters = store.characters.filter((c) => c.id !== characterId);
    for (const key of Object.keys(store.chats)) {
      if (key.startsWith(`${characterId}::`)) delete store.chats[key];
    }
    saveStore(store);
  },

  async saveWorldBook(book: WorldBook): Promise<void> {
    const store = loadStore();
    const idx = store.worldBooks.findIndex((b) => b.name === book.name);
    if (idx >= 0) store.worldBooks[idx] = book;
    else store.worldBooks.push(book);
    saveStore(store);
  },

  async deleteWorldBook(name: string): Promise<void> {
    const store = loadStore();
    store.worldBooks = store.worldBooks.filter((b) => b.name !== name);
    saveStore(store);
  },

  async savePreset(preset: DialoguePreset): Promise<void> {
    const store = loadStore();
    const idx = store.presets.findIndex((p) => p.name === preset.name);
    if (idx >= 0) store.presets[idx] = preset;
    else store.presets.push(preset);
    saveStore(store);
  },

  async deletePreset(name: string): Promise<void> {
    const store = loadStore();
    store.presets = store.presets.filter((p) => p.name !== name);
    saveStore(store);
  },

  async savePersonas(personas: PersonaItem[]): Promise<void> {
    const store = loadStore();
    store.personas = personas;
    saveStore(store);
  },

  async saveConnection(conn: ModelConnectionProfile): Promise<void> {
    const store = loadStore();
    const idx = store.connections.findIndex((c) => c.id === conn.id);
    if (idx >= 0) store.connections[idx] = conn;
    else store.connections.push(conn);
    saveStore(store);
  },

  async deleteConnection(id: string): Promise<void> {
    const store = loadStore();
    store.connections = store.connections.filter((c) => c.id !== id);
    saveStore(store);
  },

  async streamPreviewReply(
    charName: string,
    onDelta: (chunk: string) => void,
    signal: AbortSignal,
  ): Promise<string> {
    const reply = `（预览回复）${charName}轻轻笑了笑：“我在听呢，你随时可以继续说下去。”`;
    let acc = '';
    for (const ch of reply) {
      if (signal.aborted) break;
      await new Promise((r) => setTimeout(r, 24));
      acc += ch;
      onDelta(acc);
    }
    return acc;
  },

  getSampleModels(source: ProviderSourceId): ProviderModelCandidate[] {
    switch (source) {
      case 'nanogpt':
        return [
          { id: 'deepseek/deepseek-v3.2', label: 'DeepSeek V3.2' },
          {
            id: 'jcartu/DeepSeek-V4.1-Flash-1017-abliterated-lossless-CSF',
            label: 'DeepSeek V4.1 Flash 1017 Abliterated',
          },
          { id: 'openai/gpt-4o-mini', label: 'GPT-4o mini' },
        ];
      case 'claude':
        return [
          { id: 'claude-3-5-sonnet-latest', label: 'Claude 3.5 Sonnet' },
          { id: 'claude-3-7-sonnet-latest', label: 'Claude 3.7 Sonnet' },
        ];
      case 'makersuite':
        return [
          { id: 'gemini-2.5-flash', label: 'Gemini 2.5 Flash' },
          { id: 'gemini-2.5-pro', label: 'Gemini 2.5 Pro' },
        ];
      case 'deepseek':
        return [
          { id: 'deepseek-chat', label: 'DeepSeek Chat' },
          { id: 'deepseek-reasoner', label: 'DeepSeek Reasoner' },
        ];
      case 'openrouter':
        return [
          { id: 'openai/gpt-4o-mini', label: 'OpenAI: GPT-4o mini' },
          { id: 'anthropic/claude-3.7-sonnet', label: 'Anthropic: Claude 3.7 Sonnet' },
        ];
      case 'openai':
      case 'custom':
      default:
        return [
          { id: 'gpt-4o-mini' },
          { id: 'gpt-4.1-mini' },
        ];
    }
  },
};
