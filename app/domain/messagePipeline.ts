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

const AUXILIARY_DISCLOSURE_TITLES: Record<string, string> = {
  timeline_engine: '时间线引擎',
  character_status: '当前互动角色',
  status: '当前状态',
  status_bar: '状态栏',
  state: '当前状态',
  choice_panel: '行动选项',
  choices: '行动选项',
  options: '行动选项',
  action_choices: '行动选项',
  ink_scroll_summary: '剧情摘要',
  summary: '剧情摘要',
  chapter_summary: '本回摘要',
  scene_summary: '场景摘要',
  recap: '前情回顾',
  memory: '记忆备忘',
  memory_bank: '记忆备忘',
  relationship: '关系状态',
  affection: '好感状态',
  favorability: '好感状态',
  inventory: '随身物品',
  items: '随身物品',
  quest: '当前事项',
  quests: '当前事项',
  objective: '当前目标',
  world_state: '世界状态',
  scene_info: '场景信息',
  environment: '当前环境',
};

const AUXILIARY_HIDDEN_TAG_SET = new Set([
  'canon_interceptor',
  'appearance_check',
  'combat_driver',
  'rule_力量基准',
  'user_persona_lock',
  'name_lock',
  'thinking',
  'think',
  'thought',
  'reasoning',
  'scratchpad',
  'inner_monologue',
  'cot',
  'plan',
  'reflection',
  'sanity_check',
  'lore_check',
  'content_check',
  'logic_check',
  'format_check',
  'style_check',
  'disclaimer',
  'ooc_note',
]);

const STANDARD_HTML_TAGS = new Set([
  'p',
  'div',
  'span',
  'br',
  'hr',
  'strong',
  'b',
  'em',
  'i',
  'u',
  's',
  'del',
  'ins',
  'code',
  'pre',
  'blockquote',
  'ul',
  'ol',
  'li',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'a',
  'img',
  'table',
  'thead',
  'tbody',
  'tfoot',
  'tr',
  'th',
  'td',
  'details',
  'summary',
  'style',
  'script',
  'ruby',
  'rt',
  'rp',
  'sub',
  'sup',
  'small',
  'mark',
  'font',
  'center',
  'q',
  'cite',
  'kbd',
  'var',
  'abbr',
  'time',
  'article',
  'section',
  'header',
  'footer',
  'aside',
  'main',
  'nav',
  'figure',
  'figcaption',
  'video',
  'audio',
  'source',
  'svg',
  'path',
]);

const STORY_WRAPPER_TAGS_RE =
  /<\/?(?:story_scene|opening|status_format|narrative|story|main_text|body_text|story_text|bot|user|char)\b[^>]*>/gi;

const TRAILING_PANEL_TAG_RE =
  /(?:_panel|_summary|_status|_engine|_card|_box|_bar|_hud|_info|_menu|_log|_notice|_scroll|_tracker|_state)$/i;

function isHiddenAuxiliaryTag(tag: string): boolean {
  const lower = tag.toLowerCase();
  if (AUXILIARY_HIDDEN_TAG_SET.has(lower)) return true;
  return /^(?:rule_|.*_(?:interceptor|check|driver|lock|cot|reasoning))$/i.test(lower);
}

function resolveAuxiliaryTitle(tag: string): string {
  const lower = tag.toLowerCase();
  const mapped = AUXILIARY_DISCLOSURE_TITLES[lower];
  if (mapped) return mapped;
  if (/(?:_panel|_card|_box|_hud)$/i.test(lower)) return '辅助面板';
  if (/(?:_summary|_recap|_scroll)$/i.test(lower)) return '剧情摘要';
  if (/(?:_status|_state)$/i.test(lower)) return '当前状态';
  if (/(?:_choice|_choices|_option|_options)$/i.test(lower)) return '行动选项';
  if (/_memory$/i.test(lower)) return '记忆备忘';
  if (/_info$/i.test(lower)) return '附加信息';
  if (/[\u4e00-\u9fff]/.test(tag)) return tag;
  return '附加面板';
}

