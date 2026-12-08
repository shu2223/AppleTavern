import assert from 'node:assert/strict';
import test from 'node:test';
import { createDefaultDialoguePreset } from '../domain/nativeCodecs.ts';
import {
  buildChatCompletionRequestDto,
  extractProviderModels,
  formatHostError,
  hostBridge,
} from './hostBridge.ts';

interface RecordedCall {
  cmd: string;
  args: unknown;
  options?: { headers?: Record<string, string> };
}

function withMockTauri(
  handler: (
    cmd: string,
    args: unknown,
    options?: { headers?: Record<string, string> },
  ) => Promise<unknown> | unknown,
) {
  const calls: RecordedCall[] = [];
  const prevWindow = (globalThis as { window?: unknown }).window;
  (globalThis as { window: unknown }).window = {
    __TAURI__: {
      core: {
        invoke: async (
          cmd: string,
          args?: unknown,
          options?: { headers?: Record<string, string> },
        ) => {
          calls.push({ cmd, args, options });
          return handler(cmd, args, options);
        },
      },
    },
  };
  return {
    calls,
    restore() {
      if (prevWindow === undefined) {
        delete (globalThis as { window?: unknown }).window;
      } else {
        (globalThis as { window: unknown }).window = prevWindow;
      }
    },
  };
}

function encodeBytes(value: unknown): ArrayBuffer {
  const bytes = new TextEncoder().encode(JSON.stringify(value));
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
}

