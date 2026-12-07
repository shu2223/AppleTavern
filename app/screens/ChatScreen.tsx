import { useEffect, useRef, useState } from 'react';
import { hostBridge } from '../bridge/hostBridge.ts';
import {
  AlertDialog,
  Avatar,
  ContextMenu,
  DetentSheet,
} from '../components/ApplePrimitives.tsx';
import { ChatControlSheet } from '../components/ChatControlSheet.tsx';
import {
  ArrowUpIcon,
  BranchIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  CopyIcon,
  PencilIcon,
  PhotoIcon,
  PlusIcon,
  RefreshIcon,
  StopIcon,
  TrashIcon,
  XMarkIcon,
} from '../components/Icons.tsx';
import {
  appendSwipeVersion,
  createMessageId,
  cycleMessageSwipe,
  deleteMessageById,
  editMessageContent,
  forkMessagesUpTo,
} from '../domain/chatSerializer.ts';
import { substituteMacros } from '../domain/promptBuilder.ts';
import type { ChatMessage, ChatSession } from '../domain/types.ts';
import { useApp } from '../state/AppContext.tsx';

export function ChatScreen() {
  const {
    activeChat,
    setActiveChat,
    closeChat,
    characters,
    personas,
    worldBooks,
    presets,
    connections,
    preferences,
    startNewChatWithCharacter,
    showToast,
  } = useApp();

  const session = activeChat!;
  const character =
    characters.find((c) => c.id === session.characterId) ?? {
      id: session.characterId,
      name: session.characterName,
      tagline: '',
      description: '',
      personality: '',
      scenario: '',
      firstMessage: '',
      alternateGreetings: [],
      systemPrompt: '',
      fav: false,
      linkedWorldBook: '',
      avatarUrl: '',
      dateLastChat: 0,
    };

  const [inputText, setInputText] = useState('');
  const [attachedImage, setAttachedImage] = useState<string | undefined>(undefined);
  const [streaming, setStreaming] = useState(false);
  const [controlOpen, setControlOpen] = useState(false);
  const [menuMsg, setMenuMsg] = useState<ChatMessage | null>(null);
  const [editingMsg, setEditingMsg] = useState<ChatMessage | null>(null);
  const [editDraft, setEditDraft] = useState('');
  const [pendingDeleteMsg, setPendingDeleteMsg] = useState<ChatMessage | null>(null);

  const scrollRef = useRef<HTMLDivElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const longPressTimer = useRef<number | null>(null);
  const swipeStartX = useRef<number | null>(null);
  const dragStartY = useRef<number | null>(null);

  const scrollToBottom = () => {
    window.requestAnimationFrame(() => {
      if (scrollRef.current) {
        scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
      }
    });
  };

  useEffect(() => {
    scrollToBottom();
  }, [session.fileName, session.messages.length]);

  const persistSession = async (next: ChatSession) => {
    setActiveChat(next);
    try {
      await hostBridge.saveChat(next);
    } catch (err) {
      showToast(err instanceof Error ? err.message : '保存对话失败', true);
    }
  };

  const resolveContextConfig = () => {
    const persona =
      personas.find((p) => p.name === session.personaName) ??
      personas.find((p) => p.id === preferences.activePersonaId) ??
      personas[0];
    const preset =
      presets.find((p) => p.name === (session.presetName || preferences.activePresetName)) ??
      presets[0];
    const activeWbNames = new Set(
      session.worldBooks.length > 0 ? session.worldBooks : preferences.enabledWorldBooks,
    );
    const activeWorldBooks = worldBooks.map((wb) => ({
      ...wb,
      enabled: activeWbNames.has(wb.name),
    }));
    const connection =
      connections.find((c) => c.id === preferences.activeConnectionId) ??
      connections.find((c) => c.isActive) ??
      connections[0];
    return { persona, preset, activeWorldBooks, connection };
  };

  const runAssistantGeneration = async (
    baseSession: ChatSession,
    targetAssistantMsgId: string,
    isAppendSwipe: boolean,
  ) => {
    const { persona, preset, activeWorldBooks, connection } = resolveContextConfig();
    setStreaming(true);

    try {
      const historyForModel = isAppendSwipe
        ? baseSession.messages.filter((m) => m.id !== targetAssistantMsgId)
        : baseSession.messages.slice(0, -1);

      const { fullText } = await hostBridge.streamReply({
        character,
        persona,
        preset,
        worldBooks: activeWorldBooks,
        messages: historyForModel,
        connection,
        onDelta: (partial) => {
          setActiveChat((prev) => {
            if (!prev) return prev;
            return {
              ...prev,
              messages: prev.messages.map((m) =>
                m.id === targetAssistantMsgId ? { ...m, content: partial } : m,
              ),
            };
          });
          scrollToBottom();
        },
      });

      const finalText = fullText.trim() || '（模型未返回内容）';
      const finalizedMessages = isAppendSwipe
        ? appendSwipeVersion(
            baseSession.messages.map((m) =>
              m.id === targetAssistantMsgId ? m : m,
            ),
            targetAssistantMsgId,
            finalText,
          )
        : baseSession.messages.map((m) =>
            m.id === targetAssistantMsgId
              ? { ...m, content: finalText, swipes: [finalText], swipeId: 0 }
              : m,
          );

      await persistSession({ ...baseSession, messages: finalizedMessages });
    } catch (err) {
      showToast(err instanceof Error ? err.message : '生成失败', true);
    } finally {
      setStreaming(false);
    }
  };

  const handleSend = async () => {
    if (streaming) {
      await hostBridge.cancelStream();
      setStreaming(false);
      return;
    }

    const trimmed = inputText.trim();
    if (!trimmed && !attachedImage) return;

    const { persona } = resolveContextConfig();
    const userMsg: ChatMessage = {
      id: createMessageId(),
      name: persona?.name || session.userName || '我',
      isUser: true,
      isSystem: false,
      sendDate: new Date().toISOString(),
      content: trimmed,
      swipes: [trimmed],
      swipeId: 0,
      imageDataUrl: attachedImage,
      extra: {},
    };

    const assistantMsgId = createMessageId();
    const assistantPlaceholder: ChatMessage = {
      id: assistantMsgId,
      name: character.name,
      isUser: false,
      isSystem: false,
      sendDate: new Date().toISOString(),
      content: '',
      swipes: [''],
      swipeId: 0,
      extra: {},
    };

    const updatedSession: ChatSession = {
      ...session,
      messages: [...session.messages, userMsg, assistantPlaceholder],
    };

    setInputText('');
    setAttachedImage(undefined);
    if (textareaRef.current) textareaRef.current.style.height = 'auto';
    await persistSession(updatedSession);
    scrollToBottom();
    await runAssistantGeneration(updatedSession, assistantMsgId, false);
  };

  const handleRegenerateFrom = async (msg: ChatMessage) => {
    if (streaming) return;
    const idx = session.messages.findIndex((m) => m.id === msg.id);
    if (idx === -1) return;

    if (!msg.isUser && idx === session.messages.length - 1) {
      await runAssistantGeneration(session, msg.id, true);
      return;
    }

    const truncated = msg.isUser
      ? session.messages.slice(0, idx + 1)
      : session.messages.slice(0, idx);
    const assistantMsgId = createMessageId();
    const placeholder: ChatMessage = {
      id: assistantMsgId,
      name: character.name,
      isUser: false,
      isSystem: false,
      sendDate: new Date().toISOString(),
      content: '',
      swipes: [''],
      swipeId: 0,
      extra: {},
    };
    const nextSession: ChatSession = {
      ...session,
      messages: [...truncated, placeholder],
    };
    await persistSession(nextSession);
    await runAssistantGeneration(nextSession, assistantMsgId, false);
  };

  const handleSwipe = async (msg: ChatMessage, direction: -1 | 1) => {
    if (streaming) return;
    const res = cycleMessageSwipe(session.messages, msg.id, direction);
    if (res.needsRegenerate) {
      await runAssistantGeneration(session, msg.id, true);
      return;
    }
    await persistSession({ ...session, messages: res.messages });
  };

  const handlePickImage = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') setAttachedImage(reader.result);
    };
    reader.readAsDataURL(file);
  };

  const personaName =
    session.personaName ||
    personas.find((p) => p.id === preferences.activePersonaId)?.name ||
    session.userName ||
    '我';

  return (
    <div className="chat-screen">
      {session.wallpaperUrl && (
        <div
          className="chat-wallpaper"
          style={{ backgroundImage: `url(${session.wallpaperUrl})` }}
        />
      )}

      {/* Floating Translucent Top Bar */}
      <header className="chat-topbar apple-glass">
        <div className="chat-topbar-inner">
          <button
            type="button"
            className="apple-btn-plain"
            onClick={closeChat}
            aria-label="返回"
          >
            <ChevronLeftIcon size={22} />
            <span>返回</span>
          </button>

          <button
            type="button"
            className="chat-topbar-center"
            onClick={() => setControlOpen(true)}
            aria-label="打开本场对话控制台"
          >
            <Avatar src={character.avatarUrl} name={character.name} size={34} />
            <div className="chat-topbar-title-wrap">
              <div className="chat-topbar-name">{character.name}</div>
              <div className="chat-topbar-status">
                {streaming ? '正在回复中…' : '轻点查看设定与分支'}
              </div>
            </div>
          </button>

          <button
            type="button"
            className="apple-icon-btn"
            aria-label="开启新对话"
            onClick={() => void startNewChatWithCharacter(character)}
          >
            <PlusIcon size={22} />
          </button>
        </div>
      </header>

      {/* Light-Bubble Message Stream */}
      <div
        ref={scrollRef}
        className="chat-messages-scroll"
        onTouchStart={(e) => {
          dragStartY.current = e.touches[0].clientY;
        }}
        onTouchMove={(e) => {
          if (dragStartY.current !== null && e.touches[0].clientY - dragStartY.current > 24) {
            textareaRef.current?.blur();
            dragStartY.current = null;
          }
        }}
      >
        {session.messages.map((msg, idx) => {
          const isLastAssistant = !msg.isUser && idx === session.messages.length - 1;
          const displayText = substituteMacros(msg.content, character.name, personaName);
          const totalSwipes = Math.max(1, msg.swipes.length);

          return (
            <div
              key={msg.id}
              className={`bubble-row ${msg.isUser ? 'user' : 'assistant'}`}
              onTouchStart={(e) => {
                if (isLastAssistant) swipeStartX.current = e.touches[0].clientX;
                longPressTimer.current = window.setTimeout(() => {
                  setMenuMsg(msg);
                  longPressTimer.current = null;
                }, 420);
              }}
              onTouchMove={(e) => {
                if (
                  longPressTimer.current &&
                  swipeStartX.current !== null &&
                  Math.abs(e.touches[0].clientX - swipeStartX.current) > 12
                ) {
                  window.clearTimeout(longPressTimer.current);
                  longPressTimer.current = null;
                }
              }}
              onTouchEnd={(e) => {
                if (longPressTimer.current) {
                  window.clearTimeout(longPressTimer.current);
                  longPressTimer.current = null;
                }
                if (isLastAssistant && swipeStartX.current !== null) {
                  const dx = e.changedTouches[0].clientX - swipeStartX.current;
                  swipeStartX.current = null;
                  if (dx > 52) void handleSwipe(msg, -1);
                  else if (dx < -52) void handleSwipe(msg, 1);
                }
              }}
              onContextMenu={(e) => {
                e.preventDefault();
                setMenuMsg(msg);
              }}
            >
              <div className="bubble">
                {msg.imageDataUrl && (
                  <img className="bubble-image" src={msg.imageDataUrl} alt="发送的图片" />
                )}
                {displayText ? (
                  displayText
                ) : streaming && isLastAssistant ? (
                  <span className="streaming-dots" aria-label="正在输入">
                    <span />
                    <span />
                    <span />
                  </span>
                ) : (
                  '…'
                )}
              </div>

              {isLastAssistant && !streaming && (
                <div className="bubble-swipe-bar">
                  <button
                    type="button"
                    className="swipe-mini-btn"
                    aria-label="上一版本"
                    disabled={msg.swipeId <= 0}
                    onClick={() => void handleSwipe(msg, -1)}
                  >
                    <ChevronLeftIcon size={14} />
                  </button>
                  <span className="tabular-nums">
                    第 {msg.swipeId + 1} / {totalSwipes} 版
                  </span>
                  <button
                    type="button"
                    className="swipe-mini-btn"
                    aria-label="下一版本或重抽"
                    onClick={() => void handleSwipe(msg, 1)}
                  >
                    {msg.swipeId + 1 >= totalSwipes ? (
                      <RefreshIcon size={13} />
                    ) : (
                      <ChevronRightIcon size={14} />
                    )}
                  </button>
                </div>
              )}
            </div>
          );
        })}
      </div>

      {/* Bottom Floating Input Capsule */}
      <div className="chat-composer-wrap apple-glass">
        {attachedImage && (
          <div className="chat-attachment-strip">
            <div className="chat-attachment-thumb">
              <img src={attachedImage} alt="待发送图片" />
              <button
                type="button"
                className="chat-attachment-remove"
                aria-label="移除图片"
                onClick={() => setAttachedImage(undefined)}
              >
                <XMarkIcon size={12} />
              </button>
            </div>
          </div>
        )}
        <div className="chat-composer-bar">
          <label className="chat-attach-btn" aria-label="添加图片">
            <PhotoIcon size={19} />
            <input
              type="file"
              accept="image/*"
              style={{ display: 'none' }}
              onChange={handlePickImage}
            />
          </label>

          <div className="chat-input-capsule">
            <textarea
              ref={textareaRef}
              rows={1}
              className="chat-textarea"
              value={inputText}
              placeholder={`发给 ${character.name}…`}
              onChange={(e) => {
                setInputText(e.target.value);
                e.target.style.height = 'auto';
                e.target.style.height = `${Math.min(120, e.target.scrollHeight)}px`;
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  void handleSend();
                }
              }}
            />
          </div>

          <button
            type="button"
            className={`chat-send-btn ${streaming ? 'stop' : ''}`}
            aria-label={streaming ? '停止生成' : '发送消息'}
            disabled={!streaming && !inputText.trim() && !attachedImage}
            onClick={() => void handleSend()}
          >
            {streaming ? <StopIcon size={16} /> : <ArrowUpIcon size={18} />}
          </button>
        </div>
      </div>

      {/* Long-Press Bubble Context Menu */}
      <ContextMenu
        open={Boolean(menuMsg)}
        onClose={() => setMenuMsg(null)}
        items={
          menuMsg
            ? [
                {
                  label: '复制全文',
                  icon: <CopyIcon size={17} />,
                  onSelect: () => {
                    void navigator.clipboard?.writeText(menuMsg.content);
                    showToast('已复制全文');
                  },
                },
                {
                  label: '微调文字',
                  icon: <PencilIcon size={17} />,
                  onSelect: () => {
                    setEditingMsg(menuMsg);
                    setEditDraft(menuMsg.content);
                  },
                },
                {
                  label: '从这里重新生成',
                  icon: <RefreshIcon size={17} />,
                  onSelect: () => void handleRegenerateFrom(menuMsg),
                },
                {
                  label: '从这里分叉出新对话',
                  icon: <BranchIcon size={17} />,
                  onSelect: () => {
                    const forked = forkMessagesUpTo(session.messages, menuMsg.id);
                    void startNewChatWithCharacter(character).then(async () => {
                      const latest = await hostBridge.getCharacterChats(character.id);
                      const newest = latest[0];
                      if (newest) {
                        await persistSession({ ...newest, messages: forked });
                        showToast('已分叉出新对话');
                      }
                    });
                  },
                },
                {
                  label: '删除这条消息',
                  icon: <TrashIcon size={17} />,
                  destructive: true,
                  dividerBefore: true,
                  onSelect: () => setPendingDeleteMsg(menuMsg),
                },
              ]
            : []
        }
      />

      {/* Edit Message Sheet */}
      <DetentSheet
        open={Boolean(editingMsg)}
        title="微调消息文字"
        size="medium"
        onClose={() => setEditingMsg(null)}
        trailing={
          <button
            type="button"
            className="apple-btn-plain"
            style={{ fontWeight: 600 }}
            onClick={() => {
              if (editingMsg) {
                const next = editMessageContent(session.messages, editingMsg.id, editDraft);
                void persistSession({ ...session, messages: next });
                showToast('已更新消息');
              }
              setEditingMsg(null);
            }}
          >
            保存
          </button>
        }
      >
        <div className="inset-section">
          <div className="inset-group">
            <div className="inset-row static">
              <textarea
                className="apple-field-textarea"
                style={{ minHeight: 180 }}
                value={editDraft}
                onChange={(e) => setEditDraft(e.target.value)}
              />
            </div>
          </div>
        </div>
      </DetentSheet>

      {/* Delete Bubble Alert */}
      <AlertDialog
        open={Boolean(pendingDeleteMsg)}
        title="删除这条消息？"
        message="删除后该条消息将从本场对话中移除。"
        confirmLabel="删除"
        destructive
        onCancel={() => setPendingDeleteMsg(null)}
        onConfirm={() => {
          if (pendingDeleteMsg) {
            const next = deleteMessageById(session.messages, pendingDeleteMsg.id);
            void persistSession({ ...session, messages: next });
          }
          setPendingDeleteMsg(null);
        }}
      />

      {/* Chat Control Sheet */}
      <ChatControlSheet
        open={controlOpen}
        session={session}
        character={character}
        onClose={() => setControlOpen(false)}
        onUpdateSession={persistSession}
        onSwitchBranch={(branch) => setActiveChat(branch)}
        onNewBranch={() => void startNewChatWithCharacter(character)}
      />
    </div>
  );
}
