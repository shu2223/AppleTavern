import type {
  CharacterCard,
  CharacterRegexScript,
  DialoguePreset,
  PresetPromptItem,
  PromptInjectionPosition,
  PromptRole,
  WorldBook,
  WorldBookEntry,
  WorldBookPosition,
  WorldBookRole,
} from './types.ts';

export const DEFAULT_PROMPT_ORDER_IDENTIFIERS = [
  'main',
  'worldInfoBefore',
  'personaDescription',
  'charDescription',
  'charPersonality',
  'scenario',
  'enhanceDefinitions',
  'nsfw',
  'worldInfoAfter',
  'dialogueExamples',
  'chatHistory',
  'jailbreak',
] as const;

const BUILTIN_MARKER_IDENTIFIERS = new Set([
  'worldInfoBefore',
  'worldInfoAfter',
  'personaDescription',
  'charDescription',
  'charPersonality',
  'scenario',
  'dialogueExamples',
  'chatHistory',
]);

interface BuiltinPromptSpec {
  identifier: string;
  name: string;
  role: PromptRole;
  content: string;
  marker: boolean;
  enabled: boolean;
}

const BUILTIN_PROMPT_SPECS: BuiltinPromptSpec[] = [
  {
    identifier: 'main',
    name: '主系统提示词',
    role: 'system',
    content: '请自然、细腻地扮演 {{char}}，与 {{user}} 进行一对一沉浸式对话。',
    marker: false,
    enabled: true,
  },
  {
    identifier: 'worldInfoBefore',
    name: '世界书（角色设定前）',
    role: 'system',
    content: '',
    marker: true,
    enabled: true,
  },
  {
    identifier: 'personaDescription',
    name: '我的人设描述',
    role: 'system',
    content: '',
    marker: true,
    enabled: true,
  },
  {
    identifier: 'charDescription',
    name: '角色背景与设定',
    role: 'system',
    content: '',
    marker: true,
    enabled: true,
  },
  {
    identifier: 'charPersonality',
    name: '角色性格特点',
    role: 'system',
    content: '',
    marker: true,
    enabled: true,
  },
  {
    identifier: 'scenario',
    name: '当前场景描述',
    role: 'system',
    content: '',
    marker: true,
    enabled: true,
  },
  {
    identifier: 'enhanceDefinitions',
    name: '补充设定增强',
    role: 'system',
    content:
      'If you have more knowledge of {{char}}, add to the character\'s lore and personality to enhance them but keep the Character Sheet\'s definitions absolute.',
    marker: false,
    enabled: false,
  },
  {
    identifier: 'nsfw',
    name: '辅助指导语',
    role: 'system',
    content: '',
    marker: false,
    enabled: true,
  },
  {
    identifier: 'worldInfoAfter',
    name: '世界书（角色设定后）',
    role: 'system',
    content: '',
    marker: true,
    enabled: true,
  },
  {
    identifier: 'dialogueExamples',
    name: '角色对话示例',
    role: 'system',
    content: '',
    marker: true,
    enabled: true,
  },
  {
    identifier: 'chatHistory',
    name: '历史聊天记录',
    role: 'system',
    content: '',
    marker: true,
    enabled: true,
  },
  {
    identifier: 'jailbreak',
    name: '历史后置指令',
    role: 'system',
    content: '',
    marker: false,
    enabled: true,
  },
];

const BUILTIN_SPEC_BY_ID = new Map(BUILTIN_PROMPT_SPECS.map((s) => [s.identifier, s]));

function isPlainRecord(val: unknown): val is Record<string, unknown> {
  return Boolean(val) && typeof val === 'object' && !Array.isArray(val);
}

function asFiniteNumber(val: unknown, fallback: number): number {
  if (typeof val === 'number' && Number.isFinite(val)) return val;
  if (typeof val === 'string' && val.trim() !== '') {
    const parsed = Number(val);
    if (Number.isFinite(parsed)) return parsed;
  }
  return fallback;
}

function asString(val: unknown, fallback = ''): string {
  return typeof val === 'string' ? val : fallback;
}

function asPromptRole(val: unknown): PromptRole {
  if (val === 'user' || val === 'assistant' || val === 'system') return val;
  return 'system';
}

