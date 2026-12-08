import {
  createMessageId,
  serializeChatToJsonl,
} from '../domain/chatSerializer.ts';
import {
  buildChatCompletionMessages,
  extractTextDeltaFromStreamChunk,
  extractTextFromCompletionResponse,
} from '../domain/promptBuilder.ts';
import {
  createDefaultDialoguePreset,
  isPngBytes,
  parseCharacterRegexScripts,
  parsePresetFromRaw,
  parseWorldBookJson,
  serializePresetToRaw,
  serializeWorldBookExportJson,
  serializeWorldBookPayload,
} from '../domain/nativeCodecs.ts';
import type {
  AppPreferences,
  CharacterCard,
  CharacterImportResult,
  ChatMessage,
  ChatSession,
  ChatSummary,
  DialoguePreset,
  IosPolicyCapabilities,
  ModelConnectionProfile,
  PersonaItem,
  ProviderModelCandidate,
  ProviderSourceId,
  ThemeMode,
  WorldBook,
} from '../domain/types.ts';
import { DEFAULT_APP_PREFERENCES } from '../domain/types.ts';
import { previewBridge } from './browserPreviewBridge.ts';
import {
  getDebugLogEntries,
  recordDebugLog,
  sanitizeDiagnosticText,
} from './debugLog.ts';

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

function formatUpstreamFailure(raw: Record<string, unknown>): string | null {
  const code = typeof raw.code === 'string' ? raw.code : '';
  if (!code) return null;

  let base: string;
  switch (code) {
    case 'network.timeout':
      base = '请求超时，目标服务未在规定时间内响应';
      break;
    case 'network.connect_failed':
      base = '无法连接到目标服务，请检查网络或接入地址';
      break;
    case 'network.proxy_failed':
      base = '代理连接失败，请检查代理配置';
      break;
    case 'network.dns_failed':
      base = '无法解析目标服务域名，请检查接入地址或网络';
      break;
    case 'network.tls_failed':
      base = '无法建立安全连接（证书或网络环境异常）';
      break;
    case 'network.body_interrupted':
      base = '响应传输中途中断，请重试';
      break;
    case 'network.redirect_rejected':
      base = '目标地址重定向被拒绝';
      break;
    case 'network.request_failed':
      base = '网络请求失败';
      break;
    default:
      base = '上游服务请求失败';
      break;
  }

  const endpoint = typeof raw.endpoint === 'string' ? raw.endpoint.trim() : '';
  return endpoint ? `${base} (${endpoint})` : base;
}

const COMMAND_ERROR_VARIANTS = [
  'BadRequest',
  'Unauthorized',
  'Forbidden',
  'NotFound',
  'Conflict',
  'Cancelled',
  'TooManyRequests',
  'InternalServerError',
] as const;

export function formatHostError(err: unknown, fallback: string): string {
  if (err instanceof Error && err.message.trim()) {
    return err.message.trim();
  }
  if (typeof err === 'string' && err.trim()) {
    const trimmed = err.trim();
    if (trimmed === 'Endpoint authorization cancelled by user') {
      return '已取消自定义接入地址的连接授权';
    }
    return trimmed;
  }
  if (err && typeof err === 'object') {
    const rec = err as Record<string, unknown>;
    if (rec.UpstreamFailure && typeof rec.UpstreamFailure === 'object') {
      const formatted = formatUpstreamFailure(rec.UpstreamFailure as Record<string, unknown>);
      if (formatted) return formatted;
    }
    if (typeof rec.code === 'string' && typeof rec.message_key === 'string') {
      const formatted = formatUpstreamFailure(rec);
      if (formatted) return formatted;
    }
    for (const variant of COMMAND_ERROR_VARIANTS) {
      const inner = rec[variant];
      if (typeof inner === 'string' && inner.trim()) {
        return formatHostError(inner, fallback);
      }
      if (inner && typeof inner === 'object') {
        const nested = formatHostError(inner, '');
        if (nested) return nested;
      }
    }
    if (typeof rec.message === 'string' && rec.message.trim()) {
      return rec.message.trim();
    }
    if (typeof rec.error === 'string' && rec.error.trim()) {
      return rec.error.trim();
    }
    if (rec.error && typeof rec.error === 'object') {
      const nested = formatHostError(rec.error, '');
      if (nested) return nested;
    }
  }
  return fallback;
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
  try {
    return await fn<T>(cmd, args, options);
  } catch (err) {
    if (cmd !== 'devlog_append_frontend_logs') {
      recordDebugLog('error', 'ipc.invoke', `${cmd} failed: ${formatHostError(err, 'unknown error')}`);
    }
    throw err;
  }
}

const PREFS_SETTINGS_KEY = 'apple_tavern_preferences';
const CUSTOM_PERSONAS_SETTINGS_KEY = 'apple_tavern_personas';
const CHUNK_SIZE = 256 * 1024;

export const PROVIDER_SECRET_KEYS: Record<ProviderSourceId, string> = {
  openai: 'api_key_openai',
  claude: 'api_key_claude',
  makersuite: 'api_key_makersuite',
  openrouter: 'api_key_openrouter',
  deepseek: 'api_key_deepseek',
  nanogpt: 'api_key_nanogpt',
  custom: 'api_key_custom',
};

export function defaultModelForSource(source: ProviderSourceId): string {
  switch (source) {
    case 'claude':
      return 'claude-3-5-sonnet-latest';
    case 'makersuite':
      return 'gemini-2.5-flash';
    case 'openrouter':
      return 'openai/gpt-4o-mini';
    case 'deepseek':
      return 'deepseek-chat';
    case 'nanogpt':
      return 'deepseek/deepseek-v3.2';
    case 'openai':
    case 'custom':
    default:
      return 'gpt-4o-mini';
  }
}

