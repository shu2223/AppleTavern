import assert from 'node:assert/strict';
import test from 'node:test';
import {
  clearDebugLogEntries,
  getDebugLogEntries,
  recordDebugLog,
  sanitizeDiagnosticText,
} from './debugLog.ts';
import { hostBridge } from './hostBridge.ts';

function withMockTauri(
  handler: (cmd: string, args: unknown) => Promise<unknown> | unknown,
) {
  const calls: Array<{ cmd: string; args: unknown }> = [];
  const prevWindow = (globalThis as { window?: unknown }).window;
  (globalThis as { window: unknown }).window = {
    __TAURI__: {
      core: {
        invoke: async (cmd: string, args?: unknown) => {
          calls.push({ cmd, args });
          return handler(cmd, args);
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

test('sanitizeDiagnosticText redacts bearer tokens, api keys, URL userinfo and query secrets', () => {
  const raw =
    'Authorization: Bearer sk-1234567890abcdef1234 ' +
    'https://user:pass@relay.example.com/v1beta/models/gemini:generate?key=AIzaSySecretKey123456789012345&alt=sse ' +
    'x-api-key: gsk_abcdef1234567890abcd';

  const clean = sanitizeDiagnosticText(raw);
  assert.ok(!clean.includes('sk-1234567890abcdef1234'));
  assert.ok(!clean.includes('user:pass@'));
  assert.ok(!clean.includes('AIzaSySecretKey123456789012345'));
  assert.ok(!clean.includes('gsk_abcdef1234567890abcd'));
  assert.ok(clean.includes('https://relay.example.com/v1beta/models/gemini:generate?key=[redacted]&alt=sse'));
});

test('failed hostBridge call records sanitized error without leaking args and exportDebugLog invokes devlog_export_bundle', async () => {
  clearDebugLogEntries();
  const mock = withMockTauri((cmd, args) => {
    if (cmd === 'write_secret') {
      throw new Error('save failed with Bearer sk-secret99999999999999');
    }
    if (cmd === 'devlog_append_frontend_logs') {
      return null;
    }
    if (cmd === 'devlog_export_bundle') {
      const rec = args as { frontendEntries?: Array<{ target?: string; message?: string }> };
      assert.ok(Array.isArray(rec.frontendEntries));
      assert.ok(rec.frontendEntries.length >= 1);
      return { delivered: true };
    }
    return null;
  });

  try {
    await assert.rejects(
      () =>
        hostBridge.testConnection(
          {
            id: 'conn-1',
            name: '主力',
            source: 'openai',
            model: 'gpt-4o-mini',
            isActive: true,
          },
          'sk-plaintextkey12345678901234',
        ),
      /save failed/,
    );

    const entries = getDebugLogEntries();
    assert.ok(entries.some((e) => e.target === 'ipc.invoke' && e.message.includes('write_secret failed')));
    assert.ok(
      entries.every((e) => !e.message.includes('sk-plaintextkey12345678901234') && !e.message.includes('sk-secret99999999999999')),
    );

    recordDebugLog('error', 'ui.toast', '连接异常 401');
    const delivered = await hostBridge.exportDebugLog();
    assert.equal(delivered, true);

    const exportCall = mock.calls.find((c) => c.cmd === 'devlog_export_bundle');
    assert.ok(exportCall);
    const forwardedCall = mock.calls.find((c) => c.cmd === 'devlog_append_frontend_logs');
    assert.ok(forwardedCall);
  } finally {
    mock.restore();
    clearDebugLogEntries();
  }
});
