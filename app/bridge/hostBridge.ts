import {
  createMessageId,
  serializeChatToJsonl,
} from '../domain/chatSerializer.ts';
import {
  buildChatCompletionMessages,
  extractTextDeltaFromStreamChunk,
} from '../domain/promptBuilder.ts';
import type {
  AppPreferences,
  CharacterCard,
  ChatMessage,
  ChatSession,
  ChatSummary,
  DialoguePreset,
  IosPolicyCapabilities,
  ModelConnectionProfile,
  PersonaItem,
  ProviderSourceId,
  WorldBook,
  WorldBookEntry,
} from '../domain/types.ts';
import { DEFAULT_APP_PREFERENCES } from '../domain/types.ts';
import { previewBridge } from './browserPreviewBridge.ts';

declare global {
  interface Window {
    __TAURI__?: {
      core?: {
        invoke: <T = unknown>(
          cmd: string,
          args?: Record<string, unknown> | Uint8Array | ArrayBuffer,
          options?: { headers?: Record<string, string> },
        ) => Promise<T>;
      };
    };
  }
}

export function isTauriRuntime(): boolean {
  return typeof window !== 'undefined' && typeof window.__TAURI__?.core?.invoke === 'function';
}

async function invoke<T = unknown>(
  cmd: string,
  args?: Record<string, unknown>,
  options?: { headers?: Record<string, string> },
): Promise<T> {
  const fn = window.__TAURI__?.core?.invoke;
  if (!fn) {
    throw new Error('原生应用底层通道尚未就绪');
  }
  return fn<T>(cmd, args, options);
}

const PREFS_SETTINGS_KEY = 'apple_tavern_preferences';
const CHUNK_SIZE = 256 * 1024;

function encodeUtf8(text: string): Uint8Array {
  return new TextEncoder().encode(text);
}

function decodeUtf8(raw: unknown): string {
  if (typeof raw === 'string') return raw;
  if (raw instanceof ArrayBuffer) return new TextDecoder().decode(new Uint8Array(raw));
  if (ArrayBuffer.isView(raw)) {
    return new TextDecoder().decode(new Uint8Array(raw.buffer, raw.byteOffset, raw.byteLength));
  }
  if (Array.isArray(raw)) {
    return new TextDecoder().decode(new Uint8Array(raw));
  }
  return JSON.stringify(raw ?? {});
}

async function commitBytes(
  beginCmd: string,
  appendCmd: string,
  finishCmd: string,
  abortCmd: string,
  beginArgs: Record<string, unknown>,
  bytes: Uint8Array,
  extraFinishArgs: Record<string, unknown> = {},
): Promise<void> {
  const begin = await invoke<{ sessionId: string }>(beginCmd, beginArgs);
  const sessionId = begin.sessionId;
  try {
    let offset = 0;
    while (offset < bytes.byteLength) {
      const slice = bytes.subarray(offset, offset + CHUNK_SIZE);
      await window.__TAURI__!.core!.invoke(appendCmd, slice, {
        headers: {
          'x-commit-session-id': sessionId,
          'x-commit-offset': String(offset),
        },
      });
      offset += slice.byteLength;
    }
    await invoke(finishCmd, {
      sessionId,
      expectedSize: bytes.byteLength,
      ...extraFinishArgs,
    });
  } catch (err) {
    await invoke(abortCmd, { sessionId }).catch(() => {});
    throw err;
  }
}

interface RawCharacterDto {
  name: string;
  description: string;
  personality: string;
  scenario: string;
  first_mes: string;
  avatar: string;
  fav: boolean;
  date_last_chat: number;
  alternate_greetings?: string[];
  system_prompt?: string;
  creator_notes?: string;
  extensions?: Record<string, unknown> | null;
  character_book?: Record<string, unknown> | null;
}

