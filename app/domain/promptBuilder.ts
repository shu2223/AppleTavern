import { applyPromptRegexScripts } from './messagePipeline.ts';
import type {
  CharacterCard,
  ChatMessage,
  DialoguePreset,
  PersonaItem,
  PromptRole,
  WorldBook,
  WorldBookEntry,
} from './types.ts';

export interface CompletionWireMessage {
  role: PromptRole;
  content:
    | string
    | Array<{ type: 'text'; text: string } | { type: 'image_url'; image_url: { url: string } }>;
}

export interface MacroContextExtra {
  persona?: string;
  description?: string;
  personality?: string;
  scenario?: string;
  original?: string;
  variables?: Map<string, string>;
}

function processVariableMacros(
  text: string,
  vars: Map<string, string>,
  mode: 'collect' | 'resolve',
): string {
  if (!text || !text.includes('{{')) return text;

  let out = '';
  let i = 0;
  while (i < text.length) {
    const open = text.indexOf('{{', i);
    if (open === -1) {
      out += text.slice(i);
      break;
    }
    out += text.slice(i, open);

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

    if (depth !== 0) {
      out += text.slice(open);
      break;
    }

    const inner = text.slice(open + 2, j - 2);
    const sep1 = inner.indexOf('::');
    if (sep1 === -1) {
      out += text.slice(open, j);
      i = j;
      continue;
    }

    const op = inner.slice(0, sep1).trim().toLowerCase();
    const rest = inner.slice(sep1 + 2);

    if (mode === 'collect' && (op === 'setvar' || op === 'addvar')) {
      const sep2 = rest.indexOf('::');
      if (sep2 !== -1) {
        const varName = rest.slice(0, sep2).trim();
        const rawVal = rest.slice(sep2 + 2);
        if (varName) {
          if (op === 'setvar') {
            vars.set(varName, rawVal);
          } else {
            vars.set(varName, (vars.get(varName) ?? '') + rawVal);
          }
        }
        i = j;
        continue;
      }
    } else if (mode === 'resolve' && op === 'getvar') {
      const varName = rest.trim();
      out += vars.get(varName) ?? '';
      i = j;
      continue;
    }

    out += text.slice(open, j);
    i = j;
  }

  return out;
}

export function substituteMacros(
  text: string,
  charName: string,
  userName: string,
  extra?: MacroContextExtra,
): string {
  if (!text) return '';
  const safeChar = charName || '角色';
  const safeUser = userName || '我';
  let out = text
    .replace(/\{\{char\}\}|<BOT>/gi, safeChar)
    .replace(/\{\{user\}\}|<USER>/gi, safeUser);

  if (extra) {
    if (extra.variables) {
      out = processVariableMacros(out, extra.variables, 'resolve');
    }
    if (extra.persona !== undefined) {
      out = out.replace(/\{\{persona\}\}/gi, extra.persona);
    }
    if (extra.description !== undefined) {
      out = out.replace(/\{\{description\}\}/gi, extra.description);
    }
    if (extra.personality !== undefined) {
      out = out.replace(/\{\{personality\}\}/gi, extra.personality);
    }
    if (extra.scenario !== undefined) {
      out = out.replace(/\{\{scenario\}\}/gi, extra.scenario);
    }
    if (extra.original !== undefined) {
      out = out.replace(/\{\{original\}\}/gi, extra.original);
    }
  }

  return out.replace(/[ \t\r\n]*\{\{trim\}\}[ \t\r\n]*/gi, '');
}

export interface MatchedWorldEntries {
  beforeChar: string[];
  afterChar: string[];
  beforeExamples: string[];
  afterExamples: string[];
  atDepth: Array<{ depth: number; role: PromptRole; order: number; content: string }>;
  variables?: Record<string, string>;
}

function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function parseRegexLiteral(rawKey: string): RegExp | null {
  if (!rawKey.startsWith('/') || rawKey.length < 3) return null;
  const lastSlash = rawKey.lastIndexOf('/');
  if (lastSlash <= 0) return null;
  const pattern = rawKey.slice(1, lastSlash);
  const flags = rawKey.slice(lastSlash + 1);
  if (!/^[dgimsuvy]*$/.test(flags)) return null;
  try {
    return new RegExp(pattern, flags.replace(/g/g, ''));
  } catch {
    return null;
  }
}