function formatAuxiliaryBlock(
  baseTitle: string,
  rawInner: string,
  isStreamingSuffix = false,
): { title: string; content: string } | null {
  const clean = extractCleanHtmlBody(rawInner);
  if (!clean) return null;

  let subtitle = '';
  const formattedLines: string[] = [];

  for (const rawLine of clean.split('\n')) {
    const line = rawLine.trim();
    if (!line) {
      if (formattedLines.length > 0 && formattedLines[formattedLines.length - 1] !== '') {
        formattedLines.push('');
      }
      continue;
    }

    const headerMatch = line.match(
      /^\[(?:header|title|标题|卷名|幕名|章节)\|([^\]]+)\]$/i,
    );
    if (headerMatch) {
      const candidate = headerMatch[1].trim();
      if (candidate && !subtitle) {
        subtitle = candidate;
      }
      continue;
    }

    const optionMatch = line.match(
      /^\[(?:option|opt|选项)\s*(\d+)\|([^|\]]+)(?:\|([^\]]+))?\]$/i,
    );
    if (optionMatch) {
      const idx = optionMatch[1];
      const label = optionMatch[2].trim();
      const desc = (optionMatch[3] ?? '').trim();
      formattedLines.push(desc ? `${idx}. ${label}：${desc}` : `${idx}. ${label}`);
      continue;
    }

    const kvMatch = line.match(/^\[([^|\]]{1,24})\|([^\]]+)\]$/);
    if (kvMatch) {
      const key = kvMatch[1].trim();
      const val = kvMatch[2]
        .split('|')
        .map((part) => part.trim())
        .filter(Boolean)
        .join(' · ');
      formattedLines.push(val ? `${key}：${val}` : key);
      continue;
    }

    formattedLines.push(line);
  }

  while (formattedLines.length > 0 && formattedLines[formattedLines.length - 1] === '') {
    formattedLines.pop();
  }

  const content = formattedLines.join('\n').trim();
  if (!content) return null;

  const bareContent = content.replace(/^[【\[（(《「\s]+|[】\]）)》」\s]+$/g, '').trim();
  if (bareContent === baseTitle && !subtitle) {
    return null;
  }

  const titleBase = subtitle ? `${baseTitle} · ${subtitle}` : baseTitle;
  return {
    title: isStreamingSuffix ? `${titleBase}（生成中…）` : titleBase,
    content,
  };
}

function stripTagTrailingOpen(source: string, tag: string): string {
  const openTail = new RegExp(`<${escapeRegExp(tag)}(?:\\s[^>]*)?>[\\s\\S]*$`, 'i');
  return source.replace(openTail, '');
}

function foldTagTrailingOpen(
  source: string,
  tag: string,
  baseTitle: string,
  isStreaming: boolean,
  makeSentinel: (title: string, body: string) => string,
): string {
  const openTail = new RegExp(`<${escapeRegExp(tag)}(?:\\s[^>]*)?>([\\s\\S]*)$`, 'i');
  const tailMatch = source.match(openTail);
  if (!tailMatch) return source;
  const formatted = formatAuxiliaryBlock(baseTitle, tailMatch[1], isStreaming);
  const replacement = formatted ? `\n${makeSentinel(formatted.title, formatted.content)}\n` : '';
  return source.replace(openTail, replacement);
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
      const tag = extractPairedTagName(script.findRegex);
      if (tag) {
        working = stripTagTrailingOpen(working, tag);
      }
      continue;
    }

    if (isCollapsibleScript(script)) {
      working = applyCollapsibleMatch(script, working);
      const tag = extractPairedTagName(script.findRegex);
      if (tag) {
        const title = extractDisclosureTitle(script.replaceString, script.scriptName);
        working = foldTagTrailingOpen(working, tag, title, isStreaming, makeSentinel);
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
    const tag = extractPairedTagName(script.findRegex);
    if (tag) {
      const title = extractDisclosureTitle(script.replaceString, script.scriptName);
      working = foldTagTrailingOpen(working, tag, title, isStreaming, makeSentinel);
    }
  }

  // Pass 3: unwrap outer containers, strip comments, and fold/hide all auxiliary XML blocks
  working = working
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<!--[\s\S]*$/g, '')
    .replace(STORY_WRAPPER_TAGS_RE, '');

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

  if (!isUser && !isSystem) {
    const pairedCustomTagRe =
      /<([a-zA-Z_\u4e00-\u9fff][a-zA-Z0-9_\u4e00-\u9fff-]{1,48})(?:\s[^>]*)?>([\s\S]*?)<\/\1>\s*/gi;

    for (let pass = 0; pass < 3; pass++) {
      let replaced = false;
      working = working.replace(pairedCustomTagRe, (full, tag: string, inner: string) => {
        const lower = tag.toLowerCase();
        if (STANDARD_HTML_TAGS.has(lower)) {
          return full;
        }
        replaced = true;
        if (isHiddenAuxiliaryTag(tag)) {
          return '';
        }
        const baseTitle = resolveAuxiliaryTitle(tag);
        const formatted = formatAuxiliaryBlock(baseTitle, inner);
        if (!formatted) return '';
        return `\n${makeSentinel(formatted.title, formatted.content)}\n`;
      });
      if (!replaced) break;
    }

    const openTags = Array.from(
      working.matchAll(
        /<([a-zA-Z_\u4e00-\u9fff][a-zA-Z0-9_\u4e00-\u9fff-]{1,48})(?:\s[^>]*)?>/g,
      ),
    );
    for (let i = openTags.length - 1; i >= 0; i--) {
      const m = openTags[i];
      const tag = m[1];
      const lower = tag.toLowerCase();
      if (STANDARD_HTML_TAGS.has(lower)) continue;
      if (isHiddenAuxiliaryTag(tag)) {
        working = stripTagTrailingOpen(working, tag);
        break;
      }
      if (AUXILIARY_DISCLOSURE_TITLES[lower] || TRAILING_PANEL_TAG_RE.test(lower)) {
        working = foldTagTrailingOpen(
          working,
          tag,
          resolveAuxiliaryTitle(tag),
          isStreaming,
          makeSentinel,
        );
        break;
      }
    }
  }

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
