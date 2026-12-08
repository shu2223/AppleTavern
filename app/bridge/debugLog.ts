export type DebugLogLevel = 'info' | 'warn' | 'error';

export interface DebugLogEntry {
  id: number;
  timestampMs: number;
  level: DebugLogLevel;
  target: string;
  message: string;
}

const MAX_BUFFER_ENTRIES = 500;
const MAX_MESSAGE_CHARS = 2000;

let nextEntryId = 1;
const logBuffer: DebugLogEntry[] = [];
let globalHandlersInstalled = false;

export function sanitizeDiagnosticText(raw: string): string {
  let text = String(raw ?? '');

  text = text.replace(
    /(https?:\/\/|socks5h?:\/\/|socks4:\/\/)[^/\s@]+@/gi,
    '$1',
  );
  text = text.replace(
    /([?&](?:key|api_key|apikey|token|access_token|secret|auth|password|passwd|sig|signature)=)[^&#\s]+/gi,
    '$1[redacted]',
  );
  text = text.replace(
    /\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]+/gi,
    '$1 [redacted]',
  );
  text = text.replace(
    /\b(x-api-key|x-goog-api-key|authorization|proxy-authorization)\s*:\s*[^\r\n,;'"\])]+/gi,
    '$1: [redacted]',
  );
  text = text.replace(
    /\b(?:sk-|AIza|gsk_|xai-|hf_|nvapi-|pplx-)[A-Za-z0-9._-]{12,}/g,
    '[redacted]',
  );

  if (text.length > MAX_MESSAGE_CHARS) {
    text = `${text.slice(0, MAX_MESSAGE_CHARS - 1)}…`;
  }
  return text;
}

export function recordDebugLog(
  level: DebugLogLevel,
  target: string,
  message: string,
): DebugLogEntry {
  const sanitizedMessage = sanitizeDiagnosticText(message);
  const sanitizedTarget = sanitizeDiagnosticText(target) || 'app';
  const entry: DebugLogEntry = {
    id: nextEntryId++,
    timestampMs: Date.now(),
    level,
    target: sanitizedTarget,
    message: sanitizedMessage,
  };

  logBuffer.push(entry);
  if (logBuffer.length > MAX_BUFFER_ENTRIES) {
    logBuffer.splice(0, logBuffer.length - MAX_BUFFER_ENTRIES);
  }

  if (level === 'error' || level === 'warn') {
    const tauriInvoke = (
      globalThis as {
        window?: {
          __TAURI__?: {
            core?: {
              invoke?: (cmd: string, args?: Record<string, unknown>) => Promise<unknown>;
            };
          };
        };
      }
    ).window?.__TAURI__?.core?.invoke;

    if (typeof tauriInvoke === 'function') {
      void tauriInvoke('devlog_append_frontend_logs', {
        entries: [
          {
            level: entry.level,
            target: entry.target,
            message: entry.message,
          },
        ],
      }).catch(() => {});
    }
  }

  return entry;
}

export function getDebugLogEntries(): DebugLogEntry[] {
  return logBuffer.map((item) => ({ ...item }));
}

export function clearDebugLogEntries(): void {
  logBuffer.length = 0;
  nextEntryId = 1;
}

export function installGlobalDebugLogHandlers(): void {
  if (globalHandlersInstalled || typeof window === 'undefined') return;
  globalHandlersInstalled = true;

  window.addEventListener('error', (event) => {
    const detail = event.error instanceof Error
      ? `${event.error.name}: ${event.error.message}`
      : event.message || 'Uncaught window error';
    const location = event.filename
      ? ` @ ${event.filename.split('/').pop() ?? ''}:${event.lineno ?? 0}`
      : '';
    recordDebugLog('error', 'window.error', `${detail}${location}`);
  });

  window.addEventListener('unhandledrejection', (event) => {
    const reason = event.reason;
    const message =
      reason instanceof Error
        ? `${reason.name}: ${reason.message}`
        : typeof reason === 'string'
          ? reason
          : 'Unhandled promise rejection';
    recordDebugLog('error', 'window.unhandledrejection', message);
  });
}
