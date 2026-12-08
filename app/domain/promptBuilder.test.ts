import assert from 'node:assert/strict';
import test from 'node:test';
import {
  createDefaultDialoguePreset,
  createDefaultWorldBookEntry,
  extractWorldBookQuickVars,
  parseImportedPresetJson,
  parsePresetFromRaw,
  parseWorldBookJson,
  serializePresetToRaw,
  serializeWorldBookPayload,
  updateWorldBookQuickVar,
} from './nativeCodecs.ts';
import {
  applyPromptRegexScripts,
  formatMessageForDisplay,
} from './messagePipeline.ts';
import {
  buildChatCompletionMessages,
  collectMatchedWorldEntries,
  extractTextDeltaFromStreamChunk,
  extractTextFromCompletionResponse,
  matchWorldBookEntries,
  substituteMacros,
} from './promptBuilder.ts';
import type {
  CharacterCard,
  CharacterRegexScript,
  ChatMessage,
  DialoguePreset,
  PersonaItem,
  WorldBook,
} from './types.ts';

const baseChar: CharacterCard = {
  id: 'luna.png',
  name: '露娜',
  tagline: '深夜咖啡馆老板',
  description: '{{char}}经营着街角的深夜咖啡馆，说话温柔。',
  personality: '细心、克制',
  scenario: '雨夜，{{user}}推门走进咖啡馆。',
  firstMessage: '欢迎光临，{{user}}。',
  alternateGreetings: [],
  mesExample: '<START>\n{{user}}: 晚安。\n{{char}}: 晚安，{{user}}。',
  systemPrompt: '',
  postHistoryInstructions: '',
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

const basePreset: DialoguePreset = createDefaultDialoguePreset('默认', true);

test('substituteMacros replaces char, user, and trim macros', () => {
  assert.equal(
    substituteMacros('{{CHAR}}和<USER>\n{{trim}}\n继续', '露娜', '林深'),
    '露娜和林深继续',
  );
});

test('collectMatchedWorldEntries handles constant, selective secondaryKeys, positions, and depth', () => {
  const books: WorldBook[] = [
    {
      name: '咖啡馆设定',
      enabled: true,
      entries: [
        {
          ...createDefaultWorldBookEntry('1'),
          keys: [],
          content: '店里常放爵士乐',
          constant: true,
          position: 0,
          order: 10,
        },
        {
          ...createDefaultWorldBookEntry('2'),
          keys: ['手冲', '拿铁'],
          secondaryKeys: ['热'],
          selective: true,
          selectiveLogic: 0,
          content: '招牌手冲曼特宁微苦回甘',
          position: 1,
          order: 20,
        },
        {
          ...createDefaultWorldBookEntry('3'),
          keys: ['手冲'],
          secondaryKeys: ['冰'],
          selective: true,
          selectiveLogic: 0,
          content: '冰手冲不应命中',
          position: 0,
        },
        {
          ...createDefaultWorldBookEntry('4'),
          keys: ['手冲'],
          content: '深度提醒：注意描述咖啡香气',
          position: 4,
          depth: 1,
          role: 0,
          order: 5,
        },
        {
          ...createDefaultWorldBookEntry('5'),
          keys: ['手冲'],
          content: '已禁用条目',
          enabled: false,
        },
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
  const grouped = collectMatchedWorldEntries(books, msgs, '露娜', '林深');
  assert.deepEqual(grouped.beforeChar, ['店里常放爵士乐']);
  assert.deepEqual(grouped.afterChar, ['招牌手冲曼特宁微苦回甘']);
  assert.deepEqual(grouped.atDepth, [
    { depth: 1, role: 'system', order: 5, content: '深度提醒：注意描述咖啡香气' },
  ]);

  const flat = matchWorldBookEntries(books, msgs, '露娜', '林深');
  assert.equal(flat.length, 3);
});

test('parsePresetFromRaw and serializePresetToRaw preserve native prompt_order, sampling params, and unknown fields', () => {
  const raw = {
    temperature: 0.72,
    top_p: 0.92,
    top_k: 40,
    min_p: 0.05,
    top_a: 0.1,
    frequency_penalty: 0.25,
    presence_penalty: 0.15,
    repetition_penalty: 1.08,
    seed: 42,
    stream_openai: false,
    reasoning_effort: 'high',
    stop: ['\nUser:', 'END'],
    squash_system_messages: true,
    assistant_prefill: '好的，',
    openai_max_tokens: 2048,
    openai_max_context: 32768,
    custom_unknown_flag: 'keep-me',
    prompts: [
      { identifier: 'main', name: 'Main Prompt', role: 'system', content: '主指令', system_prompt: true },
      { identifier: 'charDescription', name: 'Char Description', marker: true, system_prompt: true },
      { identifier: 'chatHistory', name: 'Chat History', marker: true, system_prompt: true },
      {
        identifier: 'custom-depth',
        name: 'Depth Note',
        role: 'system',
        content: '贴底提醒',
        injection_position: 1,
        injection_depth: 1,
        injection_order: 50,
      },
    ],
    prompt_order: [
      {
        character_id: 100001,
        order: [
          { identifier: 'main', enabled: true },
          { identifier: 'charDescription', enabled: false },
          { identifier: 'chatHistory', enabled: true },
          { identifier: 'custom-depth', enabled: true },
        ],
      },
    ],
  };

  const parsed = parsePresetFromRaw('测试预设', raw, '测试预设');
  assert.equal(parsed.temperature, 0.72);
  assert.equal(parsed.topP, 0.92);
  assert.equal(parsed.topK, 40);
  assert.equal(parsed.minP, 0.05);
  assert.equal(parsed.topA, 0.1);
  assert.equal(parsed.frequencyPenalty, 0.25);
  assert.equal(parsed.presencePenalty, 0.15);
  assert.equal(parsed.repetitionPenalty, 1.08);
  assert.equal(parsed.seed, 42);
  assert.equal(parsed.stream, false);
  assert.equal(parsed.reasoningEffort, 'high');
  assert.deepEqual(parsed.stopStrings, ['\nUser:', 'END']);
  assert.equal(parsed.squashSystemMessages, true);
  assert.equal(parsed.assistantPrefill, '好的，');
  assert.equal(parsed.prompts[1].identifier, 'charDescription');
  assert.equal(parsed.prompts[1].enabled, false);
  assert.equal(parsed.prompts[3].injectionPosition, 1);

  const reserialized = serializePresetToRaw(parsed);
  assert.equal(reserialized.custom_unknown_flag, 'keep-me');
  assert.equal(reserialized.top_p, 0.92);
  assert.equal(reserialized.min_p, 0.05);
  const orders = reserialized.prompt_order as Array<{ character_id: number; order: Array<{ identifier: string; enabled: boolean }> }>;
  const activeOrder = orders.find((o) => o.character_id === 100001)!;
  assert.equal(activeOrder.order[1].enabled, false);
});

test('parseImportedPresetJson deduplicates names and rejects invalid files', () => {
  assert.throws(
    () => parseImportedPresetJson('bad.json', '[]', []),
    /有效的酒馆预设格式/,
  );
  const imported = parseImportedPresetJson(
    'MyPreset.json',
    JSON.stringify({ temperature: 0.9, prompts: [{ identifier: 'main', content: 'hi' }] }),
    ['MyPreset'],
  );
  assert.equal(imported.name, 'MyPreset (2)');
});

test('parseWorldBookJson and serializeWorldBookPayload round-trip unknown SillyTavern fields', () => {
  const raw = JSON.stringify({
    entries: {
      '0': {
        uid: 0,
        key: ['咖啡'],
        keysecondary: ['拿铁'],
        comment: '咖啡条目',
        content: '手冲咖啡',
        constant: false,
        selective: true,
        selectiveLogic: 3,
        order: 55,
        position: 4,
        depth: 2,
        role: 1,
        disable: false,
        sticky: 3,
        cooldown: 2,
        vectorized: true,
      },
    },
  });
  const book = parseWorldBookJson('咖啡书', raw, true);
  assert.equal(book.entries[0].position, 4);
  assert.equal(book.entries[0].depth, 2);
  assert.equal(book.entries[0].role, 1);
  assert.equal(book.entries[0].selectiveLogic, 3);

  const payload = JSON.parse(serializeWorldBookPayload(book));
  assert.equal(payload.data.entries['0'].sticky, 3);
  assert.equal(payload.data.entries['0'].cooldown, 2);
  assert.equal(payload.data.entries['0'].vectorized, true);
});

test('buildChatCompletionMessages respects prompt order, disabled slots, @Depth, prefill, squash, and maxContext', () => {
  const preset: DialoguePreset = {
    ...basePreset,
    maxContext: 2048,
    maxTokens: 512,
    squashSystemMessages: false,
    assistantPrefill: '（露娜抬起眼）',
    prompts: [
      {
        identifier: 'main',
        name: 'Main',
        role: 'system',
        content: '主规则',
        enabled: true,
        marker: false,
        systemPrompt: true,
        injectionPosition: 0,
        injectionDepth: 4,
        injectionOrder: 100,
      },
      {
        identifier: 'charDescription',
        name: 'Char Description',
        role: 'system',
        content: '',
        enabled: true,
        marker: true,
        systemPrompt: true,
        injectionPosition: 0,
        injectionDepth: 4,
        injectionOrder: 100,
      },
      {
        identifier: 'scenario',
        name: 'Scenario',
        role: 'system',
        content: '',
        enabled: false,
        marker: true,
        systemPrompt: true,
        injectionPosition: 0,
        injectionDepth: 4,
        injectionOrder: 100,
      },
      {
        identifier: 'chatHistory',
        name: 'Chat History',
        role: 'system',
        content: '',
        enabled: true,
        marker: true,
        systemPrompt: true,
        injectionPosition: 0,
        injectionDepth: 4,
        injectionOrder: 100,
      },
      {
        identifier: 'depth-reminder',
        name: 'Depth Reminder',
        role: 'system',
        content: '记住保持温柔口吻',
        enabled: true,
        marker: false,
        systemPrompt: false,
        injectionPosition: 1,
        injectionDepth: 1,
        injectionOrder: 10,
      },
    ],
  };

  const msgs: ChatMessage[] = [
    { id: '1', name: '林深', isUser: true, isSystem: false, sendDate: '', content: '第一句', swipes: ['第一句'], swipeId: 0, extra: {} },
    { id: '2', name: '露娜', isUser: false, isSystem: false, sendDate: '', content: '第二句', swipes: ['第二句'], swipeId: 0, extra: {} },
  ];

  const wire = buildChatCompletionMessages({
    character: { ...baseChar, systemPrompt: '前置：{{original}}' },
    persona: basePersona,
    preset,
    worldBooks: [],
    messages: msgs,
  });

  assert.equal(wire[0].content, '前置：主规则');
  assert.match(String(wire[1].content), /露娜经营着街角的深夜咖啡馆/);
  // scenario is disabled, so it must not appear
  assert.equal(wire.some((m) => String(m.content).includes('推门走进咖啡馆')), false);
  // history + @Depth=1 injection before last message + assistantPrefill at end
  assert.equal(wire[2].content, '第一句');
  assert.equal(wire[3].content, '记住保持温柔口吻');
  assert.equal(wire[4].content, '第二句');
  assert.equal(wire[5].role, 'assistant');
  assert.equal(wire[5].content, '（露娜抬起眼）');

  // Test squashSystemMessages
  const squashedWire = buildChatCompletionMessages({
    character: baseChar,
    persona: basePersona,
    preset: { ...preset, squashSystemMessages: true },
    worldBooks: [],
    messages: msgs,
  });
  assert.equal(squashedWire[0].role, 'system');
  assert.match(String(squashedWire[0].content), /露娜经营着街角的深夜咖啡馆/);
});

test('extractTextDeltaFromStreamChunk and extractTextFromCompletionResponse parse OpenAI, Claude, and Gemini payloads', () => {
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

  assert.equal(
    extractTextFromCompletionResponse({ choices: [{ message: { content: '整段回复' } }] }),
    '整段回复',
  );
  assert.equal(
    extractTextFromCompletionResponse({ content: [{ type: 'text', text: '克劳德' }] }),
    '克劳德',
  );
  assert.equal(
    extractTextFromCompletionResponse({ candidates: [{ content: { parts: [{ text: '双子星' }] } }] }),
    '双子星',
  );
});

test('worldbook setvar/addvar/getvar resolves across entries in descending order and omits declaration-only entries', () => {
  const books: WorldBook[] = [
    {
      name: '联动设定',
      enabled: true,
      entries: [
        {
          ...createDefaultWorldBookEntry('clear'),
          constant: true,
          order: 207,
          position: 0,
          content: '{{setvar::作品名::}}',
        },
        {
          ...createDefaultWorldBookEntry('main-work'),
          constant: true,
          order: 7,
          position: 1,
          content: '{{setvar::作品名::现实世界}}',
        },
        {
          ...createDefaultWorldBookEntry('extra-note'),
          constant: true,
          order: 6,
          position: 1,
          content: '{{addvar::作品名::（现代日常）}}',
        },
        {
          ...createDefaultWorldBookEntry('consumer'),
          constant: true,
          order: 10,
          position: 1,
          content: '当前世界：{{getvar::作品名}}，主角：{{user}}',
        },
      ],
    },
  ];

  const grouped = collectMatchedWorldEntries(books, [], '林深', '阿宁');
  assert.deepEqual(grouped.beforeChar, []);
  assert.deepEqual(grouped.afterChar, ['当前世界：现实世界（现代日常），主角：阿宁']);
  assert.equal(grouped.variables?.['作品名'], '现实世界（现代日常）');
});

test('extractWorldBookQuickVars and updateWorldBookQuickVar handle single-line variables cleanly', () => {
  const book: WorldBook = {
    name: '测试世界书',
    enabled: true,
    entries: [
      {
        ...createDefaultWorldBookEntry('clear'),
        constant: true,
        content: '{{setvar::combat_driver::}}',
      },
      {
        ...createDefaultWorldBookEntry('multi'),
        constant: true,
        content: '{{setvar::status_format::\n第一行\n第二行\n}}',
      },
      {
        ...createDefaultWorldBookEntry('work'),
        comment: 'MAIN—作品名',
        constant: true,
        content: '{{setvar::作品名::《漫威电影宇宙》}}\n{{setvar::Event数量::12}}',
      },
    ],
  };

  const vars = extractWorldBookQuickVars(book);
  assert.deepEqual(
    vars.map((v) => ({ varName: v.varName, value: v.value })),
    [
      { varName: '作品名', value: '《漫威电影宇宙》' },
      { varName: 'Event数量', value: '12' },
    ],
  );

  const updated = updateWorldBookQuickVar(book, 'work', '作品名', '现实世界');
  assert.match(updated.entries[2].content, /\{\{setvar::作品名::现实世界\}\}/);
  assert.match(updated.entries[2].content, /\{\{setvar::Event数量::12\}\}/);
});

test('formatMessageForDisplay hides checks, folds disclosure blocks cleanly, and applies prompt pruning by depth', () => {
  const scripts: CharacterRegexScript[] = [
    {
      id: 'timeline',
      scriptName: '时间线引擎_PC大字体',
      findRegex: '/<timeline_engine>\\s*([\\s\\S]*?)\\s*<\\/timeline_engine>\\s*/gi',
      replaceString: '<style>.x{color:red}</style><details><summary>⏳时间线引擎</summary><div>$1</div></details>',
      trimStrings: [],
      placement: [2],
      disabled: false,
      markdownOnly: true,
      promptOnly: false,
      minDepth: null,
      maxDepth: 5,
      substituteRegex: 0,
    },
    {
      id: 'hide-check',
      scriptName: '隐藏<appearance_check>',
      findRegex: '/<appearance_check>\\s*([\\s\\S]*?)\\s*<\\/appearance_check>\\s*/gi',
      replaceString: '',
      trimStrings: [],
      placement: [2],
      disabled: false,
      markdownOnly: true,
      promptOnly: false,
      minDepth: null,
      maxDepth: null,
      substituteRegex: 0,
    },
    {
      id: 'prune-timeline',
      scriptName: '不发送远层<timeline_engine>',
      findRegex: '/<timeline_engine>\\s*([\\s\\S]*?)\\s*<\\/timeline_engine>\\s*/gi',
      replaceString: '',
      trimStrings: [],
      placement: [2],
      disabled: false,
      markdownOnly: false,
      promptOnly: true,
      minDepth: 3,
      maxDepth: null,
      substituteRegex: 0,
    },
  ];

  const rawReply =
    '<story_scene>\n<timeline_engine>时间坐标：2026年12月</timeline_engine>\n咖啡店门铃轻响。\n<appearance_check>发色：黑色</appearance_check>\n</story_scene>';

  // Recent message (depth 0): hides appearance_check, folds timeline_engine into clean Apple disclosure
  const recent = formatMessageForDisplay({
    content: rawReply,
    scripts,
    isUser: false,
    isSystem: false,
    depth: 0,
    charName: '露娜',
    userName: '林深',
  });
  assert.deepEqual(recent.segments, [
    { kind: 'disclosure', id: '\uE000DISC_0\uE001', title: '时间线引擎', content: '时间坐标：2026年12月' },
    { kind: 'text', text: '咖啡店门铃轻响。' },
  ]);
  assert.equal(recent.plainText, '咖啡店门铃轻响。');

  // Older message past maxDepth (depth 8): still folds instead of leaking raw tags
  const older = formatMessageForDisplay({
    content: rawReply,
    scripts,
    isUser: false,
    isSystem: false,
    depth: 8,
    charName: '露娜',
    userName: '林深',
  });
  assert.equal(older.segments[0].kind, 'disclosure');
  assert.equal(older.plainText, '咖啡店门铃轻响。');

  // Streaming mid-reply with unclosed hidden tag: never leaks partial hidden block
  const streaming = formatMessageForDisplay({
    content: '咖啡店门铃轻响。\n<appearance_check>发色：未完',
    scripts,
    isUser: false,
    isSystem: false,
    depth: 0,
    charName: '露娜',
    userName: '林深',
    isStreaming: true,
  });
  assert.equal(streaming.plainText, '咖啡店门铃轻响。');

  // Prompt pruning respects minDepth=3
  const keptAtDepth1 = applyPromptRegexScripts({
    text: rawReply,
    scripts,
    isUser: false,
    isSystem: false,
    depth: 1,
    charName: '露娜',
    userName: '林深',
  });
  assert.match(keptAtDepth1, /<timeline_engine>/);

  const prunedAtDepth4 = applyPromptRegexScripts({
    text: rawReply,
    scripts,
    isUser: false,
    isSystem: false,
    depth: 4,
    charName: '露娜',
    userName: '林深',
  });
  assert.equal(prunedAtDepth4.includes('<timeline_engine>'), false);
});
