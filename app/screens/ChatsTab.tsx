import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertDialog,
  Avatar,
  DetentSheet,
  LargeTitleHeader,
} from '../components/ApplePrimitives.tsx';
import { ChatBubbleIcon, PinIcon, PlusIcon, SparklesIcon, TrashIcon } from '../components/Icons.tsx';
import { formatTimeShort } from '../domain/chatSerializer.ts';
import { formatMessageForDisplay } from '../domain/messagePipeline.ts';
import type { ChatSummary } from '../domain/types.ts';
import { useApp } from '../state/AppContext.tsx';

function SwipeableChatRow({
  item,
  previewText,
  isOpen,
  hasAnyOpenSwipe,
  onOpenChange,
  onCloseAllSwipes,
  onOpen,
  onTogglePin,
  onDelete,
}: {
  item: ChatSummary;
  previewText: string;
  isOpen: boolean;
  hasAnyOpenSwipe: boolean;
  onOpenChange: (open: boolean) => void;
  onCloseAllSwipes: () => void;
  onOpen: () => void;
  onTogglePin: () => void;
  onDelete: () => void;
}) {
  const leftRevealWidth = item.pinned ? 116 : 84;
  const rightRevealWidth = 84;
  const [offsetX, setOffsetX] = useState(0);
  const [dragging, setDragging] = useState(false);
  const offsetRef = useRef(0);
  const touchStartRef = useRef<{ x: number; y: number; baseOffset: number } | null>(null);
  const lockRef = useRef<'none' | 'horizontal' | 'vertical'>('none');
  const didDragRef = useRef(false);

  useEffect(() => {
    if (!isOpen && offsetRef.current !== 0) {
      offsetRef.current = 0;
      setOffsetX(0);
    }
  }, [isOpen]);

  const handleTouchStart = (x: number, y: number) => {
    touchStartRef.current = { x, y, baseOffset: offsetRef.current };
    lockRef.current = 'none';
    didDragRef.current = false;
  };

  const handleTouchMove = (x: number, y: number) => {
    if (!touchStartRef.current) return;
    const dx = x - touchStartRef.current.x;
    const dy = y - touchStartRef.current.y;
    if (lockRef.current === 'none') {
      if (Math.abs(dx) < 8 && Math.abs(dy) < 8) return;
      lockRef.current = Math.abs(dy) > Math.abs(dx) ? 'vertical' : 'horizontal';
    }
    if (lockRef.current === 'vertical') return;
    setDragging(true);
    didDragRef.current = true;
    const raw = touchStartRef.current.baseOffset + dx;
    const clamped = Math.max(-rightRevealWidth - 12, Math.min(leftRevealWidth + 12, raw));
    offsetRef.current = clamped;
    setOffsetX(clamped);
  };

  const handleTouchEnd = () => {
    touchStartRef.current = null;
    setDragging(false);
    if (lockRef.current === 'horizontal') {
      const cur = offsetRef.current;
      const snapped =
        cur > leftRevealWidth * 0.45
          ? leftRevealWidth
          : cur < -rightRevealWidth * 0.45
            ? -rightRevealWidth
            : 0;
      offsetRef.current = snapped;
      setOffsetX(snapped);
      onOpenChange(snapped !== 0);
    }
    lockRef.current = 'none';
  };

  return (
    <div className="chat-row-shell">
      <div className="chat-row-actions-left">
        <button
          type="button"
          className="swipe-action-btn pin"
          style={{ width: leftRevealWidth }}
          onClick={() => {
            offsetRef.current = 0;
            setOffsetX(0);
            onOpenChange(false);
            onTogglePin();
          }}
        >
          <PinIcon size={16} />
          {item.pinned ? '取消置顶' : '置顶'}
        </button>
      </div>
      <div className="chat-row-actions-right">
        <button
          type="button"
          className="swipe-action-btn delete"
          style={{ width: rightRevealWidth }}
          onClick={() => {
            offsetRef.current = 0;
            setOffsetX(0);
            onOpenChange(false);
            onDelete();
          }}
        >
          <TrashIcon size={16} />
          删除
        </button>
      </div>
      <button
        type="button"
        className={`chat-row${dragging ? ' dragging' : ''}`}
        style={{ transform: `translateX(${offsetX}px)` }}
        onTouchStart={(e) => handleTouchStart(e.touches[0].clientX, e.touches[0].clientY)}
        onTouchMove={(e) => handleTouchMove(e.touches[0].clientX, e.touches[0].clientY)}
        onTouchEnd={handleTouchEnd}
        onTouchCancel={handleTouchEnd}
        onClick={() => {
          if (didDragRef.current) {
            didDragRef.current = false;
            return;
          }
          if (Math.abs(offsetRef.current) > 4) {
            offsetRef.current = 0;
            setOffsetX(0);
            onOpenChange(false);
            return;
          }
          if (hasAnyOpenSwipe) {
            onCloseAllSwipes();
            return;
          }
          onOpen();
        }}
      >
        <Avatar src={item.avatarUrl} name={item.characterName} size={52} />
        <div className="chat-row-body">
          <div className="chat-row-top">
            <span className="chat-row-name">
              {item.pinned ? '置顶 · ' : ''}
              {item.characterName}
            </span>
            <span className="chat-row-time tabular-nums">
              {formatTimeShort(item.lastTimestamp)}
            </span>
          </div>
          <div className="chat-row-preview">{previewText || '点击开始对话'}</div>
        </div>
      </button>
    </div>
  );
}

