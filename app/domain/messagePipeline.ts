import { substituteMacros } from './promptBuilder.ts';
import type { CharacterRegexScript } from './types.ts';

export type MessageDisplaySegment =
  | { kind: 'text'; text: string }
  | { kind: 'disclosure'; id: string; title: string; content: string };

export interface MessageDisplayResult {
  segments: MessageDisplaySegment[];
  plainText: string;
}

function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function compileScriptRegex(
  script: CharacterRegexScript,
  charName: string,
  userName: string,
): RegExp | null {
  let raw = script.findRegex;
  if (!raw) return null;

  if (script.substituteRegex === 1) {
    raw = substituteMacros(raw, charName, userName);
  } else if (script.substituteRegex === 2) {
    raw = raw
      .replace(/\{\{char\}\}|<BOT>/gi, escapeRegExp(charName || '角色'))
      .replace(/\{\{user\}\}|<USER>/gi, escapeRegExp(userName || '我'));
  }

  let pattern = raw;
  let flags = 'g';

  if (raw.startsWith('/') && raw.length >= 2) {
    const lastSlash = raw.lastIndexOf('/');
    if (lastSlash > 0) {
      const candidateFlags = raw.slice(lastSlash + 1);
      if (/^[dgimsuvy]*$/.test(candidateFlags)) {
        pattern = raw.slice(1, lastSlash);
        flags = candidateFlags.includes('g') ? candidateFlags : `${candidateFlags}g`;
      }
    }
  }

  try {
    return new RegExp(pattern, flags);
  } catch {
    return null;
  }
}

function isScriptEligibleForMessage(
  script: CharacterRegexScript,
  isUser: boolean,
  isSystem: boolean,
  depth: number,
  mode: 'display' | 'prompt',
  ignoreMaxDepth = false,
): boolean {
  if (script.disabled || isSystem) return false;

  if (mode === 'prompt') {
    if (!script.promptOnly && script.markdownOnly) return false;
  } else {
    if (script.promptOnly) return false;
  }

  const msgPlacement = isUser ? 1 : 2;
  if (script.placement.length > 0 && !script.placement.includes(msgPlacement)) {
    return false;
  }

  if (script.minDepth !== null && depth < script.minDepth) {
    return false;
  }
  if (!ignoreMaxDepth && script.maxDepth !== null && depth > script.maxDepth) {
    return false;
  }

  return true;
}

function applyTrimStrings(value: string, trimStrings: string[]): string {
  if (!trimStrings.length || !value) return value;
  let out = value;
  for (const t of trimStrings) {
    if (!t) continue;
    out = out.split(t).join('');
  }
  return out;
}

function formatReplacement(
  match: string,
  captures: string[],
  replaceTemplate: string,
  trimStrings: string[],
  charName: string,
  userName: string,
): string {
  const preparedTemplate = substituteMacros(replaceTemplate, charName, userName);
  const trimmedCaptures = captures.map((cap) => applyTrimStrings(cap ?? '', trimStrings));

  return preparedTemplate.replace(/\{\{match\}\}|\$([0-9]{1,2}|&)/gi, (token, groupToken) => {
    if (token.toLowerCase() === '{{match}}' || groupToken === '&') {
      return applyTrimStrings(match, trimStrings);
    }
    const idx = Number(groupToken);
    if (!Number.isFinite(idx)) return token;
    if (idx === 0) return applyTrimStrings(match, trimStrings);
    return trimmedCaptures[idx - 1] ?? '';
  });
}

function runRegexReplacement(
  input: string,
  regex: RegExp,
  replaceTemplate: string,
  trimStrings: string[],
  charName: string,
  userName: string,
): string {
  regex.lastIndex = 0;
  return input.replace(regex, (...args) => {
    const match = String(args[0] ?? '');
    const captureCount = Math.max(0, args.length - 3);
    const captures: string[] = [];
    for (let i = 1; i <= captureCount; i++) {
      captures.push(typeof args[i] === 'string' ? args[i] : '');
    }
    return formatReplacement(match, captures, replaceTemplate, trimStrings, charName, userName);
  });
}

function stripLeadingDecorativeSymbols(text: string): string {
  return text
    .replace(/^[\p{Extended_Pictographic}\p{Emoji_Presentation}\uFE0E\uFE0F\u200D\s]+/gu, '')
    .trim();
}

