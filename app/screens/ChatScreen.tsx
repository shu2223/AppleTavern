import { useEffect, useRef, useState } from 'react';
import { formatHostError, hostBridge } from '../bridge/hostBridge.ts';
import { AppleDisclosureCard } from '../components/AppleDisclosureCard.tsx';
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
import { formatMessageForDisplay } from '../domain/messagePipeline.ts';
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
    refreshAll,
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
      mesExample: '',
      systemPrompt: '',
      postHistoryInstructions: '',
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
  const [pendingRegenMsg, setPendingRegenMsg] = useState<ChatMessage | null>(null);

  const scrollRef = useRef<HTMLDivElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const longPressTimer = useRef<number | null>(null);
  const swipeStartX = useRef<number | null>(null);
  const touchOriginRef = useRef<{ x: number; y: number } | null>(null);
  const dragStartY = useRef<number | null>(null);
  const isNearBottomRef = useRef(true);
  const generationIdRef = useRef(0);
  const streamingRef = useRef(false);
  const stoppingRef = useRef(false);
  const mountedRef = useRef(true);

  const scrollToBottom = () => {
    window.requestAnimationFrame(() => {
      if (scrollRef.current) {
        scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
      }
    });
  };

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      generationIdRef.current += 1;
      if (longPressTimer.current) {
        window.clearTimeout(longPressTimer.current);
        longPressTimer.current = null;
      }
      if (streamingRef.current) {
        void hostBridge.cancelStream();
      }
    };
  }, []);

  useEffect(() => {
    isNearBottomRef.current = true;
    scrollToBottom();
  }, [session.characterId, session.fileName]);

  useEffect(() => {
    if (isNearBottomRef.current) {
      scrollToBottom();
    }
  }, [session.messages.length]);

  const cancelActiveStreamIfRunning = async () => {
    if (!streamingRef.current) return;
    generationIdRef.current += 1;
    streamingRef.current = false;
    stoppingRef.current = false;
    setStreaming(false);
    await hostBridge.cancelStream();
  };

  const persistSession = async (next: ChatSession) => {
    if (mountedRef.current) {
      setActiveChat(next);
    }
    try {
      await hostBridge.saveChat(next);
    } catch (err) {
      if (mountedRef.current) {
        showToast(formatHostError(err, '保存对话失败'), true);
      }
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
      session.worldBooks ?? [
        ...preferences.enabledWorldBooks,
        ...(character.linkedWorldBook ? [character.linkedWorldBook] : []),
      ],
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
    const genId = ++generationIdRef.current;
    streamingRef.current = true;
    stoppingRef.current = false;
    setStreaming(true);

    if (isAppendSwipe) {
      setActiveChat((prev) => {
        if (
          !prev ||
          prev.characterId !== baseSession.characterId ||
          prev.fileName !== baseSession.fileName
        ) {
          return prev;
        }
        return {
          ...prev,
          messages: prev.messages.map((m) =>
            m.id === targetAssistantMsgId ? { ...m, content: '' } : m,
          ),
        };
      });
    }

    try {
      const historyForModel = isAppendSwipe
        ? baseSession.messages.filter((m) => m.id !== targetAssistantMsgId)
        : baseSession.messages.slice(0, -1);

      const { fullText, cancelled } = await hostBridge.streamReply({
        character,
        persona,
        preset,
        worldBooks: activeWorldBooks,
        messages: historyForModel,
        connection,
        onDelta: (partial) => {
          if (!mountedRef.current || genId !== generationIdRef.current) return;
          setActiveChat((prev) => {
            if (
              !prev ||
              prev.characterId !== baseSession.characterId ||
              prev.fileName !== baseSession.fileName
            ) {
              return prev;
            }
            return {
              ...prev,
              messages: prev.messages.map((m) =>
                m.id === targetAssistantMsgId ? { ...m, content: partial } : m,
              ),
            };
          });
          if (isNearBottomRef.current) {
            scrollToBottom();
          }
        },
      });

      if (!mountedRef.current || genId !== generationIdRef.current) return;

      const trimmed = fullText.trim();
      if (cancelled && !trimmed) {
        if (isAppendSwipe) {
          setActiveChat(baseSession);
        } else {
          const cleaned = baseSession.messages.filter((m) => m.id !== targetAssistantMsgId);
          await persistSession({ ...baseSession, messages: cleaned });
        }
        return;
      }

      const finalText = trimmed || '（模型未返回内容）';
      const finalizedMessages = isAppendSwipe
        ? appendSwipeVersion(
            baseSession.messages,
            targetAssistantMsgId,
            finalText,
          )
        : baseSession.messages.map((m) =>
            m.id === targetAssistantMsgId
              ? { ...m, content: finalText, swipes: [finalText], swipeId: 0 }
              : m,
          );

      await persistSession({ ...baseSession, messages: finalizedMessages });
      if (typeof document !== 'undefined' && document.hidden && preferences.notifyOnBackgroundDone) {
        const notifyText = formatMessageForDisplay({
          content: finalText,
          scripts: character.regexScripts,
          isUser: false,
          isSystem: false,
          depth: 0,
          charName: character.name,
          userName: persona?.name || session.userName || '我',
        }).plainText;
        void hostBridge.showSystemNotification(
          character.name,
          (notifyText || finalText).slice(0, 80),
        );
      }
    } catch (err) {
      if (!mountedRef.current || genId !== generationIdRef.current) return;
      if (isAppendSwipe) {
        setActiveChat(baseSession);
      } else {
        const cleaned = baseSession.messages.filter((m) => m.id !== targetAssistantMsgId);
        await persistSession({ ...baseSession, messages: cleaned });
      }
      showToast(formatHostError(err, '生成失败'), true);
    } finally {
      if (genId === generationIdRef.current) {
        streamingRef.current = false;
        stoppingRef.current = false;
        if (mountedRef.current) {
          setStreaming(false);
        }
      }
    }
  };

  const handleSend = async () => {
    if (streamingRef.current) {
      if (stoppingRef.current) return;
      stoppingRef.current = true;
      await hostBridge.cancelStream();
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
    isNearBottomRef.current = true;
    if (textareaRef.current) textareaRef.current.style.height = 'auto';
    await persistSession(updatedSession);
    scrollToBottom();
    await runAssistantGeneration(updatedSession, assistantMsgId, false);
  };

  const executeRegenerateFrom = async (msg: ChatMessage) => {
    if (streamingRef.current) return;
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
    isNearBottomRef.current = true;
    await persistSession(nextSession);
    await runAssistantGeneration(nextSession, assistantMsgId, false);
  };

  const requestRegenerateFrom = async (msg: ChatMessage) => {
    if (streamingRef.current) return;
    const idx = session.messages.findIndex((m) => m.id === msg.id);
    if (idx === -1) return;
    if (!msg.isUser && idx === 0) {
      showToast('开场白无法直接重新生成，请先发送一条消息', true);
      return;
    }
    if (idx < session.messages.length - 1) {
      setPendingRegenMsg(msg);
      return;
    }
    await executeRegenerateFrom(msg);
  };

  const handleSwipe = async (msg: ChatMessage, direction: -1 | 1) => {
    if (streamingRef.current) return;
    const res = cycleMessageSwipe(session.messages, msg.id, direction);
    if (res.needsRegenerate) {
      await runAssistantGeneration(session, msg.id, true);
      return;
    }
    await persistSession({ ...session, messages: res.messages });
  };

  const handlePickImage = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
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
            onClick={() => {
              void cancelActiveStreamIfRunning().then(() => closeChat());
            }}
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
            onClick={() => {
              void cancelActiveStreamIfRunning().then(() =>
                startNewChatWithCharacter(character),
              );
            }}
          >
            <PlusIcon size={22} />
          </button>
        </div>
      </header>

      {/* Light-Bubble Message Stream */}
      <div
        ref={scrollRef}
        className="chat-messages-scroll"
        onScroll={(e) => {
          const el = e.currentTarget;
          isNearBottomRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 72;
        }}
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
          const depth = session.messages.length - 1 - idx;
          const isMsgStreaming = streaming && isLastAssistant;
          const display = formatMessageForDisplay({
            content: msg.content,
            scripts: character.regexScripts,
            isUser: msg.isUser,
            isSystem: msg.isSystem,
            depth,
            charName: character.name,
            userName: personaName,
            isStreaming: isMsgStreaming,
          });
          const totalSwipes = Math.max(1, msg.swipes.length);

          return (
            <div
              key={msg.id}
              className={`bubble-row ${msg.isUser ? 'user' : 'assistant'}`}
              onTouchStart={(e) => {
                if (streamingRef.current) return;
                const touch = e.touches[0];
                touchOriginRef.current = { x: touch.clientX, y: touch.clientY };
                if (isLastAssistant) swipeStartX.current = touch.clientX;
                if (longPressTimer.current) {
                  window.clearTimeout(longPressTimer.current);
                }
                longPressTimer.current = window.setTimeout(() => {
                  setMenuMsg(msg);
                  longPressTimer.current = null;
                }, 420);
              }}
              onTouchMove={(e) => {
                if (!touchOriginRef.current) return;
                const touch = e.touches[0];
                const dx = touch.clientX - touchOriginRef.current.x;
                const dy = touch.clientY - touchOriginRef.current.y;
                if (longPressTimer.current && (Math.abs(dx) > 10 || Math.abs(dy) > 10)) {
                  window.clearTimeout(longPressTimer.current);
                  longPressTimer.current = null;
                }
              }}
              onTouchEnd={(e) => {
                if (longPressTimer.current) {
                  window.clearTimeout(longPressTimer.current);
                  longPressTimer.current = null;
                }
                const origin = touchOriginRef.current;
                touchOriginRef.current = null;
                if (isLastAssistant && !streamingRef.current && swipeStartX.current !== null) {
                  const touch = e.changedTouches[0];
                  const dx = touch.clientX - swipeStartX.current;
                  const dy = origin ? touch.clientY - origin.y : 0;
                  swipeStartX.current = null;
                  if (Math.abs(dx) > 52 && Math.abs(dx) > Math.abs(dy) * 1.5) {
                    if (dx > 0) void handleSwipe(msg, -1);
                    else void handleSwipe(msg, 1);
                  }
                } else {
                  swipeStartX.current = null;
                }
              }}
              onTouchCancel={() => {
                if (longPressTimer.current) {
                  window.clearTimeout(longPressTimer.current);
                  longPressTimer.current = null;
                }
                swipeStartX.current = null;
                touchOriginRef.current = null;
              }}
              onContextMenu={(e) => {
                e.preventDefault();
                if (!streamingRef.current) {
                  setMenuMsg(msg);
                }
              }}
            >
              <div className="bubble">
                {msg.imageDataUrl && (
                  <img className="bubble-image" src={msg.imageDataUrl} alt="发送的图片" />
                )}
                {display.segments.length > 0 ? (
                  display.segments.map((seg, segIdx) =>
                    seg.kind === 'disclosure' ? (
                      <AppleDisclosureCard
                        key={seg.id}
                        title={seg.title}
                        content={seg.content}
                      />
                    ) : (
                      <div key={`t-${segIdx}`} className="bubble-text-segment">
                        {seg.text}
                      </div>
                    ),
                  )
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
                    const menuIdx = session.messages.findIndex((m) => m.id === menuMsg.id);
                    const menuDepth =
                      menuIdx >= 0 ? session.messages.length - 1 - menuIdx : 0;
                    const renderedText = formatMessageForDisplay({
                      content: menuMsg.content,
                      scripts: character.regexScripts,
                      isUser: menuMsg.isUser,
                      isSystem: menuMsg.isSystem,
                      depth: menuDepth,
                      charName: character.name,
                      userName: personaName,
                    }).plainText;
                    void hostBridge
                      .copyText(renderedText)
                      .then(() => showToast('已复制全文'))
                      .catch((err) => showToast(formatHostError(err, '复制失败'), true));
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
                  onSelect: () => void requestRegenerateFrom(menuMsg),
                },
                {
                  label: '从这里分叉出新对话',
                  icon: <BranchIcon size={17} />,
                  onSelect: () => {
                    if (streamingRef.current) return;
                    const forked = forkMessagesUpTo(session.messages, menuMsg.id);
                    void startNewChatWithCharacter(character).then(async (newest) => {
                      if (newest) {
                        await persistSession({
                          ...newest,
                          messages: forked,
                          personaName: session.personaName,
                          userName: session.userName,
                          worldBooks: session.worldBooks,
                          presetName: session.presetName,
                          wallpaperUrl: session.wallpaperUrl,
                        });
                        await refreshAll();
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

      {/* Regenerate Earlier Turn Alert */}
      <AlertDialog
        open={Boolean(pendingRegenMsg)}
        title="从这里重新生成？"
        message="该条消息之后的后续对话将被移除，并重新生成回复。"
        confirmLabel="重新生成"
        destructive
        onCancel={() => setPendingRegenMsg(null)}
        onConfirm={() => {
          const target = pendingRegenMsg;
          setPendingRegenMsg(null);
          if (target) {
            void executeRegenerateFrom(target);
          }
        }}
      />

      {/* Chat Control Sheet */}
      <ChatControlSheet
        open={controlOpen}
        session={session}
        character={character}
        onClose={() => setControlOpen(false)}
        onUpdateSession={persistSession}
        onSwitchBranch={(branch) => {
          void cancelActiveStreamIfRunning().then(() => setActiveChat(branch));
        }}
        onNewBranch={() => {
          void cancelActiveStreamIfRunning().then(() =>
            startNewChatWithCharacter(character),
          );
        }}
      />
    </div>
  );
}
