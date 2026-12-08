import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertDialog,
  Avatar,
  ContextMenu,
  LargeTitleHeader,
  SegmentedControl,
} from '../components/ApplePrimitives.tsx';
import { CharacterEditorSheet } from '../components/CharacterEditorSheet.tsx';
import {
  PencilIcon,
  PersonGridIcon,
  PlusIcon,
  ShareIcon,
  StarIcon,
  TrashIcon,
} from '../components/Icons.tsx';
import { formatHostError, hostBridge } from '../bridge/hostBridge.ts';
import type { CharacterCard } from '../domain/types.ts';
import { useApp } from '../state/AppContext.tsx';

export function CharactersTab() {
  const {
    loading,
    characters,
    openChat,
    saveCharacter,
    deleteCharacter,
    importCharacterFromPicker,
    showToast,
  } = useApp();

  const [scrolled, setScrolled] = useState(false);
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState<'all' | 'fav'>('all');
  const [addMenuOpen, setAddMenuOpen] = useState(false);
  const [menuChar, setMenuChar] = useState<CharacterCard | null>(null);
  const [editingChar, setEditingChar] = useState<CharacterCard | null>(null);
  const [editorOpen, setEditorOpen] = useState(false);
  const [pendingDelete, setPendingDelete] = useState<CharacterCard | null>(null);
  const longPressTimer = useRef<number | null>(null);
  const longPressedRef = useRef(false);
  const touchOriginRef = useRef<{ x: number; y: number } | null>(null);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return characters.filter((c) => {
      if (filter === 'fav' && !c.fav) return false;
      if (!q) return true;
      return (
        c.name.toLowerCase().includes(q) ||
        c.tagline.toLowerCase().includes(q) ||
        c.description.toLowerCase().includes(q)
      );
    });
  }, [characters, filter, search]);

  const startLongPress = (card: CharacterCard) => {
    longPressedRef.current = false;
    if (longPressTimer.current) window.clearTimeout(longPressTimer.current);
    longPressTimer.current = window.setTimeout(() => {
      longPressedRef.current = true;
      setMenuChar(card);
      longPressTimer.current = null;
    }, 420);
  };

  const cancelLongPress = () => {
    if (longPressTimer.current) {
      window.clearTimeout(longPressTimer.current);
      longPressTimer.current = null;
    }
  };

  useEffect(() => {
    return () => cancelLongPress();
  }, []);

  return (
    <div className="tab-viewport">
      <div
        className="tab-scroll"
        onScroll={(e) => setScrolled(e.currentTarget.scrollTop > 36)}
      >
        <LargeTitleHeader
          title="角色"
          scrolled={scrolled}
          searchValue={search}
          onSearchChange={setSearch}
          searchPlaceholder="搜索角色名称或简介"
          trailing={
            <button
              type="button"
              className="apple-icon-btn"
              aria-label="添加角色"
              onClick={() => setAddMenuOpen(true)}
            >
              <PlusIcon size={22} />
            </button>
          }
          belowSearch={
            <div style={{ padding: '0 16px 10px' }}>
              <SegmentedControl
                value={filter}
                onChange={setFilter}
                options={[
                  { value: 'all', label: '全部角色' },
                  { value: 'fav', label: '收藏置顶' },
                ]}
              />
            </div>
          }
        />

        {loading && characters.length === 0 ? (
          <div className="empty-state">
            <p className="empty-state-desc">正在读取本地角色库…</p>
          </div>
        ) : filtered.length === 0 ? (
          <div className="empty-state">
            <div className="empty-state-icon">
              <PersonGridIcon size={44} />
            </div>
            <h2 className="empty-state-title">
              {filter === 'fav' ? '还没有收藏角色' : '角色库还是空的'}
            </h2>
            <p className="empty-state-desc">
              {filter === 'fav'
                ? '长按任意角色卡片即可加入收藏。'
                : '可以从苹果文件导入角色卡，或者手动新建一位专属角色。'}
            </p>
            {filter === 'all' && (
              <button
                type="button"
                className="apple-btn-primary"
                onClick={() => setAddMenuOpen(true)}
              >
                添加第一位角色
              </button>
            )}
          </div>
        ) : (
          <div className="character-grid">
            {filtered.map((card) => (
              <button
                key={card.id || card.name}
                type="button"
                className="character-card"
                onTouchStart={(e) => {
                  touchOriginRef.current = {
                    x: e.touches[0].clientX,
                    y: e.touches[0].clientY,
                  };
                  startLongPress(card);
                }}
                onTouchMove={(e) => {
                  if (!touchOriginRef.current) return;
                  const dx = e.touches[0].clientX - touchOriginRef.current.x;
                  const dy = e.touches[0].clientY - touchOriginRef.current.y;
                  if (Math.abs(dx) > 10 || Math.abs(dy) > 10) {
                    touchOriginRef.current = null;
                    cancelLongPress();
                  }
                }}
                onTouchEnd={() => {
                  touchOriginRef.current = null;
                  cancelLongPress();
                }}
                onTouchCancel={() => {
                  touchOriginRef.current = null;
                  cancelLongPress();
                }}
                onContextMenu={(e) => {
                  e.preventDefault();
                  setMenuChar(card);
                }}
                onClick={() => {
                  if (longPressedRef.current) {
                    longPressedRef.current = false;
                    return;
                  }
                  void openChat(card.id);
                }}
              >
                <div className="character-card-media">
                  {card.avatarUrl ? (
                    <img src={card.avatarUrl} alt={card.name} />
                  ) : (
                    <div
                      style={{
                        width: '100%',
                        height: '100%',
                        display: 'grid',
                        placeItems: 'center',
                        background: 'var(--apple-blue-tint)',
                      }}
                    >
                      <Avatar name={card.name} size={64} rounded={20} />
                    </div>
                  )}
                  {card.fav && (
                    <div className="character-card-fav">
                      <StarIcon size={14} filled />
                    </div>
                  )}
                </div>
                <div className="character-card-body">
                  <div className="character-card-name">{card.name}</div>
                  <div className="character-card-tagline">
                    {card.tagline || '轻点开始对话'}
                  </div>
                </div>
              </button>
            ))}
          </div>
        )}
      </div>

      <ContextMenu
        open={addMenuOpen}
        onClose={() => setAddMenuOpen(false)}
        items={[
          {
            label: '从苹果文件导入角色卡',
            icon: <ShareIcon size={17} />,
            onSelect: () => void importCharacterFromPicker(),
          },
          {
            label: '手动新建角色',
            icon: <PlusIcon size={17} />,
            onSelect: () => {
              setEditingChar(null);
              setEditorOpen(true);
            },
          },
        ]}
      />

      <ContextMenu
        open={Boolean(menuChar)}
        onClose={() => setMenuChar(null)}
        items={
          menuChar
            ? [
                {
                  label: menuChar.fav ? '取消收藏' : '收藏置顶',
                  icon: <StarIcon size={17} filled={menuChar.fav} />,
                  onSelect: () => {
                    void saveCharacter({ ...menuChar, fav: !menuChar.fav })
                      .then(() => showToast(menuChar.fav ? '已取消收藏' : '已加入收藏'))
                      .catch((e: unknown) => showToast(formatHostError(e, '更新收藏失败'), true));
                  },
                },
                {
                  label: '编辑角色卡',
                  icon: <PencilIcon size={17} />,
                  onSelect: () => {
                    setEditingChar(menuChar);
                    setEditorOpen(true);
                  },
                },
                {
                  label: '导出分享角色卡',
                  icon: <ShareIcon size={17} />,
                  onSelect: () => {
                    void hostBridge
                      .exportCharacter(menuChar.id)
                      .then((delivered) => {
                        if (delivered) showToast('已调起分享菜单');
                      })
                      .catch((e: unknown) => showToast(formatHostError(e, '导出失败'), true));
                  },
                },
                {
                  label: '删除角色',
                  icon: <TrashIcon size={17} />,
                  destructive: true,
                  dividerBefore: true,
                  onSelect: () => setPendingDelete(menuChar),
                },
              ]
            : []
        }
      />

      <CharacterEditorSheet
        open={editorOpen}
        character={editingChar}
        onClose={() => setEditorOpen(false)}
      />

      <AlertDialog
        open={Boolean(pendingDelete)}
        title="删除这位角色？"
        message={
          pendingDelete
            ? `「${pendingDelete.name}」以及与她/他的所有聊天记录都将被移除，无法恢复。`
            : ''
        }
        confirmLabel="删除"
        destructive
        onCancel={() => setPendingDelete(null)}
        onConfirm={() => {
          const target = pendingDelete;
          setPendingDelete(null);
          if (target) {
            void deleteCharacter(target.id).catch((e: unknown) =>
              showToast(formatHostError(e, '删除角色失败'), true),
            );
          }
        }}
      />
    </div>
  );
}