function decodeHtmlEntities(text: string): string {
  return text
    .replace(/&nbsp;/gi, ' ')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'");
}

function extractDisclosureTitle(replaceString: string, scriptName: string): string {
  const summaryMatch = replaceString.match(/<summary\b[^>]*>([\s\S]*?)<\/summary>/i);
  if (summaryMatch) {
    const withoutStyles = summaryMatch[1].replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, '');
    const stripped = decodeHtmlEntities(withoutStyles.replace(/<[^>]+>/g, ''))
      .replace(/\s+/g, ' ')
      .trim();
    const cleaned = stripLeadingDecorativeSymbols(stripped);
    if (cleaned) return cleaned;
  }

  const fromName = scriptName
    .replace(/[_\-\s]*(PC大字体|手机小字体|大字体|小字体|PC|手机)$/i, '')
    .trim();
  return fromName || '附加信息';
}

function extractCleanHtmlBody(renderedHtml: string): string {
  let out = renderedHtml
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, '')
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '')
    .replace(/<summary\b[^>]*>[\s\S]*?<\/summary>/gi, '')
    .replace(/<!--[\s\S]*?-->/g, '');

  out = out
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<hr\b[^>]*>/gi, '\n')
    .replace(/<\/(?:p|div|li|tr|h[1-6]|section|blockquote)>/gi, '\n')
    .replace(/<[^>]+>/g, '');

  out = decodeHtmlEntities(out)
    .replace(/\r\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  return out;
}

function extractPairedTagName(findRegex: string): string | null {
  const body =
    findRegex.startsWith('/') && findRegex.lastIndexOf('/') > 0
      ? findRegex.slice(1, findRegex.lastIndexOf('/'))
      : findRegex;
  const m = body.match(/<([a-zA-Z][a-zA-Z0-9_-]*)>[\s\S]*?<\\?\/\1>/);
  return m ? m[1] : null;
}

function isCollapsibleScript(script: CharacterRegexScript): boolean {
  return /<(?:details|summary|style|div|section|iframe)\b/i.test(script.replaceString);
}