test('loadInitialData normalizes VersionInfo, settings envelope, presets, world books, personas, connections, and full characters', async () => {
  const mock = withMockTauri((cmd, args) => {
    switch (cmd) {
      case 'wait_for_backend_ready':
        return null;
      case 'get_bootstrap_metadata':
        return {
          ios_policy: {
            capabilities: {
              llm: { endpoint_overrides: true },
              content: { external_import: true },
            },
          },
          available_chat_completion_sources: ['openai', 'claude', 'makersuite', 'custom'],
          characters: [],
        };
      case 'get_all_characters':
        assert.deepEqual(args, { shallow: false });
        return [
          {
            name: '塞拉菲娜',
            description: '完整背景设定',
            personality: '温柔',
            scenario: '雨夜书店',
            first_mes: '欢迎光临。',
            avatar: 'Seraphina.png',
            fav: true,
            date_last_chat: 1700000000000,
            alternate_greetings: ['备用开场白'],
            system_prompt: '系统指令',
            creator_notes: '雨夜店主',
            extensions: {
              world: '旧书店世界观',
              regex_scripts: [
                {
                  id: 'r1',
                  scriptName: '隐藏自检',
                  findRegex: '/<check>[\\s\\S]*?<\\/check>/g',
                  replaceString: '',
                  placement: [2],
                  disabled: false,
                  markdownOnly: true,
                  promptOnly: false,
                },
              ],
            },
            json_data: '{"spec":"chara_card_v2","data":{"tags":["日常"]}}',
          },
        ];
      case 'get_client_version':
        return {
          agent: 'SillyTavern:1.19.1:TauriTavern',
          pkgVersion: '1.19.1',
          tauriVersion: '1.0.5',
          gitRevision: null,
          gitBranch: null,
          defaultUpdateChannel: 'stable',
        };
      case 'get_sillytavern_settings': {
        const innerSettings = {
          apple_tavern_preferences: {
            theme: 'dark',
            fontScaleIndex: 3,
            notifyOnBackgroundDone: false,
            pinnedChats: [{ characterId: 'Seraphina.png', fileName: 'chat-1.jsonl' }],
            activeConnectionId: 'openai-main',
            activePresetName: '日常细腻',
            activePersonaId: 'persona-custom-1',
            enabledWorldBooks: ['旧书店世界观'],
            connectionModels: { 'openai-main': 'gpt-4.1-mini' },
          },
          apple_tavern_personas: [
            { id: 'persona-custom-1', name: '林深', description: '夜班建筑师' },
          ],
          power_user: { default_persona: 'avatar-1.png' },
        };
        return encodeBytes({
          settings: JSON.stringify(innerSettings),
          openai_setting_names: ['日常细腻'],
          openai_settings: [
            JSON.stringify({
              system_prompt: '保持真实自然口吻',
              temperature: 0.72,
              openai_max_tokens: 1800,
              openai_max_context: 4096,
            }),
          ],
        });
      }
      case 'list_presets':
        return ['日常细腻', 'Default'];
      case 'restore_preset':
        return {
          isDefault: true,
          preset: { temperature: 1, openai_max_tokens: 800, openai_max_context: 2048 },
        };
      case 'list_world_info':
        return encodeBytes([
          { file_id: '旧书店世界观', name: '旧书店世界观', extensions: {} },
        ]);
      case 'get_world_info':
        assert.deepEqual(args, { dto: { name: '旧书店世界观' } });
        return encodeBytes({
          entries: {
            '0': { key: ['红茶'], content: '大吉岭红茶', constant: false, disable: false },
          },
        });
      case 'list_llm_connections':
        return {
          connections: [
            {
              id: 'openai-main',
              displayName: '主力 OpenAI',
              chatCompletionSource: 'openai',
            },
          ],
        };
      case 'load_llm_connection':
        assert.deepEqual(args, { dto: { connectionId: 'openai-main' } });
        return {
          connection: {
            schemaVersion: 1,
            kind: 'tauritavern.llmConnection',
            id: 'openai-main',
            displayName: '主力 OpenAI',
            provider: { chatCompletionSource: 'openai' },
            endpoint: {},
            auth: {
              secretRef: { key: 'api_key_openai', id: 'sec-1', labelSnapshot: '主力' },
            },
            routing: {},
            adapterHints: {},
            capabilities: {},
          },
        };
      case 'get_personas':
        return {
          'avatar-1.png': { name: '爱丽丝', description: { description: '头像人设' } },
        };
      case 'list_recent_chat_summaries':
        return [
          {
            character_name: 'Seraphina',
            file_name: 'chat-1.jsonl',
            message_count: 4,
            preview: '欢迎光临',
            date: 1700000001000,
          },
        ];
      default:
        throw new Error(`Unexpected command: ${cmd}`);
    }
  });

  try {
    const data = await hostBridge.loadInitialData();
    assert.equal(typeof data.version, 'string');
    assert.equal(data.version, '1.0.5');
    assert.equal(data.preferences.theme, 'dark');
    assert.equal(data.preferences.connectionModels['openai-main'], 'gpt-4.1-mini');
    assert.deepEqual(data.preferences.pinnedChats, [
      { characterId: 'Seraphina', fileName: 'chat-1.jsonl' },
    ]);

    assert.equal(data.characters.length, 1);
    assert.equal(data.characters[0].id, 'Seraphina');
    assert.equal(data.characters[0].description, '完整背景设定');
    assert.equal(data.characters[0].regexScripts?.length, 1);
    assert.equal(data.characters[0].regexScripts?.[0].scriptName, '隐藏自检');
    assert.equal(data.summaries[0].pinned, true);

    assert.equal(data.worldBooks.length, 1);
    assert.equal(data.worldBooks[0].name, '旧书店世界观');
    assert.equal(data.worldBooks[0].enabled, true);
    assert.equal(data.worldBooks[0].entries[0].content, '大吉岭红茶');

    assert.equal(data.presets[0].name, '日常细腻');
    const mainPrompt = data.presets[0].prompts.find((p) => p.identifier === 'main');
    assert.equal(mainPrompt?.content, '保持真实自然口吻');
    assert.equal(data.presets[0].maxTokens, 1800);

    assert.equal(data.personas.length, 2);
    assert.equal(
      data.personas.find((p) => p.id === 'persona-custom-1')?.isDefault,
      true,
    );
    assert.equal(data.personas.find((p) => p.id === 'avatar-1.png')?.description, '头像人设');

    assert.equal(data.connections.length, 1);
    assert.equal(data.connections[0].name, '主力 OpenAI');
    assert.equal(data.connections[0].model, 'gpt-4.1-mini');
    assert.equal(data.connections[0].secretId, 'sec-1');
    assert.equal(data.connections[0].secretKey, 'api_key_openai');
  } finally {
    mock.restore();
  }
});