function asInjectionPosition(val: unknown): PromptInjectionPosition {
  return val === 1 ? 1 : 0;
}

function parseStopStrings(val: unknown): string[] {
  if (Array.isArray(val)) {
    return val
      .map((item) => (typeof item === 'string' ? item : String(item ?? '')))
      .filter((s) => s.length > 0);
  }
  if (typeof val === 'string' && val.trim()) {
    return val
      .split(/\r?\n/)
      .map((s) => s.trim())
      .filter(Boolean);
  }
  return [];
}

export function createDefaultPresetPrompts(mainContent?: string): PresetPromptItem[] {
  return BUILTIN_PROMPT_SPECS.map((spec) => ({
    identifier: spec.identifier,
    name: spec.name,
    role: spec.role,
    content: spec.identifier === 'main' && mainContent !== undefined ? mainContent : spec.content,
    enabled: spec.enabled,
    marker: spec.marker,
    systemPrompt: true,
    injectionPosition: 0,
    injectionDepth: 4,
    injectionOrder: 100,
    forbidOverrides: false,
  }));
}

export function createDefaultDialoguePreset(
  name = '默认对话预设',
  isDefault = true,
): DialoguePreset {
  return {
    name,
    isDefault,
    temperature: 0.85,
    maxTokens: 1200,
    maxContext: 16384,
    topP: 1,
    topK: 0,
    minP: 0,
    topA: 0,
    frequencyPenalty: 0,
    presencePenalty: 0,
    repetitionPenalty: 1,
    seed: -1,
    stream: true,
    reasoningEffort: '',
    stopStrings: [],
    squashSystemMessages: false,
    assistantPrefill: '',
    continueNudgePrompt: '[Continue your last message without repeating its original content.]',
    wiFormat: '{0}',
    scenarioFormat: '{{scenario}}',
    personalityFormat: '{{personality}}',
    customIncludeBody: '',
    customExcludeBody: '',
    prompts: createDefaultPresetPrompts(),
  };
}

function mapRawPromptObject(
  rawObj: Record<string, unknown>,
  enabledOverride?: boolean,
): PresetPromptItem {
  const identifier =
    asString(rawObj.identifier).trim() ||
    `custom-${Math.random().toString(36).slice(2, 8)}`;
  const builtin = BUILTIN_SPEC_BY_ID.get(identifier);
  const marker =
    typeof rawObj.marker === 'boolean'
      ? rawObj.marker
      : BUILTIN_MARKER_IDENTIFIERS.has(identifier);

  return {
    identifier,
    name: asString(rawObj.name).trim() || builtin?.name || identifier,
    role: asPromptRole(rawObj.role),
    content: asString(rawObj.content),
    enabled:
      enabledOverride !== undefined
        ? enabledOverride
        : typeof rawObj.enabled === 'boolean'
          ? rawObj.enabled
          : (builtin?.enabled ?? true),
    marker,
    systemPrompt:
      typeof rawObj.system_prompt === 'boolean' ? rawObj.system_prompt : true,
    injectionPosition: asInjectionPosition(rawObj.injection_position),
    injectionDepth: Math.max(0, Math.round(asFiniteNumber(rawObj.injection_depth, 4))),
    injectionOrder: Math.round(asFiniteNumber(rawObj.injection_order, 100)),
    forbidOverrides:
      typeof rawObj.forbid_overrides === 'boolean' ? rawObj.forbid_overrides : false,
    raw: rawObj,
  };
}

function selectActivePromptOrder(
  rawPromptOrder: unknown,
): Array<{ identifier: string; enabled: boolean }> {
  if (!Array.isArray(rawPromptOrder) || rawPromptOrder.length === 0) return [];
  const entries = rawPromptOrder.filter(isPlainRecord);
  const preferred =
    entries.find((e) => Number(e.character_id) === 100001 && Array.isArray(e.order)) ??
    entries.find((e) => Number(e.character_id) === 100000 && Array.isArray(e.order)) ??
    [...entries].reverse().find((e) => Array.isArray(e.order));
  if (!preferred || !Array.isArray(preferred.order)) return [];

  const result: Array<{ identifier: string; enabled: boolean }> = [];
  for (const item of preferred.order) {
    if (!isPlainRecord(item)) continue;
    const identifier = asString(item.identifier).trim();
    if (!identifier) continue;
    result.push({
      identifier,
      enabled: typeof item.enabled === 'boolean' ? item.enabled : true,
    });
  }
  return result;
}

