export type ThemeMode = 'system' | 'light' | 'dark';

export interface CharacterCard {
  id: string; // character storage stem without .png e.g. "Seraphina"
  name: string;
  tagline: string;
  description: string;
  personality: string;
  scenario: string;
  firstMessage: string;
  alternateGreetings: string[];
  systemPrompt: string;
  fav: boolean;
  linkedWorldBook: string;
  avatarUrl: string;
  dateLastChat: number;
  rawCardJson?: string;
}

export interface ChatMessageExtra {
  swipe_id?: number;
  swipes?: string[];
  imageDataUrl?: string;
  model?: string;
  [key: string]: unknown;
}

export interface ChatMessage {
  id: string;
  name: string;
  isUser: boolean;
  isSystem: boolean;
  sendDate: string;
  content: string;
  swipes: string[];
  swipeId: number;
  imageDataUrl?: string;
  extra: ChatMessageExtra;
}

export interface ChatSummary {
  characterId: string;
  characterName: string;
  avatarUrl: string;
  fileName: string;
  preview: string;
  lastTimestamp: number;
  messageCount: number;
  pinned: boolean;
}

export interface ChatSession {
  characterId: string;
  characterName: string;
  userName: string;
  fileName: string;
  createDate: string;
  messages: ChatMessage[];
  personaName?: string;
  worldBooks?: string[];
  presetName?: string;
  wallpaperUrl?: string;
  rawMetadata: Record<string, unknown>;
}

export interface PersonaItem {
  id: string;
  name: string;
  description: string;
  avatarUrl: string;
  isDefault: boolean;
}

export interface WorldBookEntry {
  uid: string;
  keys: string[];
  content: string;
  constant: boolean;
  enabled: boolean;
}

export interface WorldBook {
  name: string;
  enabled: boolean;
  entries: WorldBookEntry[];
}

export interface DialoguePreset {
  name: string;
  systemPrompt: string;
  temperature: number;
  maxTokens: number;
  contextTurns: number;
  isDefault: boolean;
  rawJson?: Record<string, unknown>;
}

export type ProviderSourceId =
  | 'openai'
  | 'claude'
  | 'makersuite'
  | 'openrouter'
  | 'deepseek'
  | 'custom';

export interface ModelConnectionProfile {
  id: string;
  name: string;
  source: ProviderSourceId;
  model: string;
  customUrl?: string;
  secretId?: string;
  secretKey?: string;
  apiKeyHint?: string;
  isActive: boolean;
}

export interface AppPreferences {
  theme: ThemeMode;
  fontScaleIndex: number; // 0..4 => 0.88, 0.94, 1.0, 1.08, 1.16
  notifyOnBackgroundDone: boolean;
  pinnedChats: Array<{ characterId: string; fileName: string }>;
  activeConnectionId: string;
  activePresetName: string;
  activePersonaId: string;
  enabledWorldBooks: string[];
  connectionModels: Record<string, string>;
}

export interface IosPolicyCapabilities {
  availableSources: string[];
  allowEndpointOverrides: boolean;
  allowExternalImport: boolean;
}

export const FONT_SCALE_STEPS = [0.88, 0.94, 1.0, 1.08, 1.16] as const;

export const DEFAULT_APP_PREFERENCES: AppPreferences = {
  theme: 'system',
  fontScaleIndex: 2,
  notifyOnBackgroundDone: true,
  pinnedChats: [],
  activeConnectionId: '',
  activePresetName: '默认对话预设',
  activePersonaId: 'default',
  enabledWorldBooks: [],
  connectionModels: {},
};