test('savePreferences and savePersonas use session-id/offset headers and preserve userSettings without failing on text personas', async () => {
  let committedSettingsJson = '';
  const mock = withMockTauri((cmd, args, options) => {
    switch (cmd) {
      case 'get_sillytavern_settings':
        return encodeBytes({
          settings: JSON.stringify({ existingKey: 'keep-me', power_user: { theme: 'dark' } }),
        });
      case 'get_personas':
        return { 'kept.png': { name: '旧头像', description: 'desc' } };
      case 'delete_avatar':
        return null;
      case 'begin_settings_commit':
        assert.deepEqual(args, { expectedRevision: null });
        return { sessionId: 'sess-1', maxFrameBytes: 65536 };
      case 'append_settings_commit_chunk':
        assert.equal(options?.headers?.['session-id'], 'sess-1');
        assert.equal(options?.headers?.['offset'], '0');
        committedSettingsJson = new TextDecoder().decode(args as Uint8Array);
        return (args as Uint8Array).byteLength;
      case 'finish_settings_commit':
        assert.deepEqual(args, {
          sessionId: 'sess-1',
          expectedSize: new TextEncoder().encode(committedSettingsJson).byteLength,
        });
        return { result: 'ok', tauritavern_settings_revision: null, persona_errors: {} };
      default:
        throw new Error(`Unexpected command: ${cmd}`);
    }
  });

  try {
    await hostBridge.savePersonas([
      { id: 'kept.png', name: '保留头像', description: 'desc2', avatarUrl: '', isDefault: false },
      { id: 'persona-text-1', name: '纯文字身份', description: '文字背景', avatarUrl: '', isDefault: true },
    ]);
    const saved = JSON.parse(committedSettingsJson);
    assert.equal(saved.existingKey, 'keep-me');
    assert.equal(saved.apple_tavern_personas.length, 2);
    assert.deepEqual(Object.keys(saved.power_user.personas), ['kept.png']);
    assert.equal(saved.power_user.default_persona, 'persona-text-1');
  } finally {
    mock.restore();
  }
});

test('saveWorldBook commits { name, data: { entries } } with empty begin args', async () => {
  let committedPayload = '';
  const mock = withMockTauri((cmd, args, options) => {
    switch (cmd) {
      case 'begin_world_info_commit':
        assert.deepEqual(args, {});
        return { sessionId: 'wb-1', maxFrameBytes: 65536 };
      case 'append_world_info_commit_chunk':
        assert.equal(options?.headers?.['session-id'], 'wb-1');
        assert.equal(options?.headers?.['offset'], '0');
        committedPayload = new TextDecoder().decode(args as Uint8Array);
        return (args as Uint8Array).byteLength;
      case 'finish_world_info_commit':
        assert.deepEqual(args, {
          sessionId: 'wb-1',
          expectedSize: new TextEncoder().encode(committedPayload).byteLength,
        });
        return null;
      default:
        throw new Error(`Unexpected command: ${cmd}`);
    }
  });

  try {
    await hostBridge.saveWorldBook({
      name: '魔法学院',
      enabled: true,
      entries: [
        {
          uid: 'e1',
          comment: '',
          keys: ['魔杖'],
          secondaryKeys: [],
          selective: true,
          selectiveLogic: 0,
          content: '冬青木魔杖',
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
        },
      ],
    });
    const parsed = JSON.parse(committedPayload);
    assert.equal(parsed.name, '魔法学院');
    assert.equal(parsed.data.entries.e1.content, '冬青木魔杖');
  } finally {
    mock.restore();
  }
});