export function ChatsTab() {
  const {
    loading,
    summaries,
    characters,
    personas,
    preferences,
    connections,
    setActiveTab,
    openChat,
    startNewChatWithCharacter,
    togglePinChat,
    deleteChatSummary,
  } = useApp();

  const charById = useMemo(() => new Map(characters.map((c) => [c.id, c])), [characters]);
  const activePersonaName =
    personas.find((p) => p.id === preferences.activePersonaId)?.name ||
    personas.find((p) => p.isDefault)?.name ||
    '我';

  const cleanPreview = (item: ChatSummary): string => {
    if (!item.preview) return '';
    const char = charById.get(item.characterId);
    return formatMessageForDisplay({
      content: item.preview,
      scripts: char?.regexScripts,
      isUser: false,
      isSystem: false,
      depth: 0,
      charName: char?.name ?? item.characterName,
      userName: activePersonaName,
    }).plainText;
  };

  const [scrolled, setScrolled] = useState(false);
  const [search, setSearch] = useState('');
  const [pickerOpen, setPickerOpen] = useState(false);
  const [pendingDelete, setPendingDelete] = useState<ChatSummary | null>(null);
  const [openSwipeKey, setOpenSwipeKey] = useState<string | null>(null);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return summaries;
    return summaries.filter(
      (s) =>
        s.characterName.toLowerCase().includes(q) || s.preview.toLowerCase().includes(q),
    );
  }, [search, summaries]);

  const hasModel = connections.some((c) => Boolean(c.model));

  return (
    <div className="tab-viewport">
      <div
        className="tab-scroll"
        onScroll={(e) => {
          const top = e.currentTarget.scrollTop;
          setScrolled(top > 36);
          if (top > 4 && openSwipeKey) setOpenSwipeKey(null);
        }}
      >
        <LargeTitleHeader
          title="对话"
          scrolled={scrolled}
          searchValue={search}
          onSearchChange={setSearch}
          searchPlaceholder="搜索角色或聊天内容"
          trailing={
            <button
              type="button"
              className="apple-icon-btn"
              aria-label="新建对话"
              onClick={() => setPickerOpen(true)}
            >
              <PlusIcon size={22} />
            </button>
          }
        />

        {loading && summaries.length === 0 ? (
          <div className="empty-state">
            <p className="empty-state-desc">正在读取本地对话记录…</p>
          </div>
        ) : filtered.length === 0 ? (
          <div className="empty-state">
            <div className="empty-state-icon">
              {hasModel ? <ChatBubbleIcon size={44} /> : <SparklesIcon size={44} />}
            </div>
            <h2 className="empty-state-title">
              {search ? '没有匹配的对话' : hasModel ? '还没有聊天记录' : '先连接你的大模型'}
            </h2>
            <p className="empty-state-desc">
              {search
                ? '换个关键词试试，或直接新建一段对话。'
                : hasModel
                  ? '选一位喜欢的角色，随时开始一段一对一对话。'
                  : '填好服务商与通行密钥后，就能和角色顺畅聊天了。'}
            </p>
            {!search && (
              <button
                type="button"
                className="apple-btn-primary"
                onClick={() => {
                  if (!hasModel) setActiveTab('settings');
                  else if (characters.length > 0) setPickerOpen(true);
                  else setActiveTab('characters');
                }}
              >
                {hasModel ? '选一位角色开始聊天' : '前往连接大模型'}
              </button>
            )}
          </div>
        ) : (
          <div className="chat-list">
            {filtered.map((item) => {
              const rowKey = `${item.characterId}::${item.fileName}`;
              return (
                <SwipeableChatRow
                  key={rowKey}
                  item={item}
                  previewText={cleanPreview(item)}
                  isOpen={openSwipeKey === rowKey}
                  hasAnyOpenSwipe={openSwipeKey !== null}
                  onOpenChange={(open) =>
                    setOpenSwipeKey((prev) =>
                      open ? rowKey : prev === rowKey ? null : prev,
                    )
                  }
                  onCloseAllSwipes={() => setOpenSwipeKey(null)}
                  onOpen={() => void openChat(item.characterId, item.fileName)}
                  onTogglePin={() => void togglePinChat(item.characterId, item.fileName)}
                  onDelete={() => setPendingDelete(item)}
                />
              );
            })}
          </div>
        )}
      </div>

      <DetentSheet
        open={pickerOpen}
        title="新建对话"
        size="medium"
        onClose={() => setPickerOpen(false)}
      >
        {characters.length === 0 ? (
          <div className="empty-state">
            <p className="empty-state-desc">角色库里还没有角色，先去导入或创建一个吧。</p>
            <button
              type="button"
              className="apple-btn-primary"
              onClick={() => {
                setPickerOpen(false);
                setActiveTab('characters');
              }}
            >
              前往角色库
            </button>
          </div>
        ) : (
          <div className="inset-section">
            <div className="inset-group">
              {characters.map((char) => (
                <button
                  key={char.id}
                  type="button"
                  className="inset-row"
                  onClick={() => {
                    setPickerOpen(false);
                    void startNewChatWithCharacter(char);
                  }}
                >
                  <Avatar src={char.avatarUrl} name={char.name} size={42} />
                  <div className="inset-row-body">
                    <div className="inset-row-title">{char.name}</div>
                    <div className="inset-row-subtitle">{char.tagline || '点击开启新对话'}</div>
                  </div>
                </button>
              ))}
            </div>
          </div>
        )}
      </DetentSheet>

      <AlertDialog
        open={Boolean(pendingDelete)}
        title="删除这段对话？"
        message={
          pendingDelete
            ? `与「${pendingDelete.characterName}」的这段聊天记录将被永久移除，无法恢复。`
            : ''
        }
        confirmLabel="删除"
        destructive
        onCancel={() => setPendingDelete(null)}
        onConfirm={() => {
          if (pendingDelete) {
            void deleteChatSummary(pendingDelete.characterId, pendingDelete.fileName);
          }
          setPendingDelete(null);
        }}
      />
    </div>
  );
}