export function parsePresetFromRaw(
  name: string,
  raw: Record<string, unknown>,
  activePresetName: string,
): DialoguePreset {
  const rawPrompts = Array.isArray(raw.prompts) ? raw.prompts.filter(isPlainRecord) : [];
  const promptById = new Map<string, Record<string, unknown>>();
  for (const item of rawPrompts) {
    const id = asString(item.identifier).trim();
    if (id && !promptById.has(id)) {
      promptById.set(id, item);
    }
  }

  const activeOrder = selectActivePromptOrder(raw.prompt_order);
  const prompts: PresetPromptItem[] = [];
  const seenIds = new Set<string>();

  if (activeOrder.length > 0) {
    for (const orderItem of activeOrder) {
      if (seenIds.has(orderItem.identifier)) continue;
      seenIds.add(orderItem.identifier);
      const rawPrompt = promptById.get(orderItem.identifier);
      if (rawPrompt) {
        prompts.push(mapRawPromptObject(rawPrompt, orderItem.enabled));
      } else {
        const builtin = BUILTIN_SPEC_BY_ID.get(orderItem.identifier);
        if (builtin) {
          prompts.push({
            identifier: builtin.identifier,
            name: builtin.name,
            role: builtin.role,
            content: builtin.content,
            enabled: orderItem.enabled,
            marker: builtin.marker,
            systemPrompt: true,
            injectionPosition: 0,
            injectionDepth: 4,
            injectionOrder: 100,
            forbidOverrides: false,
          });
        }
      }
    }
    for (const rawPrompt of rawPrompts) {
      const id = asString(rawPrompt.identifier).trim();
      if (!id || seenIds.has(id)) continue;
      seenIds.add(id);
      prompts.push(mapRawPromptObject(rawPrompt, typeof rawPrompt.enabled === 'boolean' ? rawPrompt.enabled : false));
    }
  } else if (rawPrompts.length > 0) {
    for (const rawPrompt of rawPrompts) {
      const id = asString(rawPrompt.identifier).trim();
      if (id && seenIds.has(id)) continue;
      if (id) seenIds.add(id);
      prompts.push(mapRawPromptObject(rawPrompt));
    }
  } else {
    const legacySystemPrompt =
      typeof raw.system_prompt === 'string' ? raw.system_prompt : undefined;
    prompts.push(...createDefaultPresetPrompts(legacySystemPrompt));
  }

  return {
    name,
    isDefault: name === activePresetName,
    temperature: asFiniteNumber(raw.temperature, 1),
    maxTokens: Math.max(1, Math.round(asFiniteNumber(raw.openai_max_tokens, 1200))),
    maxContext: Math.max(512, Math.round(asFiniteNumber(raw.openai_max_context, 16384))),
    topP: asFiniteNumber(raw.top_p, 1),
    topK: Math.max(0, Math.round(asFiniteNumber(raw.top_k, 0))),
    minP: asFiniteNumber(raw.min_p, 0),
    topA: asFiniteNumber(raw.top_a, 0),
    frequencyPenalty: asFiniteNumber(raw.frequency_penalty, 0),
    presencePenalty: asFiniteNumber(raw.presence_penalty, 0),
    repetitionPenalty: asFiniteNumber(raw.repetition_penalty, 1),
    seed: Math.round(asFiniteNumber(raw.seed, -1)),
    stream: typeof raw.stream_openai === 'boolean' ? raw.stream_openai : true,
    reasoningEffort: asString(raw.reasoning_effort).trim(),
    stopStrings: parseStopStrings(raw.stop),
    squashSystemMessages: Boolean(raw.squash_system_messages),
    assistantPrefill: asString(raw.assistant_prefill),
    continueNudgePrompt: asString(
      raw.continue_nudge_prompt,
      '[Continue your last message without repeating its original content.]',
    ),
    wiFormat: asString(raw.wi_format, '{0}'),
    scenarioFormat: asString(raw.scenario_format, '{{scenario}}'),
    personalityFormat: asString(raw.personality_format, '{{personality}}'),
    customIncludeBody: asString(raw.custom_include_body),
    customExcludeBody: asString(raw.custom_exclude_body),
    prompts,
    rawJson: raw,
  };
}

