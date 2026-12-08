import assert from 'node:assert/strict';
import test from 'node:test';
import {
  appendSwipeVersion,
  cycleMessageSwipe,
  deleteMessageById,
  editMessageContent,
  forkMessagesUpTo,
  serializeChatToJsonl,
} from './chatSerializer.ts';
import type { ChatMessage, ChatSession } from './types.ts';

function makeMsg(id: string, isUser: boolean, content: string): ChatMessage {
  return {
    id,
    name: isUser ? '我' : '露娜',
    isUser,
    isSystem: false,
    sendDate: '2026-12-08T02:00:00Z',
    content,
    swipes: [content],
    swipeId: 0,
    extra: {},
  };
}

test('swipe cycling, appending, editing, deleting, and forking behave deterministically', () => {
  let msgs = [makeMsg('m1', true, '嗨'), makeMsg('m2', false, '版本一')];
  msgs = appendSwipeVersion(msgs, 'm2', '版本二');
  assert.equal(msgs[1].swipeId, 1);
  assert.equal(msgs[1].content, '版本二');

  const prev = cycleMessageSwipe(msgs, 'm2', -1);
  assert.equal(prev.needsRegenerate, false);
  assert.equal(prev.messages[1].content, '版本一');

  const end = cycleMessageSwipe(msgs, 'm2', 1);
  assert.equal(end.needsRegenerate, true);

  const edited = editMessageContent(msgs, 'm2', '修改后');
  assert.equal(edited[1].content, '修改后');
  assert.equal(edited[1].swipes[1], '修改后');

  const forked = forkMessagesUpTo([...edited, makeMsg('m3', true, '后续')], 'm2');
  assert.equal(forked.length, 2);

  const deleted = deleteMessageById(edited, 'm1');
  assert.equal(deleted.length, 1);
});

test('serializeChatToJsonl produces SillyTavern-compatible header and message lines', () => {
  const session: ChatSession = {
    characterId: 'luna.png',
    characterName: '露娜',
    userName: '林深',
    fileName: 'chat-1.jsonl',
    createDate: '2026-12-08T02:00:00Z',
    messages: [makeMsg('m1', false, '欢迎')],
    personaName: '林深',
    worldBooks: ['咖啡馆'],
    presetName: '默认',
    rawMetadata: {},
  };
  const jsonl = serializeChatToJsonl(session);
  const lines = jsonl.trim().split('\n');
  assert.equal(lines.length, 2);
  const header = JSON.parse(lines[0]);
  assert.equal(header.character_name, '露娜');
  assert.deepEqual(header.chat_metadata.world_books, ['咖啡馆']);
  assert.equal(header.chat_metadata.world_books_override, true);
  const msg = JSON.parse(lines[1]);
  assert.equal(msg.mes, '欢迎');
  assert.deepEqual(msg.extra.swipes, ['欢迎']);

  const explicitEmpty = JSON.parse(
    serializeChatToJsonl({ ...session, worldBooks: [] }).trim().split('\n')[0],
  );
  assert.deepEqual(explicitEmpty.chat_metadata.world_books, []);
  assert.equal(explicitEmpty.chat_metadata.world_books_override, true);

  const inherited = JSON.parse(
    serializeChatToJsonl({
      ...session,
      worldBooks: undefined,
      rawMetadata: { world_books: ['旧书'], world_books_override: true },
    })
      .trim()
      .split('\n')[0],
  );
  assert.equal('world_books' in inherited.chat_metadata, false);
  assert.equal('world_books_override' in inherited.chat_metadata, false);
});