export function extractProviderModels(raw: unknown): ProviderModelCandidate[] {
  let list: unknown[] = [];
  if (Array.isArray(raw)) {
    list = raw;
  } else if (raw && typeof raw === 'object') {
    const rec = raw as Record<string, unknown>;
    if (Array.isArray(rec.data)) {
      list = rec.data;
    } else if (Array.isArray(rec.models)) {
      list = rec.models;
    }
  }

  const seen = new Set<string>();
  const out: ProviderModelCandidate[] = [];

  for (const item of list) {
    let id = '';
    let label: string | undefined;

    if (typeof item === 'string') {
      id = item.trim();
    } else if (item && typeof item === 'object') {
      const rec = item as Record<string, unknown>;
      const rawId = typeof rec.id === 'string' ? rec.id.trim() : '';
      const rawName = typeof rec.name === 'string' ? rec.name.trim() : '';
      id = rawId || (rawName ? rawName.replace(/^models\//, '') : '');
      const displayName =
        (typeof rec.display_name === 'string' && rec.display_name.trim()) ||
        (typeof rec.displayName === 'string' && rec.displayName.trim()) ||
        (rawName && rawName !== id && rawName !== `models/${id}` ? rawName : '');
      if (displayName && displayName !== id) {
        label = displayName;
      }
    }

    if (!id || seen.has(id)) continue;
    seen.add(id);
    out.push(label ? { id, label } : { id });
  }

  out.sort((a, b) => a.id.localeCompare(b.id, undefined, { sensitivity: 'base' }));
  return out;
}

export function normalizeCharacterStem(characterId: string): string {
  return characterId.trim().replace(/\.png$/i, '');
}

export function normalizeConnectionId(raw: string): string {
  const cleaned = raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 128);
  return cleaned || `conn-${Date.now()}`;
}

function encodeUtf8(text: string): Uint8Array {
  return new TextEncoder().encode(text);
}

function decodeUtf8Bytes(raw: unknown): Uint8Array {
  if (raw instanceof ArrayBuffer) return new Uint8Array(raw);
  if (ArrayBuffer.isView(raw)) {
    return new Uint8Array(raw.buffer, raw.byteOffset, raw.byteLength);
  }
  if (Array.isArray(raw)) {
    return new Uint8Array(raw);
  }
  if (typeof raw === 'string') {
    return encodeUtf8(raw);
  }
  return encodeUtf8(JSON.stringify(raw ?? {}));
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

export function extractClientVersion(raw: unknown): string {
  if (typeof raw === 'string' && raw.trim()) {
    return raw.trim();
  }
  if (raw && typeof raw === 'object') {
    const rec = raw as Record<string, unknown>;
    if (typeof rec.tauriVersion === 'string' && rec.tauriVersion.trim()) {
      return rec.tauriVersion.trim();
    }
    if (typeof rec.pkgVersion === 'string' && rec.pkgVersion.trim()) {
      return rec.pkgVersion.trim();
    }
  }
  return '1.0.7';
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
  const begin = await invoke<{ sessionId: string; maxFrameBytes?: number }>(beginCmd, beginArgs);
  const sessionId = begin.sessionId;
  const frameLimit =
    typeof begin.maxFrameBytes === 'number' && begin.maxFrameBytes >= 1024
      ? Math.min(CHUNK_SIZE, begin.maxFrameBytes)
      : CHUNK_SIZE;
  try {
    let offset = 0;
    while (offset < bytes.byteLength) {
      const slice = bytes.slice(offset, offset + frameLimit);
      await window.__TAURI__!.core!.invoke(appendCmd, slice, {
        headers: {
          'session-id': sessionId,
          'offset': String(offset),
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
  mes_example?: string;
  avatar: string;
  fav: boolean;
  date_last_chat: number;
  alternate_greetings?: string[];
  system_prompt?: string;
  post_history_instructions?: string;
  creator_notes?: string;
  extensions?: Record<string, unknown> | null;
  character_book?: Record<string, unknown> | null;
  json_data?: string | null;
}

export function mapCharacterDto(dto: RawCharacterDto): CharacterCard {
  const ext = (dto.extensions ?? {}) as Record<string, unknown>;
  const world = typeof ext.world === 'string' ? ext.world : '';
  const stem = normalizeCharacterStem(dto.avatar || '') || dto.name;
  const tagline =
    dto.creator_notes?.split('\n')[0]?.trim() ||
    dto.personality?.trim() ||
    dto.description?.split('\n')[0]?.trim() ||
    '';

  return {
    id: stem,
    name: dto.name || stem,
    tagline,
    description: dto.description || '',
    personality: dto.personality || '',
    scenario: dto.scenario || '',
    firstMessage: dto.first_mes || '',
    alternateGreetings: Array.isArray(dto.alternate_greetings) ? dto.alternate_greetings : [],
    mesExample: dto.mes_example || '',
    systemPrompt: dto.system_prompt || '',
    postHistoryInstructions: dto.post_history_instructions || '',
    fav: Boolean(dto.fav),
    linkedWorldBook: world,
    avatarUrl: dto.avatar ? `/characters/${encodeURIComponent(dto.avatar)}` : '',
    dateLastChat: dto.date_last_chat || 0,
    rawCardJson: typeof dto.json_data === 'string' ? dto.json_data : undefined,
    regexScripts: parseCharacterRegexScripts(
      ext,
      typeof dto.json_data === 'string' ? dto.json_data : undefined,
    ),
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
  const normalizedCharId = normalizeCharacterStem(characterId);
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
    characterId: normalizedCharId,
    characterName: dto.character_name,
    userName: dto.user_name || '我',
    fileName: dto.file_name,
    createDate: dto.create_date,
    messages,
    personaName: typeof meta.persona_name === 'string' && meta.persona_name ? meta.persona_name : undefined,
    worldBooks:
      meta.world_books_override === true && Array.isArray(meta.world_books)
        ? (meta.world_books as string[])
        : Array.isArray(meta.world_books) && meta.world_books.length > 0
          ? (meta.world_books as string[])
          : undefined,
    presetName: typeof meta.preset_name === 'string' && meta.preset_name ? meta.preset_name : undefined,
    wallpaperUrl: typeof meta.wallpaper_url === 'string' && meta.wallpaper_url ? meta.wallpaper_url : undefined,
    rawMetadata: meta,
  };
}

interface SillyTavernSettingsEnvelope {
  settings?: string | Record<string, unknown>;
  tauritavern_settings_revision?: unknown;
  openai_settings?: unknown[];
  openai_setting_names?: unknown[];
  world_names?: unknown[];
}

function parseJsonRecord(raw: unknown): Record<string, unknown> {
  if (typeof raw === 'string') {
    try {
      const parsed = JSON.parse(raw);
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
        ? (parsed as Record<string, unknown>)
        : {};
    } catch {
      return {};
    }
  }
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    return raw as Record<string, unknown>;
  }
  return {};
}

export function sanitizePreferences(raw: unknown): AppPreferences {
  const rec = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const theme: ThemeMode =
    rec.theme === 'light' || rec.theme === 'dark' || rec.theme === 'system'
      ? rec.theme
      : DEFAULT_APP_PREFERENCES.theme;
  const rawScale = typeof rec.fontScaleIndex === 'number' ? Math.round(rec.fontScaleIndex) : 2;
  const fontScaleIndex = Math.min(4, Math.max(0, Number.isFinite(rawScale) ? rawScale : 2));
  const notifyOnBackgroundDone =
    typeof rec.notifyOnBackgroundDone === 'boolean'
      ? rec.notifyOnBackgroundDone
      : DEFAULT_APP_PREFERENCES.notifyOnBackgroundDone;

  const pinnedChats = Array.isArray(rec.pinnedChats)
    ? rec.pinnedChats
        .filter((p): p is { characterId: string; fileName: string } => {
          return (
            Boolean(p) &&
            typeof p === 'object' &&
            typeof (p as Record<string, unknown>).characterId === 'string' &&
            typeof (p as Record<string, unknown>).fileName === 'string'
          );
        })
        .map((p) => ({
          characterId: normalizeCharacterStem(p.characterId),
          fileName: p.fileName,
        }))
    : [];

  const enabledWorldBooks = Array.isArray(rec.enabledWorldBooks)
    ? rec.enabledWorldBooks.filter((w): w is string => typeof w === 'string' && w.length > 0)
    : [];

  const connectionModels: Record<string, string> = {};
  if (rec.connectionModels && typeof rec.connectionModels === 'object' && !Array.isArray(rec.connectionModels)) {
    for (const [k, v] of Object.entries(rec.connectionModels as Record<string, unknown>)) {
      if (typeof v === 'string' && v.trim()) {
        connectionModels[k] = v.trim();
      }
    }
  }

  return {
    theme,
    fontScaleIndex,
    notifyOnBackgroundDone,
    pinnedChats,
    activeConnectionId: typeof rec.activeConnectionId === 'string' ? rec.activeConnectionId : '',
    activePresetName:
      typeof rec.activePresetName === 'string'
        ? rec.activePresetName
        : DEFAULT_APP_PREFERENCES.activePresetName,
    activePersonaId:
      typeof rec.activePersonaId === 'string'
        ? rec.activePersonaId
        : DEFAULT_APP_PREFERENCES.activePersonaId,
    enabledWorldBooks,
    connectionModels,
  };
}

function extractPersonaDescription(raw: unknown): string {
  if (typeof raw === 'string') return raw;
  if (raw && typeof raw === 'object') {
    const desc = (raw as Record<string, unknown>).description;
    if (typeof desc === 'string') return desc;
  }
  return '';
}

export function extractWorldBookNames(raw: unknown): string[] {
  try {
    const decoded = decodeUtf8(raw);
    const parsed = JSON.parse(decoded);
    if (!Array.isArray(parsed)) return [];
    const seen = new Set<string>();
    const names: string[] = [];
    for (const item of parsed) {
      let name = '';
      if (typeof item === 'string') {
        name = item.trim();
      } else if (item && typeof item === 'object') {
        const rec = item as Record<string, unknown>;
        if (typeof rec.file_id === 'string' && rec.file_id.trim()) {
          name = rec.file_id.trim();
        } else if (typeof rec.name === 'string' && rec.name.trim()) {
          name = rec.name.trim();
        }
      }
      if (name && !seen.has(name)) {
        seen.add(name);
        names.push(name);
      }
    }
    return names;
  } catch {
    return [];
  }
}

async function loadSettingsEnvelope(): Promise<{
  envelope: SillyTavernSettingsEnvelope;
  userSettings: Record<string, unknown>;
}> {
  const raw = await invoke<unknown>('get_sillytavern_settings').catch(() => null);
  if (!raw) {
    return { envelope: {}, userSettings: {} };
  }
  try {
    const envelope = JSON.parse(decodeUtf8(raw)) as SillyTavernSettingsEnvelope;
    const userSettings = parseJsonRecord(envelope.settings);
    return { envelope, userSettings };
  } catch {
    return { envelope: {}, userSettings: {} };
  }
}

async function saveSecretForSource(
  source: ProviderSourceId,
  apiKeyPlain: string,
  label: string,
): Promise<{ secretId: string; secretKey: string }> {
  const secretKey = PROVIDER_SECRET_KEYS[source];
  const raw = await invoke<unknown>('write_secret', {
    dto: {
      key: secretKey,
      value: apiKeyPlain.trim(),
      label: label.trim() || source,
    },
  });
  let secretId = '';
  if (typeof raw === 'string') {
    secretId = raw.trim();
  } else if (raw && typeof raw === 'object' && typeof (raw as Record<string, unknown>).id === 'string') {
    secretId = ((raw as Record<string, unknown>).id as string).trim();
  }
  if (!secretId) {
    throw new Error('保存通行密钥失败，请重试');
  }
  return { secretId, secretKey };
}

const activeStreams = new Map<string, AbortController>();

async function stageBytes(
  kind: string,
  preferredExtension: string,
  bytes: Uint8Array,
): Promise<string> {
  const staged = await invoke<{ file_path: string; chunk_size?: number }>('stage_file_begin', {
    dto: {
      kind,
      preferred_extension: preferredExtension,
      size: bytes.byteLength,
    },
  });
  const chunkSize =
    typeof staged.chunk_size === 'number' && staged.chunk_size >= 1024
      ? Math.min(CHUNK_SIZE, staged.chunk_size)
      : CHUNK_SIZE;
  try {
    let offset = 0;
    while (offset < bytes.byteLength) {
      const slice = bytes.slice(offset, offset + chunkSize);
      await window.__TAURI__!.core!.invoke('stage_file_chunk', slice, {
        headers: {
          'file-path': encodeURIComponent(staged.file_path),
          'offset': String(offset),
        },
      });
      offset += slice.byteLength;
    }
    await invoke('stage_file_finish', {
      filePath: staged.file_path,
      expectedSize: bytes.byteLength,
    });
    return staged.file_path;
  } catch (err) {
    await invoke('stage_file_discard', { filePath: staged.file_path }).catch(() => {});
    throw err;
  }
}

async function deliverBytesViaShareSheet(
  kind: string,
  preferredExtension: string,
  fileName: string,
  bytes: Uint8Array,
): Promise<boolean> {
  const stagedPath = await stageBytes(kind, preferredExtension, bytes);
  try {
    const delivery = await invoke<{ delivered?: boolean } | null>('deliver_staged_file', {
      path: stagedPath,
      fileName,
    });
    return Boolean(delivery?.delivered);
  } finally {
    await invoke('stage_file_discard', { filePath: stagedPath }).catch(() => {});
  }
}

function triggerBrowserDownload(fileName: string, content: string, mime = 'application/json'): boolean {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  a.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  return true;
}

interface RawLorebookAdoptionDto {
  status?: 'none' | 'linked' | 'decision' | 'failed';
  world?: string;
  target?: string;
  can_update?: boolean;
  token?: string;
}

function mapImportCharacterResponse(res: {
  character: RawCharacterDto;
  lorebook?: RawLorebookAdoptionDto;
}): CharacterImportResult {
  const character = mapCharacterDto(res.character);
  const lb = res.lorebook;
  if (lb?.status === 'linked' && lb.world) {
    return {
      character: { ...character, linkedWorldBook: character.linkedWorldBook || lb.world },
      linkedLorebook: lb.world,
    };
  }
  if (lb?.status === 'decision' && lb.world && lb.target && lb.token) {
    return {
      character,
      lorebookDecision: {
        world: lb.world,
        target: lb.target,
        canUpdate: Boolean(lb.can_update),
        token: lb.token,
      },
    };
  }
  return { character };
}

export function buildChatCompletionRequestDto(params: {
  connection: ModelConnectionProfile;
  preset: DialoguePreset;
  messages: unknown[];
}): Record<string, unknown> {
  const { connection: conn, preset, messages } = params;
  const dto: Record<string, unknown> = {
    chat_completion_source: conn.source,
    custom_api_format: conn.source === 'custom' ? 'openai_compat' : '',
    model: conn.model,
    custom_url: conn.source === 'custom' ? (conn.customUrl ?? '') : '',
    secret_id: conn.secretId ?? null,
    messages,
    temperature: preset.temperature,
    max_tokens: preset.maxTokens,
    stream: preset.stream,
  };

  if (Number.isFinite(preset.topP) && preset.topP < 1) {
    dto.top_p = preset.topP;
  }
  if (Number.isFinite(preset.topK) && preset.topK > 0) {
    dto.top_k = Math.round(preset.topK);
  }
  if (Number.isFinite(preset.minP) && preset.minP > 0) {
    dto.min_p = preset.minP;
  }
  if (Number.isFinite(preset.topA) && preset.topA > 0) {
    dto.top_a = preset.topA;
  }
  if (Number.isFinite(preset.frequencyPenalty) && preset.frequencyPenalty !== 0) {
    dto.frequency_penalty = preset.frequencyPenalty;
  }
  if (Number.isFinite(preset.presencePenalty) && preset.presencePenalty !== 0) {
    dto.presence_penalty = preset.presencePenalty;
  }
  if (Number.isFinite(preset.repetitionPenalty) && preset.repetitionPenalty !== 1) {
    dto.repetition_penalty = preset.repetitionPenalty;
  }
  if (Number.isFinite(preset.seed) && preset.seed >= 0) {
    dto.seed = Math.round(preset.seed);
  }
  if (preset.stopStrings.length > 0) {
    dto.stop = preset.stopStrings;
  }
  if (preset.reasoningEffort.trim()) {
    dto.reasoning_effort = preset.reasoningEffort.trim();
  }
  if (preset.customIncludeBody.trim()) {
    dto.custom_include_body = preset.customIncludeBody.trim();
  }
  if (preset.customExcludeBody.trim()) {
    dto.custom_exclude_body = preset.customExcludeBody.trim();
  }

  return dto;
}

export const hostBridge = {
  async loadInitialData() {
    if (!isTauriRuntime()) {
      return previewBridge.loadInitialData();
    }

    await invoke('wait_for_backend_ready');

    const [
      bootstrap,
      fullCharactersRaw,
      versionRaw,
      settingsResult,
      presetsList,
      worldNamesRaw,
      connListRes,
      personasRaw,
    ] = await Promise.all([
      invoke<{
        ios_policy?: {
          capabilities?: {
            llm?: { endpoint_overrides?: boolean };
            content?: { external_import?: boolean };
          };
        };
        available_chat_completion_sources?: string[];
        characters?: RawCharacterDto[];
      }>('get_bootstrap_metadata'),
      invoke<RawCharacterDto[]>('get_all_characters', { shallow: false }).catch((err) => {
        recordDebugLog(
          'error',
          'ipc.characters',
          `get_all_characters failed: ${formatHostError(err, 'unknown error')}`,
        );
        return null;
      }),
      invoke<unknown>('get_client_version').catch(() => '1.0.7'),
      loadSettingsEnvelope(),
      invoke<string[]>('list_presets', { apiId: 'openai' }).catch((): string[] => []),
      invoke<unknown>('list_world_info').catch((): unknown => []),
      invoke<{
        connections: Array<{
          id: string;
          displayName?: string;
          name?: string;
          chatCompletionSource?: string;
          source?: string;
          customApiFormat?: string;
        }>;
      }>('list_llm_connections').catch(() => ({ connections: [] })),
      invoke<
        Record<
          string,
          {
            name?: string | null;
            description?: string | { description?: string } | null;
          }
        >
      >('get_personas').catch(() => ({})),
    ]);

    const version = extractClientVersion(versionRaw);
    const { envelope, userSettings } = settingsResult;
    const preferences = sanitizePreferences(userSettings[PREFS_SETTINGS_KEY]);

    const characterDtos =
      Array.isArray(fullCharactersRaw) ? fullCharactersRaw : (bootstrap.characters ?? []);
    const characters = characterDtos.map(mapCharacterDto);

    const pinnedDtos = preferences.pinnedChats.map((p) => ({
      character_name: normalizeCharacterStem(p.characterId),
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

    const pinnedSet = new Set(
      preferences.pinnedChats.map((p) => `${normalizeCharacterStem(p.characterId)}::${p.fileName}`),
    );
    const charById = new Map(characters.map((c) => [c.id, c]));

    const summaries: ChatSummary[] = recentRaw.map((r) => {
      const charId = normalizeCharacterStem(r.character_name);
      const char = charById.get(charId);
      return {
        characterId: charId,
        characterName: char?.name ?? charId,
        avatarUrl: char?.avatarUrl ?? '',
        fileName: r.file_name,
        preview: r.preview || '',
        lastTimestamp: r.date || 0,
        messageCount: r.message_count || 0,
        pinned: pinnedSet.has(`${charId}::${r.file_name}`),
      };
    });

    // Personas: merge avatar-backed cards (get_personas) + text-only personas in userSettings
    const powerUser = parseJsonRecord(userSettings.power_user);
    const defaultPersonaId =
      preferences.activePersonaId ||
      (typeof powerUser.default_persona === 'string' ? powerUser.default_persona : '');

    const personaMap = new Map<string, PersonaItem>();
    for (const [avatar, entry] of Object.entries(personasRaw ?? {})) {
      const name = (entry?.name ?? '').trim();
      const description = extractPersonaDescription(entry?.description);
      if (!name && !description) continue;
      personaMap.set(avatar, {
        id: avatar,
        name: name || avatar.replace(/\.png$/i, ''),
        description,
        avatarUrl: avatar ? `/User Avatars/${encodeURIComponent(avatar)}` : '',
        isDefault: avatar === defaultPersonaId,
      });
    }

    const customPersonas = Array.isArray(userSettings[CUSTOM_PERSONAS_SETTINGS_KEY])
      ? (userSettings[CUSTOM_PERSONAS_SETTINGS_KEY] as Array<Record<string, unknown>>)
      : [];
    for (const item of customPersonas) {
      if (!item || typeof item !== 'object') continue;
      const id = typeof item.id === 'string' ? item.id.trim() : '';
      const name = typeof item.name === 'string' ? item.name.trim() : '';
      if (!id || !name) continue;
      const existing = personaMap.get(id);
      personaMap.set(id, {
        id,
        name,
        description: typeof item.description === 'string' ? item.description : (existing?.description ?? ''),
        avatarUrl: existing?.avatarUrl ?? '',
        isDefault: id === defaultPersonaId,
      });
    }

    const personas = [...personaMap.values()];
    if (personas.length === 0) {
      personas.push({
        id: 'default',
        name: '我',
        description: '',
        avatarUrl: '',
        isDefault: true,
      });
    } else if (!personas.some((p) => p.isDefault)) {
      personas[0].isDefault = true;
    }

    // World books
    const worldBookNames = extractWorldBookNames(worldNamesRaw);
    const enabledWbSet = new Set(preferences.enabledWorldBooks);
    const worldBooks: WorldBook[] = await Promise.all(
      worldBookNames.map(async (name) => {
        const raw = await invoke<unknown>('get_world_info', { dto: { name } }).catch(() => '{}');
        return parseWorldBookJson(name, decodeUtf8(raw), enabledWbSet.has(name));
      }),
    );

    // Presets: prefer saved openai_settings/openai_setting_names from envelope, then fallback to restore_preset
    const envelopePresetMap = new Map<string, Record<string, unknown>>();
    const envNames = Array.isArray(envelope.openai_setting_names) ? envelope.openai_setting_names : [];
    const envConfigs = Array.isArray(envelope.openai_settings) ? envelope.openai_settings : [];
    for (let i = 0; i < envNames.length; i++) {
      const name = typeof envNames[i] === 'string' ? (envNames[i] as string).trim() : '';
      if (!name) continue;
      envelopePresetMap.set(name, parseJsonRecord(envConfigs[i]));
    }

    const presetNames = [...new Set([...envelopePresetMap.keys(), ...presetsList])];
    const presets: DialoguePreset[] = await Promise.all(
      presetNames.map(async (name) => {
        const fromEnvelope = envelopePresetMap.get(name);
        if (fromEnvelope) {
          return parsePresetFromRaw(name, fromEnvelope, preferences.activePresetName);
        }
        const restored = await invoke<{ isDefault: boolean; preset?: Record<string, unknown> }>(
          'restore_preset',
          { dto: { name, apiId: 'openai' } },
        ).catch((): { isDefault: boolean; preset?: Record<string, unknown> } => ({
          isDefault: false,
          preset: {},
        }));
        return parsePresetFromRaw(name, restored.preset ?? {}, preferences.activePresetName);
      }),
    );

    if (presets.length === 0) {
      presets.push(createDefaultDialoguePreset());
    } else if (!presets.some((p) => p.isDefault)) {
      presets[0].isDefault = true;
    }

    // Connections
    const connections: ModelConnectionProfile[] = await Promise.all(
      (connListRes.connections ?? []).map(async (summary) => {
        const loaded = await invoke<{
          connection?: {
            id: string;
            displayName?: string;
            provider?: {
              chatCompletionSource?: string;
              customApiFormat?: string;
            };
            endpoint?: {
              baseUrl?: string;
            };
            auth?: {
              secretRef?: {
                key?: string;
                id?: string;
                labelSnapshot?: string;
              };
            };
          } | null;
        }>('load_llm_connection', { dto: { connectionId: summary.id } }).catch(() => ({
          connection: null,
        }));
        const c = loaded.connection;
        const rawSource =
          c?.provider?.chatCompletionSource || summary.chatCompletionSource || summary.source || 'openai';
        const source = rawSource as ProviderSourceId;
        const secretId = c?.auth?.secretRef?.id;
        const secretKey = c?.auth?.secretRef?.key;
        const model = preferences.connectionModels[summary.id] || defaultModelForSource(source);
        return {
          id: summary.id,
          name: c?.displayName ?? summary.displayName ?? summary.name ?? summary.id,
          source,
          model,
          customUrl: c?.endpoint?.baseUrl ?? undefined,
          secretId: secretId ?? undefined,
          secretKey: secretKey ?? undefined,
          apiKeyHint: secretId ? '已安全保存密钥' : undefined,
          isActive: summary.id === preferences.activeConnectionId,
        };
      }),
    );

    const policy: IosPolicyCapabilities = {
      availableSources: bootstrap.available_chat_completion_sources ?? [
        'openai',
        'claude',
        'makersuite',
        'openrouter',
        'deepseek',
        'nanogpt',
      ],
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
    const { userSettings } = await loadSettingsEnvelope();
    const merged = { ...userSettings, [PREFS_SETTINGS_KEY]: preferences };
    await commitBytes(
      'begin_settings_commit',
      'append_settings_commit_chunk',
      'finish_settings_commit',
      'abort_settings_commit',
      { expectedRevision: null },
      encodeUtf8(JSON.stringify(merged, null, 2)),
    );
  },

  async getChat(characterId: string, fileName: string): Promise<ChatSession> {
    if (!isTauriRuntime()) return previewBridge.getChat(characterId, fileName);
    const stem = normalizeCharacterStem(characterId);
    const dto = await invoke<RawChatDto>('get_chat', {
      characterName: stem,
      fileName,
    });
    return mapChatDto(stem, dto);
  },

  async getCharacterChats(characterId: string): Promise<ChatSession[]> {
    if (!isTauriRuntime()) return previewBridge.getCharacterChats(characterId);
    const stem = normalizeCharacterStem(characterId);
    const list = await invoke<RawChatDto[]>('get_character_chats', {
      characterName: stem,
    });
    return list.map((d) => mapChatDto(stem, d));
  },

  async createChat(character: CharacterCard, userName: string, greeting?: string): Promise<ChatSession> {
    if (!isTauriRuntime()) return previewBridge.createChat(character, userName, greeting);
    const stem = normalizeCharacterStem(character.id);
    const dto = await invoke<RawChatDto>('create_chat', {
      dto: {
        character_name: stem,
        user_name: userName,
        first_message: greeting ?? character.firstMessage,
      },
    });
    return mapChatDto(stem, dto);
  },

  async saveChat(session: ChatSession): Promise<void> {
    if (!isTauriRuntime()) return previewBridge.saveChat(session);
    const stem = normalizeCharacterStem(session.characterId);
    const jsonl = serializeChatToJsonl(session);
    await commitBytes(
      'begin_chat_commit',
      'append_chat_commit_chunk',
      'finish_chat_commit',
      'abort_chat_commit',
      {
        target: {
          kind: 'character',
          characterId: stem,
          fileName: session.fileName,
        },
        operation: { kind: 'payload', force: true, coldSourceId: null },
      },
      encodeUtf8(jsonl),
      { commitReason: 'mutation' },
    );
  },

  async deleteChat(characterId: string, fileName: string): Promise<void> {
    if (!isTauriRuntime()) return previewBridge.deleteChat(characterId, fileName);
    await invoke('delete_chat', {
      characterName: normalizeCharacterStem(characterId),
      fileName,
    });
  },

  async saveCharacter(card: CharacterCard): Promise<CharacterCard> {
    if (!isTauriRuntime()) return previewBridge.saveCharacter(card);

    const existingCard = card.rawCardJson ? parseJsonRecord(card.rawCardJson) : {};
    const existingData = parseJsonRecord(existingCard.data);
    const existingTopExt = parseJsonRecord(existingCard.extensions);
    const existingDataExt = parseJsonRecord(existingData.extensions);

    const cardPayload = JSON.stringify({
      ...existingCard,
      spec: typeof existingCard.spec === 'string' ? existingCard.spec : 'chara_card_v2',
      spec_version: typeof existingCard.spec_version === 'string' ? existingCard.spec_version : '2.0',
      name: card.name,
      description: card.description,
      personality: card.personality,
      scenario: card.scenario,
      first_mes: card.firstMessage,
      mes_example: card.mesExample,
      post_history_instructions: card.postHistoryInstructions,
      creator_notes: card.tagline,
      fav: card.fav,
      extensions: {
        ...existingTopExt,
        fav: card.fav,
        world: card.linkedWorldBook,
      },
      data: {
        ...existingData,
        name: card.name,
        description: card.description,
        personality: card.personality,
        scenario: card.scenario,
        first_mes: card.firstMessage,
        alternate_greetings: card.alternateGreetings,
        mes_example: card.mesExample,
        system_prompt: card.systemPrompt,
        post_history_instructions: card.postHistoryInstructions,
        creator_notes: card.tagline,
        extensions: {
          ...existingDataExt,
          fav: card.fav,
          world: card.linkedWorldBook,
        },
      },
    });

    if (card.id) {
      const stem = normalizeCharacterStem(card.id);
      const updated = await invoke<RawCharacterDto>('update_character_card_data', {
        name: stem,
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

  async importCharactersFromPicker(): Promise<CharacterImportResult[]> {
    if (!isTauriRuntime()) return [];
    const picked = await invoke<Array<{ path: string; name: string }> | null>(
      'pick_import_files',
      { kind: 'character-card', multiple: true },
    );
    if (!picked || picked.length === 0) return [];
    const results: CharacterImportResult[] = [];
    for (const file of picked) {
      const res = await invoke<{
        character: RawCharacterDto;
        lorebook?: RawLorebookAdoptionDto;
      }>('import_character', {
        dto: {
          file_path: file.path,
          preserve_file_name: null,
        },
      });
      results.push(mapImportCharacterResponse(res));
    }
    return results;
  },

  async importCharactersFromFiles(files: File[]): Promise<CharacterImportResult[]> {
    if (files.length === 0) return [];
    if (!isTauriRuntime()) {
      const results: CharacterImportResult[] = [];
      for (const file of files) {
        results.push(await previewBridge.importCharacterFromFile(file));
      }
      return results;
    }

    const results: CharacterImportResult[] = [];
    for (const file of files) {
      const bytes = new Uint8Array(await file.arrayBuffer());
      const lowerName = file.name.toLowerCase();
      let ext: 'png' | 'json';
      if (isPngBytes(bytes)) {
        ext = 'png';
      } else if (lowerName.endsWith('.json')) {
        ext = 'json';
      } else if (file.type.startsWith('image/') || /\.(jpe?g|heic|heif|webp)$/i.test(lowerName)) {
        throw new Error(
          `「${file.name || '所选图片'}」已被相册压缩转存，角色卡内嵌数据已丢失。请使用「从文件导入」选取原图。`,
        );
      } else {
        throw new Error(`「${file.name || '所选文件'}」不是有效的角色卡原图或设定文件`);
      }

      const stagedPath = await stageBytes('character-card', ext, bytes);
      try {
        const res = await invoke<{
          character: RawCharacterDto;
          lorebook?: RawLorebookAdoptionDto;
        }>('import_character', {
          dto: {
            file_path: stagedPath,
            preserve_file_name: null,
          },
        });
        results.push(mapImportCharacterResponse(res));
      } finally {
        await invoke('stage_file_discard', { filePath: stagedPath }).catch(() => {});
      }
    }
    return results;
  },

  async resolveCharacterLorebookAdoption(
    characterId: string,
    choice: 'adopt' | 'update',
    token: string,
  ): Promise<{ world?: string }> {
    if (!isTauriRuntime()) return {};
    const res = await invoke<RawLorebookAdoptionDto>('resolve_character_lorebook_adoption', {
      dto: {
        name: normalizeCharacterStem(characterId),
        choice,
        token,
      },
    });
    return { world: res.world };
  },

  async exportCharacter(characterId: string): Promise<boolean> {
    if (!isTauriRuntime()) return false;
    const stem = normalizeCharacterStem(characterId);
    const rawBytes = await invoke<unknown>('export_character_content', {
      dto: { name: stem, format: 'png' },
    });
    const bytes = decodeUtf8Bytes(rawBytes);
    return deliverBytesViaShareSheet('character-export', 'png', `${stem}.png`, bytes);
  },

  async exportChat(session: ChatSession, fileName: string): Promise<boolean> {
    const content = serializeChatToJsonl(session);
    const cleanedName = fileName.replace(/[/\\]+/g, '-').trim() || `${session.characterId}.jsonl`;
    const safeName = cleanedName.toLowerCase().endsWith('.jsonl')
      ? cleanedName
      : `${cleanedName}.jsonl`;

    if (!isTauriRuntime()) {
      return triggerBrowserDownload(safeName, content);
    }

    return deliverBytesViaShareSheet('chat-export', 'jsonl', safeName, encodeUtf8(content));
  },

  async deleteCharacter(characterId: string): Promise<void> {
    if (!isTauriRuntime()) return previewBridge.deleteCharacter(characterId);
    await invoke('delete_character', {
      dto: {
        name: normalizeCharacterStem(characterId),
        delete_chats: true,
      },
    });
  },

  async saveWorldBook(book: WorldBook): Promise<void> {
    if (!isTauriRuntime()) return previewBridge.saveWorldBook(book);
    await commitBytes(
      'begin_world_info_commit',
      'append_world_info_commit_chunk',
      'finish_world_info_commit',
      'abort_world_info_commit',
      {},
      encodeUtf8(serializeWorldBookPayload(book)),
    );
  },

  async importWorldBookFromFile(file: File): Promise<string> {
    if (!isTauriRuntime()) {
      return previewBridge.importWorldBookFromFile(file);
    }
    const bytes = new Uint8Array(await file.arrayBuffer());
    const ext = isPngBytes(bytes) ? 'png' : 'json';
    const stagedPath = await stageBytes('worldinfo-import', ext, bytes);
    try {
      const res = await invoke<{ name: string }>('import_world_info', {
        dto: {
          file_path: stagedPath,
          original_filename: file.name || `world.${ext}`,
          converted_data: null,
        },
      });
      return res.name;
    } finally {
      await invoke('stage_file_discard', { filePath: stagedPath }).catch(() => {});
    }
  },

  async exportWorldBook(book: WorldBook): Promise<boolean> {
    const content = serializeWorldBookExportJson(book);
    const cleanedName = book.name.replace(/[/\\]+/g, '-').trim() || 'world';
    const safeName = cleanedName.toLowerCase().endsWith('.json')
      ? cleanedName
      : `${cleanedName}.json`;
    if (!isTauriRuntime()) {
      return triggerBrowserDownload(safeName, content);
    }
    return deliverBytesViaShareSheet('worldinfo-export', 'json', safeName, encodeUtf8(content));
  },

  async deleteWorldBook(name: string): Promise<void> {
    if (!isTauriRuntime()) return previewBridge.deleteWorldBook(name);
    await invoke('delete_world_info', { dto: { name } });
  },

  async savePreset(preset: DialoguePreset): Promise<void> {
    if (!isTauriRuntime()) return previewBridge.savePreset(preset);
    const merged = serializePresetToRaw(preset);
    await invoke('save_preset', {
      dto: {
        name: preset.name,
        apiId: 'openai',
        preset_json: JSON.stringify(merged, null, 2),
      },
    });
  },

  async exportPreset(preset: DialoguePreset): Promise<boolean> {
    const content = JSON.stringify(serializePresetToRaw(preset), null, 2);
    const cleanedName = preset.name.replace(/[/\\]+/g, '-').trim() || 'preset';
    const safeName = cleanedName.toLowerCase().endsWith('.json')
      ? cleanedName
      : `${cleanedName}.json`;
    if (!isTauriRuntime()) {
      return triggerBrowserDownload(safeName, content);
    }
    return deliverBytesViaShareSheet('preset-export', 'json', safeName, encodeUtf8(content));
  },

  async deletePreset(name: string): Promise<void> {
    if (!isTauriRuntime()) return previewBridge.deletePreset(name);
    await invoke('delete_preset', { dto: { name, apiId: 'openai' } });
  },

  async savePersonas(personas: PersonaItem[]): Promise<void> {
    if (!isTauriRuntime()) return previewBridge.savePersonas(personas);

    const [existingAvatarsMap, { userSettings }] = await Promise.all([
      invoke<Record<string, unknown>>('get_personas').catch(() => ({})),
      loadSettingsEnvelope(),
    ]);
    const existingAvatarIds = new Set(Object.keys(existingAvatarsMap ?? {}));
    const currentIds = new Set(personas.map((p) => p.id));

    for (const oldAvatarId of existingAvatarIds) {
      if (!currentIds.has(oldAvatarId)) {
        await invoke('delete_avatar', { avatar: oldAvatarId }).catch(() => {});
      }
    }

    const powerUser = parseJsonRecord(userSettings.power_user);
    const personasMap: Record<string, string> = {};
    const descriptionsMap: Record<string, { description: string }> = {};
    let defaultPersona = personas[0]?.id ?? 'default';

    for (const p of personas) {
      if (p.isDefault) defaultPersona = p.id;
      if (existingAvatarIds.has(p.id)) {
        personasMap[p.id] = p.name;
        descriptionsMap[p.id] = { description: p.description };
      }
    }

    const storedPersonas = personas.map((p) => ({
      id: p.id,
      name: p.name,
      description: p.description,
    }));

    const updated = {
      ...userSettings,
      [CUSTOM_PERSONAS_SETTINGS_KEY]: storedPersonas,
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
      { expectedRevision: null },
      encodeUtf8(JSON.stringify(updated, null, 2)),
    );
  },

  async saveConnection(conn: ModelConnectionProfile, apiKeyPlain?: string): Promise<ModelConnectionProfile> {
    if (!isTauriRuntime()) {
      await previewBridge.saveConnection(conn);
      return conn;
    }

    const trimmedCustomUrl = conn.customUrl?.trim() ?? '';
    if (conn.source === 'custom' && !trimmedCustomUrl) {
      throw new Error('请填写兼容接入地址');
    }

    const connectionId = normalizeConnectionId(conn.id);
    const expectedSecretKey = PROVIDER_SECRET_KEYS[conn.source];
    let secretId =
      !conn.secretKey || conn.secretKey === expectedSecretKey ? conn.secretId : undefined;
    let secretKey = secretId ? expectedSecretKey : undefined;

    if (apiKeyPlain && apiKeyPlain.trim()) {
      const savedSecret = await saveSecretForSource(
        conn.source,
        apiKeyPlain,
        conn.name || connectionId,
      );
      secretId = savedSecret.secretId;
      secretKey = savedSecret.secretKey;
    }

    const displayName = conn.name.trim() || `${conn.source} · ${conn.model}`;
    const definition = {
      schemaVersion: 1,
      kind: 'tauritavern.llmConnection',
      id: connectionId,
      displayName,
      provider:
        conn.source === 'custom'
          ? { chatCompletionSource: 'custom', customApiFormat: 'openai_compat' }
          : { chatCompletionSource: conn.source },
      endpoint: conn.source === 'custom' ? { baseUrl: trimmedCustomUrl } : {},
      auth: secretId
        ? {
            secretRef: {
              key: expectedSecretKey,
              id: secretId,
              labelSnapshot: displayName,
            },
          }
        : {},
      routing: {},
      adapterHints: {},
      capabilities: {},
    };

    await invoke('save_llm_connection', {
      dto: {
        connection: definition,
      },
    });

    return {
      ...conn,
      id: connectionId,
      name: displayName,
      customUrl: conn.source === 'custom' ? trimmedCustomUrl : undefined,
      secretId,
      secretKey,
      apiKeyHint: secretId ? '已安全保存密钥' : undefined,
    };
  },

  async deleteConnection(id: string): Promise<void> {
    if (!isTauriRuntime()) return previewBridge.deleteConnection(id);
    await invoke('delete_llm_connection', { dto: { connectionId: id } });
  },

  async testConnection(
    conn: ModelConnectionProfile,
    apiKeyPlain?: string,
  ): Promise<{ secretId?: string; secretKey?: string; models: ProviderModelCandidate[] }> {
    if (!isTauriRuntime()) {
      return { models: previewBridge.getSampleModels(conn.source) };
    }

    const trimmedCustomUrl = conn.customUrl?.trim() ?? '';
    if (conn.source === 'custom' && !trimmedCustomUrl) {
      throw new Error('请填写兼容接入地址');
    }

    const expectedSecretKey = PROVIDER_SECRET_KEYS[conn.source];
    let secretId =
      !conn.secretKey || conn.secretKey === expectedSecretKey ? conn.secretId : undefined;
    let secretKey = secretId ? expectedSecretKey : undefined;

    if (apiKeyPlain && apiKeyPlain.trim()) {
      const savedSecret = await saveSecretForSource(
        conn.source,
        apiKeyPlain,
        conn.name || conn.id,
      );
      secretId = savedSecret.secretId;
      secretKey = savedSecret.secretKey;
    }

    recordDebugLog(
      'info',
      'llm.test',
      `start source=${conn.source} model=${conn.model} customUrl=${Boolean(trimmedCustomUrl)} hasSecret=${Boolean(secretId)}`,
    );

    try {
      const statusRaw = await invoke<unknown>('get_chat_completions_status', {
        dto: {
          chat_completion_source: conn.source,
          custom_api_format: conn.source === 'custom' ? 'openai_compat' : '',
          custom_url: conn.source === 'custom' ? trimmedCustomUrl : '',
          secret_id: secretId ?? null,
          bypass_status_check: false,
        },
        locale: 'zh-CN',
      });
      const models = extractProviderModels(statusRaw);
      recordDebugLog(
        'info',
        'llm.test',
        `ok source=${conn.source} model=${conn.model} models=${models.length}`,
      );
      return { secretId, secretKey, models };
    } catch (err) {
      recordDebugLog(
        'error',
        'llm.test',
        `failed source=${conn.source} model=${conn.model} error=${formatHostError(err, 'unknown')}`,
      );
      throw err;
    }
  },

  async streamReply(params: {
    character: CharacterCard;
    persona?: PersonaItem;
    preset: DialoguePreset;
    worldBooks: WorldBook[];
    messages: ChatMessage[];
    connection?: ModelConnectionProfile;
    onDelta: (fullText: string) => void;
  }): Promise<{ streamId: string; fullText: string; cancelled?: boolean }> {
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
        return { streamId, fullText: text, cancelled: controller.signal.aborted };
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

      recordDebugLog(
        'info',
        'llm.stream',
        `start source=${conn.source} model=${conn.model} stream=${params.preset.stream} messages=${wireMessages.length} customUrl=${Boolean(conn.customUrl)} hasSecret=${Boolean(conn.secretId)}`,
      );

      const dto = buildChatCompletionRequestDto({
        connection: conn,
        preset: params.preset,
        messages: wireMessages,
      });

      if (!params.preset.stream) {
        const res = await invoke<unknown>('generate_chat_completion', {
          dto,
          requestId: streamId,
          locale: 'zh-CN',
        });
        const fullText = extractTextFromCompletionResponse(res);
        if (fullText) {
          params.onDelta(fullText);
        }
        return { streamId, fullText, cancelled: controller.signal.aborted };
      }

      await invoke('start_chat_completion_stream', {
        streamId,
        dto,
        locale: 'zh-CN',
      });

      let afterSeq = 0;
      let fullText = '';
      let cancelled = false;

      while (!controller.signal.aborted) {
        const res = await invoke<{
          events: Array<{
            type: 'chunk' | 'done' | 'error';
            seq: number;
            data?: string;
            message?: string;
            details?: Record<string, unknown>;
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
            const detail = ev.details
              ? formatHostError({ UpstreamFailure: ev.details }, '')
              : '';
            const rawMsg = ev.message?.trim() ?? '';
            const finalMsg =
              detail && (!rawMsg || rawMsg.startsWith('Could not ') || rawMsg.startsWith('The request ') || rawMsg.startsWith('Network '))
                ? detail
                : rawMsg || detail || '大模型返回异常';
            throw new Error(finalMsg);
          }
        }

        if (res.status === 'cancelled') {
          cancelled = true;
          break;
        }
        if (res.status === 'done') break;
        if (res.status === 'error') throw new Error('生成过程意外中断');

        await new Promise((r) => setTimeout(r, 45));
      }

      if (controller.signal.aborted) {
        cancelled = true;
      }

      await invoke('close_generation_stream', { streamId }).catch(() => {});
      return { streamId, fullText, cancelled };
    } catch (err) {
      if (isTauriRuntime()) {
        recordDebugLog(
          'error',
          'llm.stream',
          `failed source=${params.connection?.source ?? 'none'} model=${params.connection?.model ?? 'none'} error=${formatHostError(err, 'unknown')}`,
        );
      }
      throw err;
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

  async requestNotificationPermission(): Promise<void> {
    if (!isTauriRuntime()) return;
    await invoke('request_notification_permission').catch(() => {});
  },

  async ensureNotificationPermissionIfNeeded(): Promise<void> {
    if (!isTauriRuntime()) return;
    const state = await invoke<string>('get_notification_permission_state').catch(() => null);
    if (state === 'prompt') {
      await invoke('request_notification_permission').catch(() => {});
    }
  },

  async openExternalUrl(url: string): Promise<void> {
    if (!isTauriRuntime()) {
      window.open(url, '_blank', 'noopener');
      return;
    }
    await invoke('plugin:opener|open_url', { url });
  },

  async copyText(text: string): Promise<void> {
    if (isTauriRuntime()) {
      await invoke('plugin:clipboard-manager|write_text', { text });
      return;
    }
    if (!navigator.clipboard?.writeText) {
      throw new Error('当前环境不支持写入剪贴板');
    }
    await navigator.clipboard.writeText(text);
  },

  async showSystemNotification(title: string, body: string): Promise<void> {
    if (!isTauriRuntime()) return;
    await invoke('show_system_notification', {
      dto: { title, body },
    }).catch(() => {});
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
        currentVersion: '1.0.7',
        latestVersion: '1.0.7',
        releaseName: '苹果酒馆 v1.0.7',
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
    const color: [number, number, number] = isDark ? [0, 0, 0] : [255, 255, 255];
    await invoke('set_window_backdrop', {
      request: {
        windowRevision: 0,
        color,
        wallpaper: null,
      },
    }).catch(() => {});
  },

  async exportDebugLog(context?: {
    connections?: ModelConnectionProfile[];
    activeConnectionId?: string;
    version?: string;
    preferences?: AppPreferences;
  }): Promise<boolean> {
    if (isTauriRuntime()) {
      const res = await invoke<{ delivered?: boolean } | null>('devlog_export_bundle', {
        frontendEntries: getDebugLogEntries(),
      });
      return Boolean(res?.delivered);
    }

    const activeId =
      context?.activeConnectionId ||
      context?.preferences?.activeConnectionId ||
      context?.connections?.find((c) => c.isActive)?.id ||
      null;
    const summary = {
      meta: {
        exportedAt: new Date().toISOString(),
        mode: 'browser-preview',
        version: context?.version ?? '1.0.7',
      },
      llmConfig: {
        activeConnectionId: activeId,
        connectionModels: context?.preferences?.connectionModels ?? {},
        connections: (context?.connections ?? []).map((conn) => ({
          id: conn.id,
          displayName: sanitizeDiagnosticText(conn.name),
          isActive: conn.id === activeId,
          source: conn.source,
          model: conn.model,
          baseUrl: conn.customUrl ? sanitizeDiagnosticText(conn.customUrl) : undefined,
          hasSecret: Boolean(conn.secretId),
          secretKey: conn.secretKey ?? undefined,
        })),
        appPreferences: context?.preferences
          ? {
              theme: context.preferences.theme,
              fontScaleIndex: context.preferences.fontScaleIndex,
              notifyOnBackgroundDone: context.preferences.notifyOnBackgroundDone,
            }
          : undefined,
      },
      frontendLogs: getDebugLogEntries(),
    };
    const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
    return triggerBrowserDownload(
      `appletavern-debug-preview-${stamp}.json`,
      JSON.stringify(summary, null, 2),
    );
  },
};