function matchesSingleWorldKey(
  rawKey: string,
  haystack: string,
  charName: string,
  userName: string,
  caseSensitive: boolean,
  matchWholeWords: boolean,
): boolean {
  const substituted = substituteMacros(rawKey.trim(), charName, userName);
  if (!substituted) return false;

  const regex = parseRegexLiteral(substituted);
  if (regex) {
    return regex.test(haystack);
  }

  if (matchWholeWords) {
    const flags = caseSensitive ? 'u' : 'iu';
    try {
      const escaped = escapeRegExp(substituted);
      const boundaryRegex = new RegExp(`(^|[^\\p{L}\\p{N}_])${escaped}($|[^\\p{L}\\p{N}_])`, flags);
      return boundaryRegex.test(haystack);
    } catch {
      // Fallback to substring check if regex construction fails
    }
  }

  if (caseSensitive) {
    return haystack.includes(substituted);
  }
  return haystack.toLowerCase().includes(substituted.toLowerCase());
}

function entryMatchesHaystack(
  entry: WorldBookEntry,
  haystack: string,
  charName: string,
  userName: string,
): boolean {
  if (entry.constant) return true;
  if (entry.keys.length === 0) return false;

  const caseSensitive = Boolean(entry.caseSensitive);
  const matchWholeWords = Boolean(entry.matchWholeWords);

  const primaryHit = entry.keys.some((k) =>
    matchesSingleWorldKey(k, haystack, charName, userName, caseSensitive, matchWholeWords),
  );
  if (!primaryHit) return false;

  if (!entry.selective || entry.secondaryKeys.length === 0) {
    return true;
  }

  const secondaryResults = entry.secondaryKeys.map((k) =>
    matchesSingleWorldKey(k, haystack, charName, userName, caseSensitive, matchWholeWords),
  );
  switch (entry.selectiveLogic) {
    case 1: // NOT_ALL
      return !secondaryResults.every(Boolean);
    case 2: // NOT_ANY
      return !secondaryResults.some(Boolean);
    case 3: // AND_ALL
      return secondaryResults.every(Boolean);
    case 0: // AND_ANY
    default:
      return secondaryResults.some(Boolean);
  }
}

function worldRoleToPromptRole(role: number): PromptRole {
  if (role === 1) return 'user';
  if (role === 2) return 'assistant';
  return 'system';
}