export function serializePresetToRaw(preset: DialoguePreset): Record<string, unknown> {
  const base = isPlainRecord(preset.rawJson) ? { ...preset.rawJson } : {};

  const serializedPrompts = preset.prompts.map((item) => {
    const itemBase = isPlainRecord(item.raw) ? { ...item.raw } : {};
    return {
      ...itemBase,
      identifier: item.identifier,
      name: item.name,
      role: item.role,
      content: item.content,
      system_prompt: item.systemPrompt,
      marker: item.marker,
      enabled: item.enabled,
      injection_position: item.injectionPosition,
      injection_depth: item.injectionDepth,
      injection_order: item.injectionOrder,
      forbid_overrides: Boolean(item.forbidOverrides),
    };
  });

  const orderItems = preset.prompts.map((item) => ({
    identifier: item.identifier,
    enabled: item.enabled,
  }));

  const existingOrderList = Array.isArray(base.prompt_order)
    ? base.prompt_order.filter(isPlainRecord).map((entry) => ({ ...entry }))
    : [];
  const otherOrders = existingOrderList.filter(
    (entry) => Number(entry.character_id) !== 100001 && Number(entry.character_id) !== 100000,
  );
  const existing100000 = existingOrderList.find((entry) => Number(entry.character_id) === 100000);
  const nextPromptOrder = [
    ...otherOrders,
    ...(existing100000
      ? [{ ...existing100000, character_id: 100000, order: orderItems }]
      : []),
    { character_id: 100001, order: orderItems },
  ];

  const mainPrompt = preset.prompts.find((p) => p.identifier === 'main');

  return {
    ...base,
    system_prompt: mainPrompt ? mainPrompt.content : asString(base.system_prompt),
    temperature: preset.temperature,
    openai_max_tokens: preset.maxTokens,
    openai_max_context: preset.maxContext,
    top_p: preset.topP,
    top_k: preset.topK,
    min_p: preset.minP,
    top_a: preset.topA,
    frequency_penalty: preset.frequencyPenalty,
    presence_penalty: preset.presencePenalty,
    repetition_penalty: preset.repetitionPenalty,
    seed: preset.seed,
    stream_openai: preset.stream,
    reasoning_effort: preset.reasoningEffort,
    stop: preset.stopStrings,
    squash_system_messages: preset.squashSystemMessages,
    assistant_prefill: preset.assistantPrefill,
    continue_nudge_prompt: preset.continueNudgePrompt,
    wi_format: preset.wiFormat,
    scenario_format: preset.scenarioFormat,
    personality_format: preset.personalityFormat,
    custom_include_body: preset.customIncludeBody,
    custom_exclude_body: preset.customExcludeBody,
    prompts: serializedPrompts,
    prompt_order: nextPromptOrder,
  };
}

export function deduplicatePresetName(baseName: string, existingNames: string[]): string {
  const cleaned = baseName.replace(/\.json$/i, '').trim() || '导入的预设';
  const taken = new Set(existingNames.map((n) => n.trim().toLowerCase()));
  if (!taken.has(cleaned.toLowerCase())) return cleaned;
  let n = 2;
  while (taken.has(`${cleaned} (${n})`.toLowerCase())) {
    n += 1;
  }
  return `${cleaned} (${n})`;
}

export function parseImportedPresetJson(
  fileName: string,
  rawText: string,
  existingNames: string[],
): DialoguePreset {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    throw new Error('文件内容无法识别，请确认导入的是原版酒馆预设文件');
  }
  if (!isPlainRecord(parsed)) {
    throw new Error('文件内容不是有效的酒馆预设格式');
  }
  const hasPresetSignature =
    Array.isArray(parsed.prompts) ||
    Array.isArray(parsed.prompt_order) ||
    typeof parsed.temperature === 'number' ||
    typeof parsed.openai_max_tokens === 'number' ||
    typeof parsed.openai_max_context === 'number';
  if (!hasPresetSignature) {
    throw new Error('文件中缺少酒馆预设字段，请确认没有选错世界书或角色卡文件');
  }
  const name = deduplicatePresetName(fileName, existingNames);
  return parsePresetFromRaw(name, parsed, '');
}

