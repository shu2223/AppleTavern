import type {
  CharacterCard,
  ChatMessage,
  DialoguePreset,
  PersonaItem,
  WorldBook,
} from './types.ts';

export interface CompletionWireMessage {
  role: 'system' | 'user' | 'assistant';
  content: string | Array<{ type: 'text'; text: string } | { type: 'image_url'; image_url: { url: string } }>;
}

export function substituteMacros(text: string, charName: string, userName: string): string {
  if (!text) return '';
  return text
    .replace(/\{\{char\}\}/gi, charName || '角色')
    .replace(/\{\{user\}\}/gi, userName || '我');
}

export function matchWorldBookEntries(
  worldBooks: WorldBook[],
  recentMessages: ChatMessage[],
  charName: string,
  userName: string,
): string[] {
  const haystack = recentMessages
    .slice(-6)
    .map((m) => m.content.toLowerCase())
    .join('\n');

  const matched: string[] = [];
  for (const book of worldBooks) {
    if (!book.enabled) continue;
    for (const entry of book.entries) {
      if (!entry.enabled || !entry.content.trim()) continue;
      if (entry.constant) {
        matched.push(substituteMacros(entry.content.trim(), charName, userName));
        continue;
      }
      const hit = entry.keys.some((k) => {
        const key = substituteMacros(k.trim(), charName, userName).toLowerCase();
        return key.length > 0 && haystack.includes(key);
      });
      if (hit) {
        matched.push(substituteMacros(entry.content.trim(), charName, userName));
      }
    }
  }
  return matched;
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

  const systemParts: string[] = [];

  if (preset.systemPrompt.trim()) {
    systemParts.push(substituteMacros(preset.systemPrompt.trim(), charName, userName));
  }
  if (character.systemPrompt.trim()) {
    systemParts.push(substituteMacros(character.systemPrompt.trim(), charName, userName));
  }

  const charProfile: string[] = [`角色名称：${charName}`];
  if (character.description.trim()) {
    charProfile.push(substituteMacros(character.description.trim(), charName, userName));
  }
  if (character.personality.trim()) {
    charProfile.push(`性格特点：${substituteMacros(character.personality.trim(), charName, userName)}`);
  }
  if (character.scenario.trim()) {
    charProfile.push(`当前场景：${substituteMacros(character.scenario.trim(), charName, userName)}`);
  }
  systemParts.push(charProfile.join('\n'));

  if (persona?.description?.trim()) {
    systemParts.push(
      `对话者身份（${userName}）：${substituteMacros(persona.description.trim(), charName, userName)}`,
    );
  }

  const maxTurns = Math.max(2, Math.min(80, Math.round(preset.contextTurns || 20)));
  const recentMessages = messages.filter((m) => !m.isSystem).slice(-maxTurns);

  const worldNotes = matchWorldBookEntries(worldBooks, recentMessages, charName, userName);
  if (worldNotes.length > 0) {
    systemParts.push(`世界观补充设定：\n${worldNotes.join('\n\n')}`);
  }

  const wireMessages: CompletionWireMessage[] = [];
  if (systemParts.length > 0) {
    wireMessages.push({
      role: 'system',
      content: systemParts.join('\n\n'),
    });
  }

  for (const msg of recentMessages) {
    const text = substituteMacros(msg.content, charName, userName);
    if (msg.isUser && msg.imageDataUrl) {
      wireMessages.push({
        role: 'user',
        content: [
          ...(text ? [{ type: 'text' as const, text }] : []),
          { type: 'image_url' as const, image_url: { url: msg.imageDataUrl } },
        ],
      });
    } else {
      wireMessages.push({
        role: msg.isUser ? 'user' : 'assistant',
        content: text,
      });
    }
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