export function collectMatchedWorldEntries(
  worldBooks: WorldBook[],
  recentMessages: ChatMessage[],
  charName: string,
  userName: string,
  opts?: { wiFormat?: string; rng?: () => number; variables?: Map<string, string> },
): MatchedWorldEntries {
  const nonSystemMessages = recentMessages.filter((m) => !m.isSystem);
  const wiFormat = opts?.wiFormat || '{0}';
  const rng = opts?.rng ?? Math.random;
  const vars = opts?.variables ?? new Map<string, string>();

  const matchedEntries: WorldBookEntry[] = [];

  for (const book of worldBooks) {
    if (!book.enabled) continue;
    for (const entry of book.entries) {
      if (!entry.enabled || !entry.content.trim()) continue;
      if (entry.useProbability && entry.probability < 100) {
        if (rng() * 100 >= entry.probability) continue;
      }

      const depth = entry.scanDepth && entry.scanDepth > 0 ? entry.scanDepth : 6;
      const haystack = nonSystemMessages
        .slice(-depth)
        .map((m) => m.content)
        .join('\n');

      if (!entryMatchesHaystack(entry, haystack, charName, userName)) continue;
      matchedEntries.push(entry);
    }
  }

  // Pass 1: collect setvar/addvar in descending order (higher order runs first, e.g. clear entries at 207)
  const descEntries = [...matchedEntries].sort((a, b) => b.order - a.order);
  const strippedContentByEntry = new Map<WorldBookEntry, string>();
  for (const entry of descEntries) {
    const withNames = substituteMacros(entry.content, charName, userName);
    const stripped = processVariableMacros(withNames, vars, 'collect');
    strippedContentByEntry.set(entry, stripped);
  }

  // Pass 2: resolve getvar & format entries in ascending order
  const hits: Array<{ entry: WorldBookEntry; formatted: string }> = [];
  for (const entry of matchedEntries) {
    const baseText = strippedContentByEntry.get(entry) ?? entry.content;
    const substituted = substituteMacros(baseText.trim(), charName, userName, { variables: vars }).trim();
    if (!substituted) continue;
    const formatted = wiFormat.includes('{0}')
      ? wiFormat.replace(/\{0\}/g, substituted)
      : substituted;
    if (formatted.trim()) {
      hits.push({ entry, formatted });
    }
  }

  hits.sort((a, b) => a.entry.order - b.entry.order);

  const result: MatchedWorldEntries = {
    beforeChar: [],
    afterChar: [],
    beforeExamples: [],
    afterExamples: [],
    atDepth: [],
    variables: Object.fromEntries(vars),
  };

  for (const { entry, formatted } of hits) {
    switch (entry.position) {
      case 1:
      case 3:
        result.afterChar.push(formatted);
        break;
      case 4:
        result.atDepth.push({
          depth: Math.max(0, entry.depth),
          role: worldRoleToPromptRole(entry.role),
          order: entry.order,
          content: formatted,
        });
        break;
      case 5:
        result.beforeExamples.push(formatted);
        break;
      case 6:
        result.afterExamples.push(formatted);
        break;
      case 0:
      case 2:
      default:
        result.beforeChar.push(formatted);
        break;
    }
  }

  return result;
}

export function matchWorldBookEntries(
  worldBooks: WorldBook[],
  recentMessages: ChatMessage[],
  charName: string,
  userName: string,
): string[] {
  const grouped = collectMatchedWorldEntries(worldBooks, recentMessages, charName, userName);
  return [
    ...grouped.beforeChar,
    ...grouped.beforeExamples,
    ...grouped.afterExamples,
    ...grouped.afterChar,
    ...grouped.atDepth.map((item) => item.content),
  ];
}

export function estimateTokenCount(text: string): number {
  if (!text) return 0;
  let cjkCount = 0;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (
      (code >= 0x4e00 && code <= 0x9fff) ||
      (code >= 0x3040 && code <= 0x30ff) ||
      (code >= 0xac00 && code <= 0xd7af)
    ) {
      cjkCount += 1;
    }
  }
  const otherCount = text.length - cjkCount;
  return Math.max(1, Math.ceil(cjkCount * 1.3 + otherCount * 0.28));
}

function wireMessageTextLength(msg: CompletionWireMessage): number {
  if (typeof msg.content === 'string') return estimateTokenCount(msg.content);
  let total = 0;
  for (const part of msg.content) {
    if (part.type === 'text') total += estimateTokenCount(part.text);
    else total += 256;
  }
  return total;
}