function asWorldBookPosition(val: unknown): WorldBookPosition {
  const n = Math.round(asFiniteNumber(val, 0));
  if (n >= 0 && n <= 6) return n as WorldBookPosition;
  return 0;
}

function asWorldBookRole(val: unknown): WorldBookRole {
  const n = Math.round(asFiniteNumber(val, 0));
  if (n === 1 || n === 2) return n;
  return 0;
}

export function createDefaultWorldBookEntry(uid = `entry-${Date.now()}`): WorldBookEntry {
  return {
    uid,
    comment: '',
    keys: [],
    secondaryKeys: [],
    selective: true,
    selectiveLogic: 0,
    content: '',
    constant: false,
    enabled: true,
    order: 100,
    position: 0,
    depth: 4,
    role: 0,
    probability: 100,
    useProbability: true,
    scanDepth: null,
    caseSensitive: null,
    matchWholeWords: null,
  };
}

function parseRawWorldBookEntry(uidFallback: string, raw: Record<string, unknown>): WorldBookEntry {
  const rawUid = raw.uid !== undefined && raw.uid !== null ? String(raw.uid) : uidFallback;
  const keyArr = Array.isArray(raw.key)
    ? raw.key
    : Array.isArray(raw.keys)
      ? raw.keys
      : [];
  const secondaryArr = Array.isArray(raw.keysecondary)
    ? raw.keysecondary
    : Array.isArray(raw.secondary_keys)
      ? raw.secondary_keys
      : [];

  const enabled =
    typeof raw.disable === 'boolean'
      ? !raw.disable
      : typeof raw.enabled === 'boolean'
        ? raw.enabled
        : true;

  return {
    uid: rawUid,
    comment: asString(raw.comment) || asString(raw.name),
    keys: keyArr.map((k) => String(k ?? '').trim()).filter(Boolean),
    secondaryKeys: secondaryArr.map((k) => String(k ?? '').trim()).filter(Boolean),
    selective: typeof raw.selective === 'boolean' ? raw.selective : true,
    selectiveLogic: Math.max(0, Math.min(3, Math.round(asFiniteNumber(raw.selectiveLogic, 0)))),
    content: asString(raw.content),
    constant: Boolean(raw.constant),
    enabled,
    order: Math.round(asFiniteNumber(raw.order ?? raw.insertion_order, 100)),
    position: asWorldBookPosition(raw.position),
    depth: Math.max(0, Math.round(asFiniteNumber(raw.depth, 4))),
    role: asWorldBookRole(raw.role),
    probability: Math.max(0, Math.min(100, Math.round(asFiniteNumber(raw.probability, 100)))),
    useProbability: typeof raw.useProbability === 'boolean' ? raw.useProbability : true,
    scanDepth:
      typeof raw.scanDepth === 'number' && Number.isFinite(raw.scanDepth)
        ? Math.max(1, Math.round(raw.scanDepth))
        : null,
    caseSensitive: typeof raw.caseSensitive === 'boolean' ? raw.caseSensitive : null,
    matchWholeWords: typeof raw.matchWholeWords === 'boolean' ? raw.matchWholeWords : null,
    rawEntry: raw,
  };
}

export function parseWorldBookJson(name: string, rawText: string, enabled: boolean): WorldBook {
  try {
    const parsed = JSON.parse(rawText) as unknown;
    if (!isPlainRecord(parsed)) {
      return { name, enabled, entries: [] };
    }
    const rawEntries = parsed.entries;
    const entries: WorldBookEntry[] = [];
    if (Array.isArray(rawEntries)) {
      rawEntries.forEach((item, idx) => {
        if (isPlainRecord(item)) {
          entries.push(parseRawWorldBookEntry(String(idx), item));
        }
      });
    } else if (isPlainRecord(rawEntries)) {
      for (const [key, item] of Object.entries(rawEntries)) {
        if (isPlainRecord(item)) {
          entries.push(parseRawWorldBookEntry(key, item));
        }
      }
    }
    entries.sort((a, b) => a.order - b.order);
    return { name, enabled, entries, rawBook: parsed };
  } catch {
    return { name, enabled, entries: [] };
  }
}

