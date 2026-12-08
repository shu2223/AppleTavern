export type ThemeMode = 'system' | 'light' | 'dark';

export interface CharacterRegexScript {
  id: string;
  scriptName: string;
  findRegex: string;
  replaceString: string;
  trimStrings: string[];
  placement: number[]; // 1 = user input, 2 = AI output
  disabled: boolean;
  markdownOnly: boolean;
  promptOnly: boolean;
  minDepth: number | null;
  maxDepth: number | null;
  substituteRegex: number; // 0 = none, 1 = raw, 2 = escaped
}

export interface CharacterCard {
  id: string; // character storage stem without .png e.g. "Seraphina"
  name: string;
  tagline: string;
  description: string;
  personality: string;
  scenario: string;
  firstMessage: string;
  alternateGreetings: string[];
  mesExample: string;
  systemPrompt: string;
  postHistoryInstructions: string;
  fav: boolean;
  linkedWorldBook: string;
  avatarUrl: string;
  dateLastChat: number;
  rawCardJson?: string;
  regexScripts?: CharacterRegexScript[];
}

export interface CharacterLorebookDecision {
  world: string;
  target: string;
  canUpdate: boolean;
  token: string;
}

export interface CharacterImportResult {
  character: CharacterCard;
  linkedLorebook?: string;
  lorebookDecision?: CharacterLorebookDecision;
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

export type WorldBookPosition = 0 | 1 | 2 | 3 | 4 | 5 | 6;
export type WorldBookRole = 0 | 1 | 2;

export interface WorldBookEntry {
  uid: string;
  comment: string;
  keys: string[];
  secondaryKeys: string[];
  selective: boolean;
  selectiveLogic: number; // 0=AND_ANY, 1=NOT_ALL, 2=NOT_ANY, 3=AND_ALL
  content: string;
  constant: boolean;
  enabled: boolean;
  order: number;
  position: WorldBookPosition;
  depth: number;
  role: WorldBookRole;
  probability: number;
  useProbability: boolean;
  scanDepth: number | null;
  caseSensitive: boolean | null;
  matchWholeWords: boolean | null;
  rawEntry?: Record<string, unknown>;
}

export interface WorldBook {
  name: string;
  enabled: boolean;
  entries: WorldBookEntry[];
  rawBook?: Record<string, unknown>;
}

export type PromptRole = 'system' | 'user' | 'assistant';
export type PromptInjectionPosition = 0 | 1;

export interface PresetPromptItem {
  identifier: string;
  name: string;
  role: PromptRole;
  content: string;
  enabled: boolean;
  marker: boolean;
  systemPrompt: boolean;
  injectionPosition: PromptInjectionPosition;
  injectionDepth: number;
  injectionOrder: number;
  forbidOverrides?: boolean;
  raw?: Record<string, unknown>;
}

export interface DialoguePreset {
  name: string;
  isDefault: boolean;
  temperature: number;
  maxTokens: number;
  maxContext: number;
  topP: number;
  topK: number;
  minP: number;
  topA: number;
  frequencyPenalty: number;
  presencePenalty: number;
  repetitionPenalty: number;
  seed: number;
  stream: boolean;
  reasoningEffort: string;
  stopStrings: string[];
  squashSystemMessages: boolean;
  assistantPrefill: string;
  continueNudgePrompt: string;
  wiFormat: string;
  scenarioFormat: string;
  personalityFormat: string;
  customIncludeBody: string;
  customExcludeBody: string;
  prompts: PresetPromptItem[];
  rawJson?: Record<string, unknown>;
}

export type ProviderSourceId =
  | 'openai'
  | 'claude'
  | 'makersuite'
  | 'openrouter'
  | 'deepseek'
  | 'nanogpt'
  | 'custom';

export interface ProviderModelCandidate {
  id: string;
  label?: string;
}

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