test('saveConnection stores string secretId from write_secret and emits strict LlmConnectionDefinition', async () => {
  let savedConnectionDto: Record<string, unknown> | null = null;
  const mock = withMockTauri((cmd, args) => {
    switch (cmd) {
      case 'write_secret':
        assert.deepEqual(args, {
          dto: { key: 'api_key_custom', value: 'sk-test-123', label: '自建中转' },
        });
        return 'secret-uuid-999';
      case 'save_llm_connection':
        savedConnectionDto = args as Record<string, unknown>;
        return null;
      default:
        throw new Error(`Unexpected command: ${cmd}`);
    }
  });

  try {
    const saved = await hostBridge.saveConnection(
      {
        id: 'Custom Conn 1',
        name: '自建中转',
        source: 'custom',
        model: 'gpt-4o',
        customUrl: 'https://api.example.com/v1',
        isActive: true,
      },
      'sk-test-123',
    );
    assert.equal(saved.id, 'custom-conn-1');
    assert.equal(saved.secretId, 'secret-uuid-999');
    assert.equal(saved.secretKey, 'api_key_custom');

    const conn = savedConnectionDto as unknown as {
      dto: { connection: Record<string, unknown> };
    };
    const connectionPayload = conn.dto.connection;
    assert.equal(connectionPayload.schemaVersion, 1);
    assert.equal(connectionPayload.kind, 'tauritavern.llmConnection');
    assert.equal(connectionPayload.displayName, '自建中转');
    assert.deepEqual(connectionPayload.provider, {
      chatCompletionSource: 'custom',
      customApiFormat: 'openai_compat',
    });
    assert.deepEqual(connectionPayload.endpoint, { baseUrl: 'https://api.example.com/v1' });
    assert.deepEqual(connectionPayload.auth, {
      secretRef: {
        key: 'api_key_custom',
        id: 'secret-uuid-999',
        labelSnapshot: '自建中转',
      },
    });
    assert.equal('model' in connectionPayload, false);
  } finally {
    mock.restore();
  }
});

test('saveChat, deleteCharacter, and importCharactersFromPicker conform to Rust DTO contracts', async () => {
  const mock = withMockTauri((cmd, args, options) => {
    switch (cmd) {
      case 'begin_chat_commit':
        assert.deepEqual(args, {
          target: { kind: 'character', characterId: 'Seraphina', fileName: 'chat-1.jsonl' },
          operation: { kind: 'payload', force: true, coldSourceId: null },
        });
        return { sessionId: 'chat-sess-1', maxFrameBytes: 65536 };
      case 'append_chat_commit_chunk':
        assert.equal(options?.headers?.['session-id'], 'chat-sess-1');
        return (args as Uint8Array).byteLength;
      case 'finish_chat_commit':
        assert.equal((args as { commitReason: string }).commitReason, 'mutation');
        return null;
      case 'delete_character':
        assert.deepEqual(args, { dto: { name: 'Seraphina', delete_chats: true } });
        return null;
      case 'pick_import_files':
        assert.deepEqual(args, { kind: 'character-card', multiple: true });
        return [{ path: '/tmp/staged/card.png', name: 'card.png' }];
      case 'import_character':
        assert.deepEqual(args, {
          dto: { file_path: '/tmp/staged/card.png', preserve_file_name: null },
        });
        return {
          character: {
            name: '新角色',
            description: '简介',
            personality: '',
            scenario: '',
            first_mes: '你好',
            avatar: 'card.png',
            fav: false,
            date_last_chat: 0,
          },
          lorebook: {
            status: 'linked',
            world: '角色自带世界书',
            previous: '',
            created: true,
            updated: false,
          },
        };
      default:
        throw new Error(`Unexpected command: ${cmd}`);
    }
  });

  try {
    await hostBridge.saveChat({
      characterId: 'Seraphina.png',
      characterName: '塞拉菲娜',
      userName: '我',
      fileName: 'chat-1.jsonl',
      createDate: '2026-12-08T00:00:00Z',
      messages: [],
      worldBooks: [],
      rawMetadata: {},
    });
    await hostBridge.deleteCharacter('Seraphina.png');
    const imported = await hostBridge.importCharactersFromPicker();
    assert.equal(imported.length, 1);
    assert.equal(imported[0].character.id, 'card');
    assert.equal(imported[0].character.name, '新角色');
    assert.equal(imported[0].linkedLorebook, '角色自带世界书');
  } finally {
    mock.restore();
  }
});