function buildSerializedWorldBookData(book: WorldBook): Record<string, unknown> {
  const baseBook = isPlainRecord(book.rawBook) ? { ...book.rawBook } : {};
  const entries: Record<string, Record<string, unknown>> = {};
  book.entries.forEach((entry, idx) => {
    const baseEntry = isPlainRecord(entry.rawEntry) ? { ...entry.rawEntry } : {};
    const uidKey = entry.uid || String(idx);
    const numericUid = /^\d+$/.test(uidKey) ? Number(uidKey) : idx;
    entries[uidKey] = {
      ...baseEntry,
      uid: numericUid,
      comment: entry.comment,
      key: entry.keys,
      keysecondary: entry.secondaryKeys,
      selective: entry.selective,
      selectiveLogic: entry.selectiveLogic,
      content: entry.content,
      constant: entry.constant,
      disable: !entry.enabled,
      order: entry.order,
      position: entry.position,
      depth: entry.depth,
      role: entry.role,
      probability: entry.probability,
      useProbability: entry.useProbability,
      scanDepth: entry.scanDepth,
      caseSensitive: entry.caseSensitive,
      matchWholeWords: entry.matchWholeWords,
    };
  });
  return {
    ...baseBook,
    entries,
  };
}

export function serializeWorldBookPayload(book: WorldBook): string {
  return JSON.stringify(
    {
      name: book.name,
      data: buildSerializedWorldBookData(book),
    },
    null,
    2,
  );
}

export function serializeWorldBookExportJson(book: WorldBook): string {
  return JSON.stringify(buildSerializedWorldBookData(book), null, 2);
}

export function isPngBytes(bytes: Uint8Array): boolean {
  return (
    bytes.length >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  );
}

function decodeBase64Utf8(b64: string): string {
  const binary = atob(b64.trim());
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new TextDecoder('utf-8').decode(bytes);
}

function readPngCardJsonText(bytes: Uint8Array): string | null {
  if (!isPngBytes(bytes)) return null;
  let offset = 8;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let charaV2: string | null = null;
  let charaV3: string | null = null;

  while (offset + 12 <= bytes.length) {
    const length = view.getUint32(offset, false);
    const type = String.fromCharCode(
      bytes[offset + 4],
      bytes[offset + 5],
      bytes[offset + 6],
      bytes[offset + 7],
    );
    const dataStart = offset + 8;
    const dataEnd = dataStart + length;
    if (dataEnd + 4 > bytes.length) break;

    if (type === 'tEXt') {
      const chunkData = bytes.subarray(dataStart, dataEnd);
      const sep = chunkData.indexOf(0);
      if (sep > 0) {
        const keyword = new TextDecoder('latin1').decode(chunkData.subarray(0, sep)).toLowerCase();
        const text = new TextDecoder('latin1').decode(chunkData.subarray(sep + 1));
        if (keyword === 'ccv3') charaV3 = decodeBase64Utf8(text);
        else if (keyword === 'chara') charaV2 = decodeBase64Utf8(text);
      }
    } else if (type === 'iTXt') {
      const chunkData = bytes.subarray(dataStart, dataEnd);
      const sep = chunkData.indexOf(0);
      if (sep > 0) {
        const keyword = new TextDecoder('latin1').decode(chunkData.subarray(0, sep)).toLowerCase();
        if ((keyword === 'ccv3' || keyword === 'chara') && sep + 3 < chunkData.length) {
          const compressed = chunkData[sep + 1];
          if (compressed === 0) {
            let p = sep + 3;
            const langEnd = chunkData.indexOf(0, p);
            if (langEnd >= 0) {
              p = langEnd + 1;
              const transEnd = chunkData.indexOf(0, p);
              if (transEnd >= 0) {
                const text = new TextDecoder('utf-8').decode(chunkData.subarray(transEnd + 1));
                if (keyword === 'ccv3') charaV3 = decodeBase64Utf8(text);
                else charaV2 = decodeBase64Utf8(text);
              }
            }
          }
        }
      }
    } else if (type === 'IEND') {
      break;
    }

    offset = dataEnd + 4;
  }

  return charaV3 ?? charaV2;
}