function mapCharacterDto(dto: RawCharacterDto): CharacterCard {
  const ext = (dto.extensions ?? {}) as Record<string, unknown>;
  const world = typeof ext.world === 'string' ? ext.world : '';
  const tagline =
    dto.creator_notes?.split('\n')[0]?.trim() ||
    dto.personality?.trim() ||
    dto.description?.split('\n')[0]?.trim() ||
    '';

  return {
    id: dto.avatar,
    name: dto.name || dto.avatar.replace(/\.png$/i, ''),
    tagline,
    description: dto.description || '',
    personality: dto.personality || '',
    scenario: dto.scenario || '',
    firstMessage: dto.first_mes || '',
    alternateGreetings: Array.isArray(dto.alternate_greetings) ? dto.alternate_greetings : [],
    systemPrompt: dto.system_prompt || '',
    fav: Boolean(dto.fav),
    linkedWorldBook: world,
    avatarUrl: dto.avatar ? `/characters/${encodeURIComponent(dto.avatar)}` : '',
    dateLastChat: dto.date_last_chat || 0,
  };
}

interface RawChatDto {
  character_name: string;
  user_name: string;
  file_name: string;
  create_date: string;
  chat_metadata: Record<string, unknown>;
  messages: Array<{
    name: string;
    is_user: boolean;
    is_system: boolean;
    send_date: string;
    mes: string;
    extra?: Record<string, unknown>;
  }>;
}

function mapChatDto(characterId: string, dto: RawChatDto): ChatSession {
  const meta = (dto.chat_metadata ?? {}) as Record<string, unknown>;
  const messages: ChatMessage[] = (dto.messages ?? []).map((m, idx) => {
    const extra = (m.extra ?? {}) as Record<string, unknown>;
    const swipes = Array.isArray(extra.swipes)
      ? (extra.swipes as unknown[]).map((s) => String(s ?? ''))
      : [m.mes ?? ''];
    const swipeId =
      typeof extra.swipe_id === 'number' && extra.swipe_id >= 0 && extra.swipe_id < swipes.length
        ? extra.swipe_id
        : 0;
    return {
      id: `${idx}-${createMessageId()}`,
      name: m.name || (m.is_user ? dto.user_name : dto.character_name),
      isUser: Boolean(m.is_user),
      isSystem: Boolean(m.is_system),
      sendDate: m.send_date || '',
      content: swipes[swipeId] ?? m.mes ?? '',
      swipes,
      swipeId,
      imageDataUrl: typeof extra.imageDataUrl === 'string' ? extra.imageDataUrl : undefined,
      extra,
    };
  });

  return {
    characterId,
    characterName: dto.character_name,
    userName: dto.user_name || '我',
    fileName: dto.file_name,
    createDate: dto.create_date,
    messages,
    personaName: typeof meta.persona_name === 'string' ? meta.persona_name : undefined,
    worldBooks: Array.isArray(meta.world_books) ? (meta.world_books as string[]) : [],
    presetName: typeof meta.preset_name === 'string' ? meta.preset_name : undefined,
    wallpaperUrl: typeof meta.wallpaper_url === 'string' ? meta.wallpaper_url : undefined,
    rawMetadata: meta,
  };
}

function parseWorldBookJson(name: string, rawText: string, enabled: boolean): WorldBook {
  try {
    const parsed = JSON.parse(rawText) as { entries?: Record<string, Record<string, unknown>> };
    const entriesObj = parsed.entries ?? {};
    const entries: WorldBookEntry[] = Object.entries(entriesObj).map(([uid, e]) => ({
      uid,
      keys: Array.isArray(e.key) ? e.key.map(String) : [],
      content: typeof e.content === 'string' ? e.content : '',
      constant: Boolean(e.constant),
      enabled: e.disable === undefined ? true : !Boolean(e.disable),
    }));
    return { name, enabled, entries };
  } catch {
    return { name, enabled, entries: [] };
  }
}