export function buildChatCompletionMessages(params: {
  character: CharacterCard;
  persona?: PersonaItem;
  preset: DialoguePreset;
  worldBooks: WorldBook[];
  messages: ChatMessage[];
}): CompletionWireMessage[] {
  const { character, persona, preset, worldBooks, messages } = params;
  const charName = character.name || '角色';
  const userName = persona?.name || '我';

  const nonSystemMessages = messages.filter((m) => !m.isSystem);
  const sharedVars = new Map<string, string>();
  const matchedWorld = collectMatchedWorldEntries(
    worldBooks,
    nonSystemMessages,
    charName,
    userName,
    { wiFormat: preset.wiFormat, variables: sharedVars },
  );

  const macroExtra: MacroContextExtra = {
    persona: persona?.description?.trim() ?? '',
    description: character.description.trim(),
    personality: character.personality.trim(),
    scenario: character.scenario.trim(),
    variables: sharedVars,
  };

  const charDescText = character.description.trim()
    ? substituteMacros(character.description.trim(), charName, userName, macroExtra)
    : '';
  const charPersRaw = character.personality.trim()
    ? substituteMacros(character.personality.trim(), charName, userName, macroExtra)
    : '';
  const charPersText = charPersRaw
    ? substituteMacros(
        (preset.personalityFormat || '{{personality}}').replace(/\{\{personality\}\}/gi, charPersRaw),
        charName,
        userName,
        macroExtra,
      )
    : '';
  const scenarioRaw = character.scenario.trim()
    ? substituteMacros(character.scenario.trim(), charName, userName, macroExtra)
    : '';
  const scenarioText = scenarioRaw
    ? substituteMacros(
        (preset.scenarioFormat || '{{scenario}}').replace(/\{\{scenario\}\}/gi, scenarioRaw),
        charName,
        userName,
        macroExtra,
      )
    : '';
  const personaText = persona?.description?.trim()
    ? substituteMacros(persona.description.trim(), charName, userName, macroExtra)
    : '';

  const exampleParts: string[] = [
    ...matchedWorld.beforeExamples,
    ...(character.mesExample?.trim()
      ? [substituteMacros(character.mesExample.trim(), charName, userName, macroExtra)]
      : []),
    ...matchedWorld.afterExamples,
  ];
  const dialogueExamplesText = exampleParts.join('\n\n');

  interface DepthInjection {
    depth: number;
    role: PromptRole;
    order: number;
    content: string;
  }

  const inChatInjections: DepthInjection[] = matchedWorld.atDepth.map((item) => ({
    depth: item.depth,
    role: item.role,
    order: item.order,
    content: item.content,
  }));

  type OrderedSlot =
    | { kind: 'message'; role: PromptRole; content: string }
    | { kind: 'chatHistory' };

  const orderedSlots: OrderedSlot[] = [];

  for (const item of preset.prompts) {
    if (!item.enabled) continue;

    if (item.marker) {
      let text = '';
      switch (item.identifier) {
        case 'worldInfoBefore':
          text = matchedWorld.beforeChar.join('\n\n');
          break;
        case 'worldInfoAfter':
          text = matchedWorld.afterChar.join('\n\n');
          break;
        case 'personaDescription':
          text = personaText;
          break;
        case 'charDescription':
          text = charDescText;
          break;
        case 'charPersonality':
          text = charPersText;
          break;
        case 'scenario':
          text = scenarioText;
          break;
        case 'dialogueExamples':
          text = dialogueExamplesText;
          break;
        case 'chatHistory':
          orderedSlots.push({ kind: 'chatHistory' });
          continue;
        default:
          text = item.content.trim()
            ? substituteMacros(item.content.trim(), charName, userName, macroExtra)
            : '';
          break;
      }
      if (text.trim()) {
        orderedSlots.push({ kind: 'message', role: item.role, content: text.trim() });
      }
      continue;
    }

    let rawContent = item.content;
    if (item.identifier === 'main' && !item.forbidOverrides && character.systemPrompt.trim()) {
      rawContent = character.systemPrompt;
    } else if (
      item.identifier === 'jailbreak' &&
      !item.forbidOverrides &&
      character.postHistoryInstructions?.trim()
    ) {
      rawContent = character.postHistoryInstructions;
    }

    const resolvedContent = substituteMacros(rawContent, charName, userName, {
      ...macroExtra,
      original: substituteMacros(item.content, charName, userName, {
        ...macroExtra,
        original: '',
      }),
    }).trim();

    if (!resolvedContent) continue;

    if (item.injectionPosition === 1) {
      inChatInjections.push({
        depth: Math.max(0, item.injectionDepth),
        role: item.role,
        order: item.injectionOrder,
        content: resolvedContent,
      });
    } else {
      orderedSlots.push({
        kind: 'message',
        role: item.role,
        content: resolvedContent,
      });
    }
  }

  // Fallback: if preset disabled or omitted charDescription/chatHistory, ensure character card still has a chance if non-history slots exist?
  // Note: In SillyTavern, user-disabled marker slots are intentionally omitted.
  const hasChatHistorySlot = orderedSlots.some((s) => s.kind === 'chatHistory');
  if (!hasChatHistorySlot) {
    orderedSlots.push({ kind: 'chatHistory' });
  }

  // Calculate token budget for chat history
  let nonHistoryTokens = 0;
  for (const slot of orderedSlots) {
    if (slot.kind === 'message') {
      nonHistoryTokens += estimateTokenCount(slot.content) + 6;
    }
  }
  for (const inj of inChatInjections) {
    nonHistoryTokens += estimateTokenCount(inj.content) + 6;
  }

  const maxContext = Math.max(1024, preset.maxContext || 16384);
  const reserveResponse = Math.max(64, Math.min(maxContext - 512, preset.maxTokens || 1200));
  const historyBudget = Math.max(512, maxContext - reserveResponse - nonHistoryTokens);

  const selectedHistory: CompletionWireMessage[] = [];
  let usedHistoryTokens = 0;
  for (let i = nonSystemMessages.length - 1; i >= 0; i--) {
    const msg = nonSystemMessages[i];
    const depth = nonSystemMessages.length - 1 - i;
    const substituted = substituteMacros(msg.content, charName, userName, macroExtra);
    const text = applyPromptRegexScripts({
      text: substituted,
      scripts: character.regexScripts,
      isUser: msg.isUser,
      isSystem: msg.isSystem,
      depth,
      charName,
      userName,
    });
    const wireMsg: CompletionWireMessage =
      msg.isUser && msg.imageDataUrl
        ? {
            role: 'user',
            content: [
              ...(text ? [{ type: 'text' as const, text }] : []),
              { type: 'image_url' as const, image_url: { url: msg.imageDataUrl } },
            ],
          }
        : {
            role: msg.isUser ? 'user' : 'assistant',
            content: text,
          };

    const msgTokens = wireMessageTextLength(wireMsg) + 6;
    const mustKeepLatest = selectedHistory.length < 2;
    if (!mustKeepLatest && usedHistoryTokens + msgTokens > historyBudget) {
      break;
    }
    usedHistoryTokens += msgTokens;
    selectedHistory.unshift(wireMsg);
  }

  // Apply @Depth injections (World Info position 4 + Preset injectionPosition 1)
  if (inChatInjections.length > 0) {
    const sortedInjections = [...inChatInjections].sort((a, b) => a.order - b.order);
    const baseLen = selectedHistory.length;
    // Group injections by insertion index from the end so earlier-order items appear above later-order items at same depth
    const buckets = new Map<number, CompletionWireMessage[]>();
    for (const inj of sortedInjections) {
      const idx = Math.max(0, baseLen - inj.depth);
      const list = buckets.get(idx) ?? [];
      list.push({ role: inj.role, content: inj.content });
      buckets.set(idx, list);
    }
    const mergedHistory: CompletionWireMessage[] = [];
    for (let i = 0; i <= baseLen; i++) {
      const injectedHere = buckets.get(i);
      if (injectedHere) {
        mergedHistory.push(...injectedHere);
      }
      if (i < baseLen) {
        mergedHistory.push(selectedHistory[i]);
      }
    }
    selectedHistory.splice(0, selectedHistory.length, ...mergedHistory);
  }

  const wireMessages: CompletionWireMessage[] = [];
  for (const slot of orderedSlots) {
    if (slot.kind === 'chatHistory') {
      wireMessages.push(...selectedHistory);
    } else {
      wireMessages.push({ role: slot.role, content: slot.content });
    }
  }

  if (preset.assistantPrefill.trim()) {
    wireMessages.push({
      role: 'assistant',
      content: substituteMacros(preset.assistantPrefill, charName, userName, macroExtra),
    });
  }

  if (preset.squashSystemMessages) {
    const squashed: CompletionWireMessage[] = [];
    for (const msg of wireMessages) {
      const prev = squashed[squashed.length - 1];
      if (
        prev &&
        prev.role === 'system' &&
        msg.role === 'system' &&
        typeof prev.content === 'string' &&
        typeof msg.content === 'string'
      ) {
        prev.content = `${prev.content}\n\n${msg.content}`;
      } else {
        squashed.push({ ...msg });
      }
    }
    return squashed;
  }

  return wireMessages;
}

