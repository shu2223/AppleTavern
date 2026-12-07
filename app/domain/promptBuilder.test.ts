import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildChatCompletionMessages,
  extractTextDeltaFromStreamChunk,
  matchWorldBookEntries,
  substituteMacros,
} from './promptBuilder.ts';
import type { CharacterCard, ChatMessage, DialoguePreset, PersonaItem, WorldBook } from './types.ts';

const baseChar: CharacterCard = {
  id: 'luna.png',
  name: '露娜',
  tagline: '深夜咖啡馆老板',
  description: '{{char}}经营着街角的深夜咖啡馆，说话温柔。',
  personality: '细心、克制',
  scenario: '雨夜，{{user}}推门走进咖啡馆。',
  firstMessage: '欢迎光临，{{user}}。',
  alternateGreetings: [],
  systemPrompt: '',
  fav: false,
  linkedWorldBook: '',
  avatarUrl: '',
  dateLastChat: 0,
};

const basePersona: PersonaItem = {
  id: 'default',
  name: '林深',
  description: '刚下夜班的建筑师',
  avatarUrl: '',
  isDefault: true,
};

const basePreset: DialoguePreset = {
  name: '默认',
  systemPrompt: '请以第一人称自然地与{{user}}对话。',
  temperature: 0.85,
  maxTokens: 1200,
  contextTurns: 2,
  isDefault: true,
};

test('substituteMacros replaces char and user case-insensitively', () => {
  assert.equal(substituteMacros('{{CHAR}}和{{user}}', '露娜', '林深'), '露娜和林深');
});

test('matchWorldBookEntries includes constant and keyword-hit entries only', () => {
  const books: WorldBook[] = [
    {
      name: '咖啡馆设定',
      enabled: true,
      entries: [
        { uid: '1', keys: [], content: '店里常放爵士乐', constant: true, enabled: true },
        { uid: '2', keys: ['手冲', '拿铁'], content: '招牌手冲曼特宁微苦回甘', constant: false, enabled: true },
        { uid: '3', keys: ['地铁'], content: '末班地铁十一点停运', constant: false, enabled: true },
        { uid: '4', keys: ['手冲'], content: '已禁用条目', constant: false, enabled: false },
      ],
    },
  ];
  const msgs: ChatMessage[] = [
    {
      id: 'm1',
      name: '林深',
      isUser: true,
      isSystem: false,
      sendDate: '2026-12-08',
      content: '今晚想喝一杯热手冲。',
      swipes: ['今晚想喝一杯热手冲。'],
      swipeId: 0,
      extra: {},
    },
  ];
  const hits = matchWorldBookEntries(books, msgs, '露娜', '林深');
  assert.deepEqual(hits, ['店里常放爵士乐', '招牌手冲曼特宁微苦回甘']);
});

test('buildChatCompletionMessages truncates to contextTurns and builds system prompt', () => {
  const msgs: ChatMessage[] = [
    { id: '1', name: '林深', isUser: true, isSystem: false, sendDate: '', content: '第一句', swipes: ['第一句'], swipeId: 0, extra: {} },
    { id: '2', name: '露娜', isUser: false, isSystem: false, sendDate: '', content: '第二句', swipes: ['第二句'], swipeId: 0, extra: {} },
    { id: '3', name: '林深', isUser: true, isSystem: false, sendDate: '', content: '第三句', swipes: ['第三句'], swipeId: 0, extra: {} },
  ];
  const wire = buildChatCompletionMessages({
    character: baseChar,
    persona: basePersona,
    preset: basePreset,
    worldBooks: [],
    messages: msgs,
  });
  assert.equal(wire[0].role, 'system');
  assert.match(String(wire[0].content), /露娜经营着街角的深夜咖啡馆/);
  assert.equal(wire.length, 3); // system + last 2 turns
  assert.equal(wire[1].content, '第二句');
  assert.equal(wire[2].content, '第三句');
});

test('extractTextDeltaFromStreamChunk parses OpenAI, Claude, and Gemini chunks', () => {
  assert.equal(
    extractTextDeltaFromStreamChunk('data: {"choices":[{"delta":{"content":"你好"}}]}'),
    '你好',
  );
  assert.equal(
    extractTextDeltaFromStreamChunk('data: {"type":"content_block_delta","delta":{"text":"世界"}}'),
    '世界',
  );
  assert.equal(
    extractTextDeltaFromStreamChunk('data: {"candidates":[{"content":{"parts":[{"text":"苹果"}]}}]}'),
    '苹果',
  );
  assert.equal(extractTextDeltaFromStreamChunk('data: [DONE]'), '');
});