function serializeWorldBook(book: WorldBook): string {
  const entries: Record<string, Record<string, unknown>> = {};
  book.entries.forEach((entry, idx) => {
    entries[entry.uid || String(idx)] = {
      uid: idx,
      key: entry.keys,
      content: entry.content,
      constant: entry.constant,
      disable: !entry.enabled,
    };
  });
  return JSON.stringify({ entries }, null, 2);
}

const activeStreams = new Map<string, AbortController>();

export const hostBridge = {
  async loadInitialData() {
    if (!isTauriRuntime()) {
      return previewBridge.loadInitialData();
    }

    await invoke('wait_for_backend_ready');

    const [bootstrap, version, stSettingsRaw, presetsList, worldNamesRaw, connListRes, personasRaw] =
      await Promise.all([
        invoke<{
          ios_policy?: {
            capabilities?: {
              llm?: {
                endpoint_overrides?: boolean;
              };
              content?: {
                external_import?: boolean;
              };
            };
          };
          available_chat_completion_sources?: string[];
          characters?: RawCharacterDto[];
        }>('get_bootstrap_metadata'),
        invoke<string>('get_client_version').catch(() => '1.0.0'),
        invoke<Record<string, unknown>>('get_sillytavern_settings').catch(
          (): Record<string, unknown> => ({}),
        ),
        invoke<string[]>('list_presets', { apiId: 'openai' }).catch((): string[] => []),
        invoke<unknown>('list_world_info').catch((): unknown => []),
        invoke<{
          connections: Array<{
            id: string;
            name: string;
            source?: string;
            model?: string;
          }>;
        }>('list_llm_connections').catch(() => ({ connections: [] })),
        invoke<{
          personas?: Record<string, string>;
          persona_descriptions?: Record<string, { description?: string }>;
          default_persona?: string;
        }>('get_personas').catch(() => ({
          personas: undefined,
          persona_descriptions: undefined,
          default_persona: undefined,
        })),
      ]);

    const rawPrefs = (stSettingsRaw?.[PREFS_SETTINGS_KEY] ?? {}) as Partial<AppPreferences>;
    const preferences: AppPreferences = {
      ...DEFAULT_APP_PREFERENCES,
      ...rawPrefs,
      pinnedChats: Array.isArray(rawPrefs.pinnedChats) ? rawPrefs.pinnedChats : [],
      enabledWorldBooks: Array.isArray(rawPrefs.enabledWorldBooks) ? rawPrefs.enabledWorldBooks : [],
    };

    const characters = (bootstrap.characters ?? []).map(mapCharacterDto);

    const pinnedDtos = preferences.pinnedChats.map((p) => ({
      character_name: p.characterId,
      file_name: p.fileName,
    }));

    const recentRaw = await invoke<
      Array<{
        character_name: string;
        file_name: string;
        message_count: number;
        preview: string;
        date: number;
      }>
    >('list_recent_chat_summaries', {
      characterFilter: null,
      includeMetadata: false,
      maxEntries: 60,
      pinned: pinnedDtos,
    }).catch(() => []);

    const pinnedSet = new Set(preferences.pinnedChats.map((p) => `${p.characterId}::${p.fileName}`));
    const charById = new Map(characters.map((c) => [c.id, c]));

    const summaries: ChatSummary[] = recentRaw.map((r) => {
      const char = charById.get(r.character_name);
      return {
        characterId: r.character_name,
        characterName: char?.name ?? r.character_name.replace(/\.png$/i, ''),
        avatarUrl: char?.avatarUrl ?? '',
        fileName: r.file_name,
        preview: r.preview || '',
        lastTimestamp: r.date || 0,
        messageCount: r.message_count || 0,
        pinned: pinnedSet.has(`${r.character_name}::${r.file_name}`),
      };
    });

    // Personas
    const personaMap = personasRaw.personas ?? {};
    const descMap = personasRaw.persona_descriptions ?? {};
    const defaultId = personasRaw.default_persona || preferences.activePersonaId;
    const personas: PersonaItem[] = Object.entries(personaMap).map(([avatar, name]) => ({
      id: avatar,
      name: name || '我',
      description: descMap[avatar]?.description ?? '',
      avatarUrl: avatar ? `/User Avatars/${encodeURIComponent(avatar)}` : '',
      isDefault: avatar === defaultId,
    }));
    if (personas.length === 0) {
      personas.push({
        id: 'default',
        name: '我',
        description: '',
        avatarUrl: '',
        isDefault: true,
      });
    }

    // World books
    let worldBookNames: string[] = [];
    try {
      const decoded = decodeUtf8(worldNamesRaw);
      const parsed = JSON.parse(decoded);
      if (Array.isArray(parsed)) worldBookNames = parsed.map(String);
    } catch {
      worldBookNames = [];
    }

    const enabledWbSet = new Set(preferences.enabledWorldBooks);
    const worldBooks: WorldBook[] = await Promise.all(
      worldBookNames.map(async (name) => {
        const raw = await invoke<unknown>('get_world_info', { dto: { name } }).catch(() => '{}');
        return parseWorldBookJson(name, decodeUtf8(raw), enabledWbSet.has(name));
      }),
    );

    // Presets
    const presets: DialoguePreset[] = await Promise.all(
      presetsList.map(async (name) => {
        const restored = await invoke<{ isDefault: boolean; preset?: Record<string, unknown> }>(
          'restore_preset',
          { dto: { name, apiId: 'openai' } },
        ).catch((): { isDefault: boolean; preset?: Record<string, unknown> } => ({
          isDefault: false,
          preset: {},
        }));
        const raw: Record<string, unknown> = restored.preset ?? {};
        return {
          name,
          systemPrompt:
            typeof raw.system_prompt === 'string'
              ? raw.system_prompt
              : typeof raw.wi_format === 'string'
                ? ''
                : '',
          temperature: typeof raw.temperature === 'number' ? raw.temperature : 0.85,
          maxTokens: typeof raw.openai_max_tokens === 'number' ? raw.openai_max_tokens : 1200,
          contextTurns: typeof raw.openai_max_context === 'number' ? Math.min(60, Math.max(4, Math.round(raw.openai_max_context / 256))) : 24,
          isDefault: name === preferences.activePresetName,
          rawJson: raw,
        };
      }),
    );

    if (presets.length === 0) {
      presets.push({
        name: '默认对话预设',
        systemPrompt: '请自然、细腻地扮演 {{char}}，与 {{user}} 进行一对一沉浸式对话。',
        temperature: 0.85,
        maxTokens: 1200,
        contextTurns: 24,
        isDefault: true,
      });
    }

    // Connections
    const connections: ModelConnectionProfile[] = await Promise.all(
      (connListRes.connections ?? []).map(async (summary) => {
        const loaded = await invoke<{
          connection?: {
            id: string;
            name: string;
            source?: string;
            model?: string;
            custom_url?: string;
            secret_id?: string;
          } | null;
        }>('load_llm_connection', { dto: { connectionId: summary.id } }).catch(() => ({
          connection: null,
        }));
        const c = loaded.connection;
        return {
          id: summary.id,
          name: c?.name ?? summary.name,
          source: ((c?.source || summary.source || 'openai') as ProviderSourceId),
          model: c?.model ?? summary.model ?? 'gpt-4o-mini',
          customUrl: c?.custom_url,
          secretId: c?.secret_id,
          apiKeyHint: c?.secret_id ? '已安全保存密钥' : undefined,
          isActive: summary.id === preferences.activeConnectionId,
        };
      }),
    );

    const policy: IosPolicyCapabilities = {
      availableSources: bootstrap.available_chat_completion_sources ?? ['openai', 'claude', 'makersuite'],
      allowEndpointOverrides: Boolean(bootstrap.ios_policy?.capabilities?.llm?.endpoint_overrides ?? true),
      allowExternalImport: Boolean(bootstrap.ios_policy?.capabilities?.content?.external_import ?? true),
    };

    return {
      preferences,
      characters,
      summaries,
      personas,
      worldBooks,
      presets,
      connections,
      policy,
      version,
    };
  },

  async savePreferences(preferences: AppPreferences): Promise<void> {
    if (!isTauriRuntime()) {
      return previewBridge.savePreferences(preferences);
    }
    const existing = await invoke<Record<string, unknown>>('get_sillytavern_settings').catch(
      (): Record<string, unknown> => ({}),
    );
    const merged = { ...existing, [PREFS_SETTINGS_KEY]: preferences };
    await commitBytes(
      'begin_settings_commit',
      'append_settings_commit_chunk',
      'finish_settings_commit',
      'abort_settings_commit',
      {},
      encodeUtf8(JSON.stringify(merged, null, 2)),
    );
  },

  async getChat(characterId: string, fileName: string): Promise<ChatSession> {
    if (!isTauriRuntime()) return previewBridge.getChat(characterId, fileName);
    const dto = await invoke<RawChatDto>('get_chat', {
      characterName: characterId,
      fileName,
    });
    return mapChatDto(characterId, dto);
  },

  async getCharacterChats(characterId: string): Promise<ChatSession[]> {
    if (!isTauriRuntime()) return previewBridge.getCharacterChats(characterId);
    const list = await invoke<RawChatDto[]>('get_character_chats', {
      characterName: characterId,
    });
    return list.map((d) => mapChatDto(characterId, d));
  },

  async createChat(character: CharacterCard, userName: string, greeting?: string): Promise<ChatSession> {
    if (!isTauriRuntime()) return previewBridge.createChat(character, userName, greeting);
    const dto = await invoke<RawChatDto>('create_chat', {
      dto: {
        character_name: character.id,
        user_name: userName,
        first_message: greeting ?? character.firstMessage,
      },
    });
    return mapChatDto(character.id, dto);
  },

  async saveChat(session: ChatSession): Promise<void> {
    if (!isTauriRuntime()) return previewBridge.saveChat(session);
    const jsonl = serializeChatToJsonl(session);
    await commitBytes(
      'begin_chat_commit',
      'append_chat_commit_chunk',
      'finish_chat_commit',
      'abort_chat_commit',
      {
        target: {
          kind: 'character',
          character: session.characterId,
          chat: session.fileName,
        },
        operation: { kind: 'payload', force: true, coldSourceId: null },
      },
      encodeUtf8(jsonl),
      { commitReason: 'user' },
    );
  },

  async deleteChat(characterId: string, fileName: string): Promise<void> {
    if (!isTauriRuntime()) return previewBridge.deleteChat(characterId, fileName);
    await invoke('delete_chat', { characterName: characterId, fileName });
  },

  async saveCharacter(card: CharacterCard): Promise<CharacterCard> {
    if (!isTauriRuntime()) return previewBridge.saveCharacter(card);
    const cardPayload = JSON.stringify({
      name: card.name,
      description: card.description,
      personality: card.personality,
      scenario: card.scenario,
      first_mes: card.firstMessage,
      alternate_greetings: card.alternateGreetings,
      system_prompt: card.systemPrompt,
      creator_notes: card.tagline,
      fav: card.fav,
      extensions: {
        world: card.linkedWorldBook,
      },
    });
    if (card.id) {
      const updated = await invoke<RawCharacterDto>('update_character_card_data', {
        name: card.id,
        dto: {
          card_json: cardPayload,
          avatar_path: null,
          crop: null,
          materialize_primary_lorebook: false,
        },
      });
      return mapCharacterDto(updated);
    }
    const created = await invoke<RawCharacterDto>('create_character', {
      dto: {
        card_json: cardPayload,
        file_name: null,
        primary_lorebook: card.linkedWorldBook || null,
      },
    });
    return mapCharacterDto(created);
  },

  async importCharacterFromPicker(): Promise<CharacterCard | null> {
    if (!isTauriRuntime()) return null;
    const picked = await invoke<{ cancelled: boolean; files?: Array<{ stagedPath: string; name: string }> }>(
      'pick_import_files',
      { kind: 'character', multiple: false },
    );
    if (picked.cancelled || !picked.files?.length) return null;
    const file = picked.files[0];
    const ext = file.name.split('.').pop()?.toLowerCase() ?? 'png';
    const res = await invoke<{ character: RawCharacterDto }>('import_character', {
      dto: {
        file_path: file.stagedPath,
        file_type: ext,
        preserved_file_name: file.name,
      },
    });
    return mapCharacterDto(res.character);
  },

  async exportCharacter(characterId: string): Promise<void> {
    if (!isTauriRuntime()) return;
    await invoke('export_character_content', {
      dto: { avatar: characterId, format: 'png' },
    });
  },

  async deleteCharacter(characterId: string): Promise<void> {
    if (!isTauriRuntime()) return previewBridge.deleteCharacter(characterId);
    await invoke('delete_character', {
      dto: { avatar_url: characterId, delete_chats: true },
    });
  },

  async saveWorldBook(book: WorldBook): Promise<void> {
    if (!isTauriRuntime()) return previewBridge.saveWorldBook(book);
    await commitBytes(
      'begin_world_info_commit',
      'append_world_info_commit_chunk',
      'finish_world_info_commit',
      'abort_world_info_commit',
      { name: book.name },
      encodeUtf8(serializeWorldBook(book)),
    );
  },

  async deleteWorldBook(name: string): Promise<void> {
    if (!isTauriRuntime()) return previewBridge.deleteWorldBook(name);
    await invoke('delete_world_info', { dto: { name } });
  },

  async savePreset(preset: DialoguePreset): Promise<void> {
    if (!isTauriRuntime()) return previewBridge.savePreset(preset);
    const merged = {
      ...(preset.rawJson ?? {}),
      system_prompt: preset.systemPrompt,
      temperature: preset.temperature,
      openai_max_tokens: preset.maxTokens,
      openai_max_context: preset.contextTurns * 256,
    };
    await invoke('save_preset', {
      dto: {
        name: preset.name,
        apiId: 'openai',
        preset_json: JSON.stringify(merged, null, 2),
      },
    });
  },

  async deletePreset(name: string): Promise<void> {
    if (!isTauriRuntime()) return previewBridge.deletePreset(name);
    await invoke('delete_preset', { dto: { name, apiId: 'openai' } });
  },

  async savePersonas(personas: PersonaItem[]): Promise<void> {
    if (!isTauriRuntime()) return previewBridge.savePersonas(personas);
    const existing = await invoke<Record<string, unknown>>('get_sillytavern_settings').catch(
      (): Record<string, unknown> => ({}),
    );
    const powerUser = ((existing.power_user as Record<string, unknown>) ?? {});
    const personasMap: Record<string, string> = {};
    const descriptionsMap: Record<string, { description: string }> = {};
    let defaultPersona = personas[0]?.id ?? 'default';

    for (const p of personas) {
      personasMap[p.id] = p.name;
      descriptionsMap[p.id] = { description: p.description };
      if (p.isDefault) defaultPersona = p.id;
    }

    const updated = {
      ...existing,
      power_user: {
        ...powerUser,
        personas: personasMap,
        persona_descriptions: descriptionsMap,
        default_persona: defaultPersona,
      },
    };
    await commitBytes(
      'begin_settings_commit',
      'append_settings_commit_chunk',
      'finish_settings_commit',
      'abort_settings_commit',
      {},
      encodeUtf8(JSON.stringify(updated, null, 2)),
    );
  },

  async saveConnection(conn: ModelConnectionProfile, apiKeyPlain?: string): Promise<ModelConnectionProfile> {
    if (!isTauriRuntime()) {
      await previewBridge.saveConnection(conn);
      return conn;
    }
    let secretId = conn.secretId;
    if (apiKeyPlain && apiKeyPlain.trim()) {
      const secretKey = `api_key_${conn.source}`;
      const res = await invoke<{ id?: string }>('write_secret', {
        dto: { key: secretKey, value: apiKeyPlain.trim(), label: conn.name },
      }).catch(() => ({ id: undefined }));
      if (res?.id) secretId = res.id;
    }

    await invoke('save_llm_connection', {
      dto: {
        connection: {
          id: conn.id,
          name: conn.name,
          source: conn.source,
          model: conn.model,
          custom_url: conn.customUrl || null,
          secret_id: secretId || null,
        },
      },
    });
    return { ...conn, secretId, apiKeyHint: secretId ? '已安全保存密钥' : conn.apiKeyHint };
  },

  async deleteConnection(id: string): Promise<void> {
    if (!isTauriRuntime()) return previewBridge.deleteConnection(id);
    await invoke('delete_llm_connection', { dto: { connectionId: id } });
  },

  async testConnection(conn: ModelConnectionProfile): Promise<void> {
    if (!isTauriRuntime()) return;
    await invoke('get_chat_completions_status', {
      dto: {
        chat_completion_source: conn.source,
        custom_url: conn.customUrl ?? '',
        secret_id: conn.secretId ?? null,
        bypass_status_check: false,
      },
      locale: 'zh-CN',
    });
  },

  async streamReply(params: {
    character: CharacterCard;
    persona?: PersonaItem;
    preset: DialoguePreset;
    worldBooks: WorldBook[];
    messages: ChatMessage[];
    connection?: ModelConnectionProfile;
    onDelta: (fullText: string) => void;
  }): Promise<{ streamId: string; fullText: string }> {
    const streamId = `gen-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const controller = new AbortController();
    activeStreams.set(streamId, controller);

    try {
      if (!isTauriRuntime()) {
        const text = await previewBridge.streamPreviewReply(
          params.character.name,
          params.onDelta,
          controller.signal,
        );
        return { streamId, fullText: text };
      }

      const conn = params.connection;
      if (!conn) {
        throw new Error('请先在「设置 → 模型与通行密钥」里配置并启用大模型');
      }

      const wireMessages = buildChatCompletionMessages({
        character: params.character,
        persona: params.persona,
        preset: params.preset,
        worldBooks: params.worldBooks,
        messages: params.messages,
      });

      await invoke('start_chat_completion_stream', {
        streamId,
        dto: {
          chat_completion_source: conn.source,
          model: conn.model,
          custom_url: conn.customUrl ?? '',
          secret_id: conn.secretId ?? null,
          messages: wireMessages,
          temperature: params.preset.temperature,
          max_tokens: params.preset.maxTokens,
          stream: true,
        },
        locale: 'zh-CN',
      });

      let afterSeq = 0;
      let fullText = '';

      while (!controller.signal.aborted) {
        const res = await invoke<{
          events: Array<{
            type: 'chunk' | 'done' | 'error';
            seq: number;
            data?: string;
            message?: string;
          }>;
          status: 'running' | 'done' | 'error' | 'cancelled';
        }>('read_generation_stream', { streamId, afterSeq });

        for (const ev of res.events) {
          afterSeq = Math.max(afterSeq, ev.seq);
          if (ev.type === 'chunk' && ev.data) {
            const delta = extractTextDeltaFromStreamChunk(ev.data);
            if (delta) {
              fullText += delta;
              params.onDelta(fullText);
            }
          } else if (ev.type === 'error') {
            throw new Error(ev.message || '大模型返回异常');
          }
        }

        if (res.status === 'done' || res.status === 'cancelled') break;
        if (res.status === 'error') throw new Error('生成过程意外中断');

        await new Promise((r) => setTimeout(r, 45));
      }

      await invoke('close_generation_stream', { streamId }).catch(() => {});
      return { streamId, fullText };
    } finally {
      activeStreams.delete(streamId);
    }
  },

  async cancelStream(streamId?: string): Promise<void> {
    if (streamId) {
      activeStreams.get(streamId)?.abort();
      if (isTauriRuntime()) {
        await invoke('cancel_generation', { requestId: streamId }).catch(() => {});
      }
      return;
    }
    for (const [id, ctrl] of activeStreams.entries()) {
      ctrl.abort();
      if (isTauriRuntime()) {
        await invoke('cancel_generation', { requestId: id }).catch(() => {});
      }
    }
  },

  async importFullBackup(): Promise<boolean> {
    if (!isTauriRuntime()) return false;
    const res = await invoke<{ cancelled: boolean; job_id?: string }>('import_data_archive_from_picker');
    if (res.cancelled || !res.job_id) return false;
    await this.pollArchiveJob(res.job_id);
    return true;
  },

  async exportFullBackup(): Promise<void> {
    if (!isTauriRuntime()) return;
    const jobId = await invoke<string>('start_export_data_archive');
    await this.pollArchiveJob(jobId);
    await invoke('save_export_data_archive', { jobId });
  },

  async pollArchiveJob(jobId: string): Promise<void> {
    for (let i = 0; i < 600; i++) {
      const status = await invoke<{ state: string; error?: string }>('get_data_archive_job_status', {
        jobId,
      });
      if (status.state === 'completed') return;
      if (status.state === 'failed' || status.state === 'cancelled') {
        throw new Error(status.error || '备份任务未能完成');
      }
      await new Promise((r) => setTimeout(r, 250));
    }
    throw new Error('备份处理超时');
  },

  async checkForUpdate(): Promise<{
    hasUpdate: boolean;
    currentVersion: string;
    latestVersion: string;
    releaseName: string;
    releaseNotes: string;
    htmlUrl: string;
    ipaDownloadUrl?: string;
    ipaFileName?: string;
    ipaSizeBytes?: number;
  }> {
    if (!isTauriRuntime()) {
      return {
        hasUpdate: false,
        currentVersion: '1.0.0',
        latestVersion: '1.0.0',
        releaseName: '苹果酒馆 v1.0.0',
        releaseNotes: '当前为预览模式，正式包内会直接连接发布仓库拉取最新苹果安装包。',
        htmlUrl: 'https://github.com/shu2223/AppleTavern/releases/latest',
      };
    }

    const res = await invoke<{
      has_update: boolean;
      current_version: string;
      latest_release?: {
        tag_name: string;
        version?: string;
        name: string;
        body: string;
        html_url: string;
        ipa_download_url?: string;
        ipa_file_name?: string;
        ipa_size_bytes?: number;
      };
    }>('check_for_update', { channel: 'stable' });

    const rel = res.latest_release;
    return {
      hasUpdate: res.has_update,
      currentVersion: res.current_version,
      latestVersion: rel?.version || rel?.tag_name || res.current_version,
      releaseName: rel?.name || rel?.tag_name || '',
      releaseNotes: rel?.body || '',
      htmlUrl: rel?.html_url || 'https://github.com/shu2223/AppleTavern/releases/latest',
      ipaDownloadUrl: rel?.ipa_download_url,
      ipaFileName: rel?.ipa_file_name,
      ipaSizeBytes: rel?.ipa_size_bytes,
    };
  },

  async downloadReleaseIpa(url: string, fileName: string): Promise<void> {
    if (!isTauriRuntime()) {
      window.open(url, '_blank', 'noopener');
      return;
    }
    await invoke('download_release_ipa', { url, fileName });
  },

  async syncNativeBackdrop(isDark: boolean): Promise<void> {
    if (!isTauriRuntime()) return;
    const snap = await invoke<{ revision?: number } | null>('get_window_snapshot').catch(
      () => null,
    );
    const windowRevision = typeof snap?.revision === 'number' ? snap.revision : 0;
    const color: [number, number, number] = isDark ? [0, 0, 0] : [255, 255, 255];
    await invoke('set_window_backdrop', {
      request: {
        windowRevision,
        color,
        wallpaper: { resourcePath: null, size: 'cover', position: 'center' },
      },
    }).catch(() => {});
  },
};