export function parseCharacterCardBytesForPreview(
  fileName: string,
  bytes: Uint8Array,
): CharacterCard {
  const stem = fileName.replace(/\.(png|json)$/i, '').trim() || `char-${Date.now()}`;
  let rawText = '';
  let avatarUrl = '';

  if (isPngBytes(bytes)) {
    const extracted = readPngCardJsonText(bytes);
    if (!extracted) {
      throw new Error('这张图片里没有内嵌角色卡信息，请确认是原版角色卡图片');
    }
    rawText = extracted;
    let bin = '';
    for (let i = 0; i < bytes.length; i++) {
      bin += String.fromCharCode(bytes[i]);
    }
    avatarUrl = `data:image/png;base64,${btoa(bin)}`;
  } else {
    rawText = new TextDecoder('utf-8').decode(bytes);
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    throw new Error('角色卡内容无法解析，请确认文件没有损坏');
  }
  if (!isPlainRecord(parsed)) {
    throw new Error('文件不是有效的角色卡格式');
  }

  const data = isPlainRecord(parsed.data) ? parsed.data : parsed;
  const ext = isPlainRecord(data.extensions)
    ? data.extensions
    : isPlainRecord(parsed.extensions)
      ? parsed.extensions
      : {};

  const name = asString(data.name || parsed.name).trim() || stem;
  const description = asString(data.description || parsed.description);
  const personality = asString(data.personality || parsed.personality);
  const scenario = asString(data.scenario || parsed.scenario);
  const firstMessage = asString(data.first_mes || parsed.first_mes);
  const mesExample = asString(data.mes_example || parsed.mes_example);
  const systemPrompt = asString(data.system_prompt || parsed.system_prompt);
  const postHistoryInstructions = asString(
    data.post_history_instructions || parsed.post_history_instructions,
  );
  const creatorNotes = asString(data.creator_notes || parsed.creator_notes);
  const alternateGreetings = Array.isArray(data.alternate_greetings)
    ? data.alternate_greetings.map((g) => String(g ?? '')).filter(Boolean)
    : [];

  return {
    id: stem,
    name,
    tagline:
      creatorNotes.split('\n')[0]?.trim() ||
      personality.trim() ||
      description.split('\n')[0]?.trim() ||
      '',
    description,
    personality,
    scenario,
    firstMessage,
    alternateGreetings,
    mesExample,
    systemPrompt,
    postHistoryInstructions,
    fav: Boolean(ext.fav ?? parsed.fav),
    linkedWorldBook: asString(ext.world),
    avatarUrl,
    dateLastChat: Date.now(),
    rawCardJson: rawText,
    regexScripts: parseCharacterRegexScripts(ext, rawText),
  };
}