test('importCharactersFromFiles stages PNG bytes, invokes import_character, and discards staged file', async () => {
  const pngHeader = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00]);
  const stagedFile = new File([pngHeader], 'IMG_001.PNG', { type: 'image/png' });
  let discarded = false;

  const mock = withMockTauri((cmd, args) => {
    switch (cmd) {
      case 'stage_file_begin':
        assert.equal((args as { dto: { kind: string; preferred_extension: string } }).dto.kind, 'character-card');
        assert.equal((args as { dto: { preferred_extension: string } }).dto.preferred_extension, 'png');
        return { file_path: '/tmp/staged/import.png', chunk_size: 65536 };
      case 'stage_file_chunk':
        return (args as Uint8Array).byteLength;
      case 'stage_file_finish':
        return { file_path: '/tmp/staged/import.png', size: pngHeader.byteLength };
      case 'import_character':
        assert.deepEqual(args, {
          dto: { file_path: '/tmp/staged/import.png', preserve_file_name: null },
        });
        return {
          character: {
            name: '图卡角色',
            description: '',
            personality: '',
            scenario: '',
            first_mes: '你好',
            avatar: '图卡角色.png',
            fav: false,
            date_last_chat: 0,
          },
          lorebook: { status: 'none' },
        };
      case 'stage_file_discard':
        discarded = true;
        return null;
      default:
        throw new Error(`Unexpected command: ${cmd}`);
    }
  });

  try {
    const imported = await hostBridge.importCharactersFromFiles([stagedFile]);
    assert.equal(imported.length, 1);
    assert.equal(imported[0].character.name, '图卡角色');
    assert.equal(discarded, true);
  } finally {
    mock.restore();
  }
});

test('buildChatCompletionRequestDto forwards active sampling parameters and omits inactive defaults', () => {
  const basePreset = createDefaultDialoguePreset('test', true);
  const conn = {
    id: 'openai-main',
    name: 'OpenAI',
    source: 'openai' as const,
    model: 'gpt-4o',
    isActive: true,
  };

  const defaultDto = buildChatCompletionRequestDto({
    connection: conn,
    preset: basePreset,
    messages: [],
  });
  assert.equal(defaultDto.top_p, undefined);
  assert.equal(defaultDto.top_k, undefined);
  assert.equal(defaultDto.min_p, undefined);
  assert.equal(defaultDto.seed, undefined);

  const tunedDto = buildChatCompletionRequestDto({
    connection: conn,
    preset: {
      ...basePreset,
      temperature: 0.7,
      topP: 0.9,
      topK: 40,
      minP: 0.05,
      topA: 0.2,
      frequencyPenalty: 0.3,
      presencePenalty: -0.2,
      repetitionPenalty: 1.15,
      seed: 123,
      stopStrings: ['END'],
      reasoningEffort: 'medium',
      customIncludeBody: '{"foo":1}',
    },
    messages: [],
  });

  assert.equal(tunedDto.temperature, 0.7);
  assert.equal(tunedDto.top_p, 0.9);
  assert.equal(tunedDto.top_k, 40);
  assert.equal(tunedDto.min_p, 0.05);
  assert.equal(tunedDto.top_a, 0.2);
  assert.equal(tunedDto.frequency_penalty, 0.3);
  assert.equal(tunedDto.presence_penalty, -0.2);
  assert.equal(tunedDto.repetition_penalty, 1.15);
  assert.equal(tunedDto.seed, 123);
  assert.deepEqual(tunedDto.stop, ['END']);
  assert.equal(tunedDto.reasoning_effort, 'medium');
  assert.equal(tunedDto.custom_include_body, '{"foo":1}');
});