export function extractTextDeltaFromStreamChunk(rawData: string): string {
  const trimmed = rawData.trim();
  if (!trimmed || trimmed === '[DONE]') return '';

  const lines = trimmed.split(/\r?\n/);
  let out = '';

  for (const line of lines) {
    const clean = line.startsWith('data:') ? line.slice(5).trim() : line.trim();
    if (!clean || clean === '[DONE]') continue;

    try {
      const parsed = JSON.parse(clean) as Record<string, unknown>;

      // OpenAI / OpenRouter / DeepSeek / Custom chat.completion.chunk
      const choices = parsed.choices;
      if (Array.isArray(choices) && choices.length > 0) {
        const first = choices[0] as Record<string, unknown>;
        const delta = first.delta as Record<string, unknown> | undefined;
        if (delta && typeof delta.content === 'string') {
          out += delta.content;
          continue;
        }
        const message = first.message as Record<string, unknown> | undefined;
        if (message && typeof message.content === 'string') {
          out += message.content;
          continue;
        }
      }

      // Claude Messages SSE: content_block_delta
      if (parsed.type === 'content_block_delta') {
        const delta = parsed.delta as Record<string, unknown> | undefined;
        if (delta && typeof delta.text === 'string') {
          out += delta.text;
          continue;
        }
      }

      // Gemini / MakerSuite SSE
      const candidates = parsed.candidates;
      if (Array.isArray(candidates) && candidates.length > 0) {
        const first = candidates[0] as Record<string, unknown>;
        const content = first.content as Record<string, unknown> | undefined;
        const parts = content?.parts;
        if (Array.isArray(parts)) {
          for (const part of parts) {
            if (part && typeof (part as Record<string, unknown>).text === 'string') {
              out += (part as Record<string, unknown>).text as string;
            }
          }
          continue;
        }
      }

      if (typeof parsed.content === 'string') {
        out += parsed.content;
      }
    } catch {
      // Plain text fallback if backend already unwrapped delta string
      if (!clean.startsWith('{') && !clean.startsWith('event:')) {
        out += clean;
      }
    }
  }

  return out;
}