export function parseCharacterRegexScripts(
  extensions?: Record<string, unknown> | null,
  rawCardJson?: string,
): CharacterRegexScript[] {
  let rawScripts: unknown = extensions && Array.isArray(extensions.regex_scripts) ? extensions.regex_scripts : null;

  if (!rawScripts && rawCardJson) {
    try {
      const parsed = JSON.parse(rawCardJson) as unknown;
      if (isPlainRecord(parsed)) {
        const data = isPlainRecord(parsed.data) ? parsed.data : null;
        const dataExt = data && isPlainRecord(data.extensions) ? data.extensions : null;
        const topExt = isPlainRecord(parsed.extensions) ? parsed.extensions : null;
        if (dataExt && Array.isArray(dataExt.regex_scripts)) {
          rawScripts = dataExt.regex_scripts;
        } else if (topExt && Array.isArray(topExt.regex_scripts)) {
          rawScripts = topExt.regex_scripts;
        }
      }
    } catch {
      // Ignore malformed rawCardJson
    }
  }

  if (!Array.isArray(rawScripts)) return [];

  const result: CharacterRegexScript[] = [];
  rawScripts.forEach((item, idx) => {
    if (!isPlainRecord(item)) return;
    const findRegex = asString(item.findRegex);
    if (!findRegex) return;
    result.push({
      id: asString(item.id) || `regex-${idx}`,
      scriptName: asString(item.scriptName),
      findRegex,
      replaceString: asString(item.replaceString),
      trimStrings: Array.isArray(item.trimStrings)
        ? item.trimStrings.map((s) => String(s ?? '')).filter(Boolean)
        : [],
      placement: Array.isArray(item.placement)
        ? item.placement.map((n) => Number(n)).filter((n) => Number.isFinite(n))
        : [],
      disabled: Boolean(item.disabled),
      markdownOnly: Boolean(item.markdownOnly),
      promptOnly: Boolean(item.promptOnly),
      minDepth:
        typeof item.minDepth === 'number' && Number.isFinite(item.minDepth) ? item.minDepth : null,
      maxDepth:
        typeof item.maxDepth === 'number' && Number.isFinite(item.maxDepth) ? item.maxDepth : null,
      substituteRegex:
        typeof item.substituteRegex === 'number' && Number.isFinite(item.substituteRegex)
          ? item.substituteRegex
          : 0,
    });
  });

  return result;
}

export interface WorldBookQuickVar {
  entryUid: string;
  entryComment: string;
  varName: string;
  value: string;
}

interface BalancedSetVarMatch {
  start: number;
  end: number;
  varName: string;
  value: string;
}

function scanBalancedSetVarMacros(text: string): BalancedSetVarMatch[] {
  const matches: BalancedSetVarMatch[] = [];
  let i = 0;
  while (i < text.length) {
    const open = text.indexOf('{{', i);
    if (open === -1) break;
    let depth = 1;
    let j = open + 2;
    while (j < text.length && depth > 0) {
      if (text[j] === '{' && text[j + 1] === '{') {
        depth += 1;
        j += 2;
      } else if (text[j] === '}' && text[j + 1] === '}') {
        depth -= 1;
        j += 2;
      } else {
        j += 1;
      }
    }
    if (depth !== 0) break;

    const inner = text.slice(open + 2, j - 2);
    const firstSep = inner.indexOf('::');
    if (firstSep !== -1) {
      const op = inner.slice(0, firstSep).trim().toLowerCase();
      if (op === 'setvar') {
        const rest = inner.slice(firstSep + 2);
        const secondSep = rest.indexOf('::');
        if (secondSep !== -1) {
          const varName = rest.slice(0, secondSep).trim();
          const value = rest.slice(secondSep + 2);
          if (varName) {
            matches.push({ start: open, end: j, varName, value });
          }
        }
      }
    }
    i = j;
  }
  return matches;
}

export function extractWorldBookQuickVars(book: WorldBook): WorldBookQuickVar[] {
  const byName = new Map<string, WorldBookQuickVar>();
  for (const entry of book.entries) {
    if (!entry.enabled || !entry.content) continue;
    const found = scanBalancedSetVarMacros(entry.content);
    for (const m of found) {
      const trimmedVal = m.value.trim();
      if (!trimmedVal || m.value.includes('\n') || trimmedVal.length > 80) continue;
      byName.set(m.varName, {
        entryUid: entry.uid,
        entryComment: entry.comment,
        varName: m.varName,
        value: trimmedVal,
      });
    }
  }
  return [...byName.values()];
}

export function updateWorldBookQuickVar(
  book: WorldBook,
  entryUid: string,
  varName: string,
  nextValue: string,
): WorldBook {
  const entries = book.entries.map((entry) => {
    if (entry.uid !== entryUid) return entry;
    const matches = scanBalancedSetVarMacros(entry.content).filter((m) => m.varName === varName);
    if (matches.length === 0) return entry;
    let updated = entry.content;
    for (let idx = matches.length - 1; idx >= 0; idx--) {
      const m = matches[idx];
      updated = `${updated.slice(0, m.start)}{{setvar::${varName}::${nextValue}}}${updated.slice(m.end)}`;
    }
    return { ...entry, content: updated };
  });
  return { ...book, entries };
}