test('getChat preserves explicit empty worldBooks override vs inherited undefined', async () => {
  const mock = withMockTauri((cmd) => {
    if (cmd !== 'get_chat') throw new Error(`Unexpected command: ${cmd}`);
    return {
      character_name: '塞拉菲娜',
      user_name: '我',
      file_name: 'chat-1.jsonl',
      create_date: '2026-12-08T00:00:00Z',
      chat_metadata: {
        world_books: [],
        world_books_override: true,
      },
      messages: [],
    };
  });

  try {
    const session = await hostBridge.getChat('Seraphina', 'chat-1.jsonl');
    assert.deepEqual(session.worldBooks, []);
  } finally {
    mock.restore();
  }
});

test('exportChat stages JSONL and delivers via share sheet, and openExternalUrl/copyText invoke native plugins', async () => {
  const stagedPayloads: string[] = [];
  const mock = withMockTauri((cmd, args, options) => {
    switch (cmd) {
      case 'stage_file_begin':
        assert.equal((args as { dto: { kind: string; preferred_extension: string } }).dto.kind, 'chat-export');
        assert.equal((args as { dto: { preferred_extension: string } }).dto.preferred_extension, 'jsonl');
        return { file_path: '/tmp/staged/export.jsonl', chunk_size: 65536 };
      case 'stage_file_chunk':
        assert.equal(options?.headers?.['file-path'], encodeURIComponent('/tmp/staged/export.jsonl'));
        stagedPayloads.push(new TextDecoder().decode(args as Uint8Array));
        return (args as Uint8Array).byteLength;
      case 'stage_file_finish':
        return { file_path: '/tmp/staged/export.jsonl', size: stagedPayloads.join('').length };
      case 'deliver_staged_file':
        assert.equal((args as { fileName: string }).fileName, '塞拉菲娜-chat-1.jsonl');
        return { delivered: true };
      case 'stage_file_discard':
        return null;
      case 'plugin:opener|open_url':
        assert.deepEqual(args, { url: 'https://github.com/shu2223/AppleTavern/releases/latest' });
        return null;
      case 'plugin:clipboard-manager|write_text':
        assert.deepEqual(args, { text: '你好，塞拉菲娜' });
        return null;
      default:
        throw new Error(`Unexpected command: ${cmd}`);
    }
  });

  try {
    const delivered = await hostBridge.exportChat(
      {
        characterId: 'Seraphina',
        characterName: '塞拉菲娜',
        userName: '我',
        fileName: 'chat-1.jsonl',
        createDate: '2026-12-08T00:00:00Z',
        messages: [],
        worldBooks: [],
        rawMetadata: {},
      },
      '塞拉菲娜/chat-1',
    );
    assert.equal(delivered, true);
    assert.equal(stagedPayloads.length, 1);

    await hostBridge.openExternalUrl('https://github.com/shu2223/AppleTavern/releases/latest');
    await hostBridge.copyText('你好，塞拉菲娜');
  } finally {
    mock.restore();
  }
});