export function extractTextFromCompletionResponse(raw: unknown): string {
  if (!raw || typeof raw !== 'object') {
    return typeof raw === 'string' ? raw : '';
  }
  const rec = raw as Record<string, unknown>;

  // OpenAI / OpenRouter / DeepSeek / Custom
  if (Array.isArray(rec.choices) && rec.choices.length > 0) {
    const first = rec.choices[0] as Record<string, unknown>;
    const msg = first?.message as Record<string, unknown> | undefined;
    if (msg && typeof msg.content === 'string') return msg.content;
    if (typeof first?.text === 'string') return first.text;
  }

  // Claude Messages API
  if (Array.isArray(rec.content)) {
    const texts: string[] = [];
    for (const block of rec.content) {
      if (block && typeof block === 'object') {
        const b = block as Record<string, unknown>;
        if (b.type === 'text' && typeof b.text === 'string') {
          texts.push(b.text);
        }
      }
    }
    if (texts.length > 0) return texts.join('');
  }

  // Gemini / MakerSuite
  if (Array.isArray(rec.candidates) && rec.candidates.length > 0) {
    const first = rec.candidates[0] as Record<string, unknown>;
    const content = first?.content as Record<string, unknown> | undefined;
    const parts = content?.parts;
    if (Array.isArray(parts)) {
      const texts: string[] = [];
      for (const part of parts) {
        if (part && typeof part === 'object' && typeof (part as Record<string, unknown>).text === 'string') {
          texts.push((part as Record<string, unknown>).text as string);
        }
      }
      if (texts.length > 0) return texts.join('');
    }
  }

  if (typeof rec.content === 'string') return rec.content;
  return '';
}
