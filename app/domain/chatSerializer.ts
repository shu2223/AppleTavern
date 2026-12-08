import type { ChatMessage, ChatSession } from './types.ts';

export function createMessageId(): string {
  return `msg-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

export function formatTimeShort(timestampOrStr: number | string): string {
  const date =
    typeof timestampOrStr === 'number'
      ? new Date(timestampOrStr)
      : new Date(timestampOrStr);
  if (Number.isNaN(date.getTime())) return '';

  const now = new Date();
  const isToday =
    date.getFullYear() === now.getFullYear() &&
    date.getMonth() === now.getMonth() &&
    date.getDate() === now.getDate();

  if (isToday) {
    return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
  }
  return `${date.getMonth() + 1}/${date.getDate()}`;
}

export function serializeChatToJsonl(session: ChatSession): string {
  const chatMetadata: Record<string, unknown> = {
    ...session.rawMetadata,
    persona_name: session.personaName ?? '',
    preset_name: session.presetName ?? '',
    wallpaper_url: session.wallpaperUrl ?? '',
  };
  delete chatMetadata.world_books;
  delete chatMetadata.world_books_override;
  if (session.worldBooks !== undefined) {
    chatMetadata.world_books = session.worldBooks;
    chatMetadata.world_books_override = true;
  }

  const header = {
    user_name: session.userName,
    character_name: session.characterName,
    create_date: session.createDate || new Date().toISOString(),
    chat_metadata: chatMetadata,
  };

  const lines: string[] = [JSON.stringify(header)];

  for (const msg of session.messages) {
    const extra: Record<string, unknown> = {
      ...msg.extra,
      swipes: msg.swipes.length > 0 ? msg.swipes : [msg.content],
      swipe_id: msg.swipeId,
    };
    if (msg.imageDataUrl) {
      extra.imageDataUrl = msg.imageDataUrl;
    }

    lines.push(
      JSON.stringify({
        name: msg.name,
        is_user: msg.isUser,
        is_system: msg.isSystem,
        send_date: msg.sendDate,
        mes: msg.content,
        extra,
      }),
    );
  }

  return `${lines.join('\n')}\n`;
}

export function cycleMessageSwipe(
  messages: ChatMessage[],
  messageId: string,
  direction: -1 | 1,
): { messages: ChatMessage[]; needsRegenerate: boolean } {
  let needsRegenerate = false;
  const next = messages.map((msg) => {
    if (msg.id !== messageId || msg.isUser) return msg;
    const swipes = msg.swipes.length > 0 ? msg.swipes : [msg.content];
    const targetIdx = msg.swipeId + direction;
    if (targetIdx < 0) return msg;
    if (targetIdx >= swipes.length) {
      needsRegenerate = true;
      return msg;
    }
    return {
      ...msg,
      swipeId: targetIdx,
      content: swipes[targetIdx] ?? msg.content,
      swipes,
    };
  });
  return { messages: next, needsRegenerate };
}

export function appendSwipeVersion(
  messages: ChatMessage[],
  messageId: string,
  newContent: string,
): ChatMessage[] {
  return messages.map((msg) => {
    if (msg.id !== messageId) return msg;
    const swipes = [...(msg.swipes.length > 0 ? msg.swipes : [msg.content]), newContent];
    return {
      ...msg,
      content: newContent,
      swipes,
      swipeId: swipes.length - 1,
    };
  });
}

export function editMessageContent(
  messages: ChatMessage[],
  messageId: string,
  newContent: string,
): ChatMessage[] {
  return messages.map((msg) => {
    if (msg.id !== messageId) return msg;
    const swipes = [...(msg.swipes.length > 0 ? msg.swipes : [msg.content])];
    swipes[msg.swipeId] = newContent;
    return {
      ...msg,
      content: newContent,
      swipes,
    };
  });
}

export function deleteMessageById(messages: ChatMessage[], messageId: string): ChatMessage[] {
  return messages.filter((msg) => msg.id !== messageId);
}

export function forkMessagesUpTo(messages: ChatMessage[], messageId: string): ChatMessage[] {
  const idx = messages.findIndex((msg) => msg.id === messageId);
  if (idx === -1) return [...messages];
  return messages.slice(0, idx + 1).map((m) => ({ ...m, id: createMessageId() }));
}