test('formatHostError unpacks Rust CommandError enum variants, UpstreamFailure, and nested errors', () => {
  assert.equal(formatHostError({ BadRequest: 'Model not found: deepseek-bad' }, 'fallback'), 'Model not found: deepseek-bad');
  assert.equal(formatHostError({ Unauthorized: 'Invalid API key' }, 'fallback'), 'Invalid API key');
  assert.equal(formatHostError({ Forbidden: 'iOS policy disabled custom' }, 'fallback'), 'iOS policy disabled custom');
  assert.equal(formatHostError({ InternalServerError: 'NanoGPT endpoint failed with status 402: Insufficient balance' }, 'fallback'), 'NanoGPT endpoint failed with status 402: Insufficient balance');
  assert.equal(
    formatHostError({ Cancelled: 'Endpoint authorization cancelled by user' }, 'fallback'),
    '已取消自定义接入地址的连接授权',
  );
  assert.equal(
    formatHostError(
      {
        UpstreamFailure: {
          code: 'network.timeout',
          category: 'network',
          endpoint: 'https://api.nano-gpt.com/api/v1',
          message_key: 'network.timeout',
        },
      },
      'fallback',
    ),
    '请求超时，目标服务未在规定时间内响应 (https://api.nano-gpt.com/api/v1)',
  );
  assert.equal(formatHostError({ error: { message: 'Quota exceeded' } }, 'fallback'), 'Quota exceeded');
});

test('extractProviderModels normalizes, deduplicates, and sorts OpenAI, Gemini, and model arrays', () => {
  const openAiModels = extractProviderModels({
    data: [
      { id: 'openai/gpt-4o-mini', name: 'GPT-4o mini' },
      { id: 'jcartu/DeepSeek-V4.1-Flash-1017-abliterated-lossless-CSF' },
      { id: 'openai/gpt-4o-mini', name: 'Duplicate' },
    ],
  });
  assert.deepEqual(openAiModels, [
    { id: 'jcartu/DeepSeek-V4.1-Flash-1017-abliterated-lossless-CSF' },
    { id: 'openai/gpt-4o-mini', label: 'GPT-4o mini' },
  ]);

  const geminiModels = extractProviderModels({
    models: [
      { name: 'models/gemini-2.5-pro', displayName: 'Gemini 2.5 Pro' },
      { name: 'models/gemini-2.5-flash', displayName: 'Gemini 2.5 Flash' },
    ],
  });
  assert.deepEqual(geminiModels, [
    { id: 'gemini-2.5-flash', label: 'Gemini 2.5 Flash' },
    { id: 'gemini-2.5-pro', label: 'Gemini 2.5 Pro' },
  ]);
});

test('testConnection supports native nanogpt secret key and returns parsed model candidates', async () => {
  const mock = withMockTauri((cmd, args) => {
    switch (cmd) {
      case 'write_secret': {
        const dto = (args as { dto: { key: string; value: string; label: string } }).dto;
        assert.equal(dto.key, 'api_key_nanogpt');
        assert.equal(dto.value, 'sk-nano-test');
        return 'secret-nano-1';
      }
      case 'get_chat_completions_status': {
        const dto = (args as { dto: { chat_completion_source: string; secret_id: string } }).dto;
        assert.equal(dto.chat_completion_source, 'nanogpt');
        assert.equal(dto.secret_id, 'secret-nano-1');
        return {
          data: [
            { id: 'deepseek/deepseek-v3.2', name: 'DeepSeek V3.2' },
            { id: 'jcartu/DeepSeek-V4.1-Flash-1017-abliterated-lossless-CSF' },
          ],
        };
      }
      default:
        throw new Error(`Unexpected command: ${cmd}`);
    }
  });

  try {
    const res = await hostBridge.testConnection(
      {
        id: 'nanogpt-main',
        name: 'NanoGPT',
        source: 'nanogpt',
        model: 'deepseek/deepseek-v3.2',
        isActive: true,
      },
      'sk-nano-test',
    );
    assert.equal(res.secretId, 'secret-nano-1');
    assert.equal(res.secretKey, 'api_key_nanogpt');
    assert.deepEqual(res.models, [
      { id: 'deepseek/deepseek-v3.2', label: 'DeepSeek V3.2' },
      { id: 'jcartu/DeepSeek-V4.1-Flash-1017-abliterated-lossless-CSF' },
    ]);
  } finally {
    mock.restore();
  }
});