export function applyPromptRegexScripts(params: {
  text: string;
  scripts?: CharacterRegexScript[];
  isUser: boolean;
  isSystem: boolean;
  depth: number;
  charName: string;
  userName: string;
}): string {
  const { text, scripts, isUser, isSystem, depth, charName, userName } = params;
  if (!text || !scripts?.length) return text;

  let out = text;
  for (const script of scripts) {
    if (!isScriptEligibleForMessage(script, isUser, isSystem, depth, 'prompt')) continue;
    const regex = compileScriptRegex(script, charName, userName);
    if (!regex) continue;
    out = runRegexReplacement(
      out,
      regex,
      script.replaceString,
      script.trimStrings,
      charName,
      userName,
    );
  }

  return out.replace(/\r\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
}

export function formatMessageForDisplay(params: {
  content: string;
  scripts?: CharacterRegexScript[];
  isUser: boolean;
  isSystem: boolean;
  depth: number;
  charName: string;
  userName: string;
  isStreaming?: boolean;
}): MessageDisplayResult {
  const {
    content,
    scripts = [],
    isUser,
    isSystem,
    depth,
    charName,
    userName,
    isStreaming = false,
  } = params;

  if (!content) {
    return { segments: [], plainText: '' };
  }

  let working = substituteMacros(content, charName, userName);
  const disclosures = new Map<string, { title: string; content: string }>();
  let sentinelSeq = 0;

  const makeSentinel = (title: string, body: string): string => {
    const token = `\uE000DISC_${sentinelSeq++}\uE001`;
    disclosures.set(token, { title, content: body });
    return token;
  };

  const applyCollapsibleMatch = (script: CharacterRegexScript, source: string): string => {
    const regex = compileScriptRegex(script, charName, userName);
    if (!regex) return source;
    const title = extractDisclosureTitle(script.replaceString, script.scriptName);
    regex.lastIndex = 0;
    return source.replace(regex, (...args) => {
      const match = String(args[0] ?? '');
      const captureCount = Math.max(0, args.length - 3);
      const captures: string[] = [];
      for (let i = 1; i <= captureCount; i++) {
        captures.push(typeof args[i] === 'string' ? args[i] : '');
      }
      const renderedHtml = formatReplacement(
        match,
        captures,
        script.replaceString,
        script.trimStrings,
        charName,
        userName,
      );
      const cleanBody = extractCleanHtmlBody(renderedHtml);
      if (!cleanBody) return '';
      return `\n${makeSentinel(title, cleanBody)}\n`;
    });
  };

  // Pass 1: run eligible display scripts in order
  for (const script of scripts) {
    if (!isScriptEligibleForMessage(script, isUser, isSystem, depth, 'display')) continue;

    if (script.replaceString.trim() === '') {
      const regex = compileScriptRegex(script, charName, userName);
      if (regex) {
        working = runRegexReplacement(working, regex, '', script.trimStrings, charName, userName);
      }
      if (isStreaming) {
        const tag = extractPairedTagName(script.findRegex);
        if (tag) {
          const openTail = new RegExp(`<${escapeRegExp(tag)}>[\\s\\S]*$`, 'i');
          working = working.replace(openTail, '');
        }
      }
      continue;
    }

    if (isCollapsibleScript(script)) {
      working = applyCollapsibleMatch(script, working);
      if (isStreaming) {
        const tag = extractPairedTagName(script.findRegex);
        if (tag) {
          const openTail = new RegExp(`<${escapeRegExp(tag)}>([\\s\\S]*)$`, 'i');
          const tailMatch = working.match(openTail);
          if (tailMatch) {
            const title = extractDisclosureTitle(script.replaceString, script.scriptName);
            const partialBody = tailMatch[1].replace(/<!--[\s\S]*?-->/g, '').trim();
            const replacement = partialBody
              ? `\n${makeSentinel(`${title}（生成中…）`, partialBody)}\n`
              : '';
            working = working.replace(openTail, replacement);
          }
        }
      }
      continue;
    }

    const regex = compileScriptRegex(script, charName, userName);
    if (regex) {
      working = runRegexReplacement(
        working,
        regex,
        script.replaceString,
        script.trimStrings,
        charName,
        userName,
      );
    }
  }

  // Pass 2: fallback for older messages past maxDepth so collapsible blocks don't leak raw tags
  for (const script of scripts) {
    if (!isCollapsibleScript(script)) continue;
    if (isScriptEligibleForMessage(script, isUser, isSystem, depth, 'display', false)) continue;
    if (!isScriptEligibleForMessage(script, isUser, isSystem, depth, 'display', true)) continue;
    working = applyCollapsibleMatch(script, working);
  }

  // Pass 3: generic <details> blocks, HTML comments, and invisible structural wrappers
  working = working.replace(/<details\b[^>]*>([\s\S]*?)<\/details>/gi, (_full, inner: string) => {
    const titleMatch = inner.match(/<summary\b[^>]*>([\s\S]*?)<\/summary>/i);
    const rawTitle = titleMatch
      ? stripLeadingDecorativeSymbols(
          decodeHtmlEntities(titleMatch[1].replace(/<[^>]+>/g, '')).trim(),
        )
      : '';
    const title = rawTitle || '展开详情';
    const body = extractCleanHtmlBody(inner);
    if (!body) return '';
    return `\n${makeSentinel(title, body)}\n`;
  });

  working = working
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<\/?(?:story_scene|opening|status_format)\b[^>]*>/gi, '');

  const parts = working.split(/(\uE000DISC_\d+\uE001)/g);
  const rawSegments: MessageDisplaySegment[] = [];

  for (const part of parts) {
    if (!part) continue;
    const disc = disclosures.get(part);
    if (disc) {
      rawSegments.push({
        kind: 'disclosure',
        id: part,
        title: disc.title,
        content: disc.content,
      });
      continue;
    }
    const normalized = part.replace(/\r\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
    if (normalized) {
      rawSegments.push({ kind: 'text', text: normalized });
    }
  }

  const textOnly = rawSegments
    .filter((s): s is Extract<MessageDisplaySegment, { kind: 'text' }> => s.kind === 'text')
    .map((s) => s.text)
    .join('\n\n')
    .trim();

  const plainText =
    textOnly ||
    rawSegments
      .filter(
        (s): s is Extract<MessageDisplaySegment, { kind: 'disclosure' }> =>
          s.kind === 'disclosure',
      )
      .map((s) => `${s.title}\n${s.content}`)
      .join('\n\n')
      .trim();

  return { segments: rawSegments, plainText };
}
