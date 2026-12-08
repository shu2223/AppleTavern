import { useEffect, useState } from 'react';
import { formatHostError } from '../bridge/hostBridge.ts';
import { AlertDialog, AppleSwitch, DetentSheet } from '../components/ApplePrimitives.tsx';
import { PlusIcon, TrashIcon } from '../components/Icons.tsx';
import type { WorldBook, WorldBookEntry } from '../domain/types.ts';
import { useApp } from '../state/AppContext.tsx';

export function WorldInfoSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { worldBooks, saveWorldBook, deleteWorldBook, showToast } = useApp();

  const [activeBookName, setActiveBookName] = useState<string | null>(null);
  const [editingEntry, setEditingEntry] = useState<WorldBookEntry | null>(null);
  const [keywordsDraft, setKeywordsDraft] = useState('');
  const [newBookName, setNewBookName] = useState('');
  const [addingBook, setAddingBook] = useState(false);
  const [pendingDelete, setPendingDelete] = useState<WorldBook | null>(null);
  const [pendingDeleteEntry, setPendingDeleteEntry] = useState<WorldBookEntry | null>(null);

  useEffect(() => {
    if (!open) {
      setActiveBookName(null);
      setEditingEntry(null);
      setKeywordsDraft('');
      setAddingBook(false);
      setPendingDelete(null);
      setPendingDeleteEntry(null);
    }
  }, [open]);

  const activeBook = activeBookName
    ? (worldBooks.find((b) => b.name === activeBookName) ?? null)
    : null;

  const openEntryEditor = (entry: WorldBookEntry) => {
    setEditingEntry({ ...entry });
    setKeywordsDraft(entry.keys.join(', '));
  };

  const handleCreateBook = async () => {
    const trimmed = newBookName.trim();
    if (!trimmed) {
      showToast('请填写世界书名称', true);
      return;
    }
    if (worldBooks.some((b) => b.name.trim().toLowerCase() === trimmed.toLowerCase())) {
      showToast('已有同名世界书，请换一个名称', true);
      return;
    }
    const book: WorldBook = {
      name: trimmed,
      enabled: true,
      entries: [],
    };
    try {
      await saveWorldBook(book);
      setNewBookName('');
      setAddingBook(false);
      setActiveBookName(book.name);
      showToast('已创建世界书');
    } catch (err) {
      showToast(formatHostError(err, '创建世界书失败'), true);
    }
  };

  const handleSaveEntry = async () => {
    if (!activeBook || !editingEntry) return;
    if (!editingEntry.content.trim()) {
      showToast('请填写设定正文', true);
      return;
    }
    const parsedKeys = keywordsDraft
      .split(/[,，]/)
      .map((s) => s.trim())
      .filter(Boolean);
    const entryToSave: WorldBookEntry = { ...editingEntry, keys: parsedKeys };
    const exists = activeBook.entries.some((e) => e.uid === entryToSave.uid);
    const entries = exists
      ? activeBook.entries.map((e) => (e.uid === entryToSave.uid ? entryToSave : e))
      : [...activeBook.entries, entryToSave];
    const updated: WorldBook = { ...activeBook, entries };
    try {
      await saveWorldBook(updated);
      setEditingEntry(null);
      setKeywordsDraft('');
      showToast('已保存设定条目');
    } catch (err) {
      showToast(formatHostError(err, '保存设定条目失败'), true);
    }
  };

  return (
    <DetentSheet
      open={open}
      title={editingEntry ? '编辑条目' : activeBook ? activeBook.name : '世界书设定集'}
      closeLabel={editingEntry || activeBook ? '返回' : '关闭'}
      onClose={() => {
        if (editingEntry) {
          setEditingEntry(null);
          setKeywordsDraft('');
        } else if (activeBook) {
          setActiveBookName(null);
        } else {
          onClose();
        }
      }}
      trailing={
        editingEntry ? (
          <button
            type="button"
            className="apple-btn-plain"
            style={{ fontWeight: 600 }}
            onClick={() => void handleSaveEntry()}
          >
            保存
          </button>
        ) : activeBook ? (
          <button
            type="button"
            className="apple-icon-btn"
            aria-label="新增条目"
            onClick={() =>
              openEntryEditor({
                uid: `entry-${Date.now()}`,
                keys: [],
                content: '',
                constant: false,
                enabled: true,
              })
            }
          >
            <PlusIcon size={20} />
          </button>
        ) : (
          <button
            type="button"
            className="apple-icon-btn"
            aria-label="新建世界书"
            onClick={() => setAddingBook(true)}
          >
            <PlusIcon size={20} />
          </button>
        )
      }
    >
      {editingEntry ? (
        <div className="inset-section">
          <div className="inset-group">
            <div className="inset-row static">
              <div className="inset-row-body">
                <label className="apple-field-label">触发关键词（多个用逗号隔开）</label>
                <input
                  type="text"
                  className="apple-field-input"
                  value={keywordsDraft}
                  onChange={(e) => setKeywordsDraft(e.target.value)}
                  placeholder="对话里提到这些词时自动唤醒"
                />
              </div>
            </div>
            <div className="inset-row static">
              <div className="inset-row-body">
                <label className="apple-field-label">设定正文</label>
                <textarea
                  className="apple-field-textarea"
                  style={{ minHeight: 120 }}
                  value={editingEntry.content}
                  onChange={(e) =>
                    setEditingEntry({ ...editingEntry, content: e.target.value })
                  }
                  placeholder="补充的世界观、地点背景或专有名词说明"
                />
              </div>
            </div>
            <div className="inset-row static">
              <div className="inset-row-body">
                <div className="inset-row-title">常驻生效</div>
                <div className="inset-row-subtitle">开启后无需关键词，每轮对话都会带上</div>
              </div>
              <AppleSwitch
                label="常驻生效"
                checked={editingEntry.constant}
                onChange={(v) => setEditingEntry({ ...editingEntry, constant: v })}
              />
            </div>
          </div>
        </div>
      ) : activeBook ? (
        <div className="inset-section">
          <div className="inset-section-title">设定条目（共 {activeBook.entries.length} 条）</div>
          <div className="inset-group">
            {activeBook.entries.map((entry) => (
              <div key={entry.uid} className="inset-row">
                <button
                  type="button"
                  style={{
                    flex: 1,
                    border: 'none',
                    background: 'transparent',
                    textAlign: 'left',
                    padding: 0,
                    cursor: 'pointer',
                  }}
                  onClick={() => openEntryEditor(entry)}
                >
                  <div className="inset-row-title">
                    {entry.constant ? '常驻设定' : entry.keys.join('、') || '未设关键词'}
                  </div>
                  <div className="inset-row-subtitle">{entry.content}</div>
                </button>
                <button
                  type="button"
                  className="apple-icon-btn"
                  style={{ color: 'var(--apple-red)' }}
                  aria-label="删除条目"
                  onClick={() => setPendingDeleteEntry(entry)}
                >
                  <TrashIcon size={17} />
                </button>
              </div>
            ))}
            {activeBook.entries.length === 0 && (
              <div className="inset-row static">
                <div className="inset-row-subtitle">还没有条目，点右上角「+」添加一条设定。</div>
              </div>
            )}
          </div>
        </div>
      ) : (
        <>
          {addingBook && (
            <div className="inset-section">
              <div className="inset-group">
                <div className="inset-row static">
                  <input
                    type="text"
                    className="apple-field-input"
                    value={newBookName}
                    onChange={(e) => setNewBookName(e.target.value)}
                    placeholder="输入新世界书名称"
                  />
                  <button
                    type="button"
                    className="apple-btn-plain"
                    style={{ color: 'var(--apple-label-secondary)' }}
                    onClick={() => {
                      setAddingBook(false);
                      setNewBookName('');
                    }}
                  >
                    取消
                  </button>
                  <button
                    type="button"
                    className="apple-btn-plain"
                    style={{ fontWeight: 600 }}
                    onClick={() => void handleCreateBook()}
                  >
                    创建
                  </button>
                </div>
              </div>
            </div>
          )}

          <div className="inset-section">
            <div className="inset-section-title">全部世界书</div>
            <div className="inset-group">
              {worldBooks.map((wb) => (
                <div key={wb.name} className="inset-row">
                  <button
                    type="button"
                    style={{
                      flex: 1,
                      border: 'none',
                      background: 'transparent',
                      textAlign: 'left',
                      padding: 0,
                      cursor: 'pointer',
                    }}
                    onClick={() => setActiveBookName(wb.name)}
                  >
                    <div className="inset-row-title">{wb.name}</div>
                    <div className="inset-row-subtitle">{wb.entries.length} 条设定</div>
                  </button>
                  <AppleSwitch
                    label={`启用 ${wb.name}`}
                    checked={wb.enabled}
                    onChange={(v) =>
                      void saveWorldBook({ ...wb, enabled: v }).catch((err) =>
                        showToast(formatHostError(err, '切换世界书状态失败'), true),
                      )
                    }
                  />
                  <button
                    type="button"
                    className="apple-icon-btn"
                    style={{ color: 'var(--apple-red)' }}
                    aria-label="删除世界书"
                    onClick={() => setPendingDelete(wb)}
                  >
                    <TrashIcon size={17} />
                  </button>
                </div>
              ))}
              {worldBooks.length === 0 && (
                <div className="inset-row static">
                  <div className="inset-row-subtitle">还没有世界书，点右上角「+」新建一本。</div>
                </div>
              )}
            </div>
          </div>
        </>
      )}

      <AlertDialog
        open={Boolean(pendingDelete)}
        title="删除这本世界书？"
        message={`确定删除「${pendingDelete?.name ?? ''}」吗？`}
        confirmLabel="删除"
        destructive
        onCancel={() => setPendingDelete(null)}
        onConfirm={() => {
          const target = pendingDelete;
          setPendingDelete(null);
          if (target) {
            void deleteWorldBook(target.name).catch((err) =>
              showToast(formatHostError(err, '删除世界书失败'), true),
            );
          }
        }}
      />

      <AlertDialog
        open={Boolean(pendingDeleteEntry)}
        title="删除这条设定？"
        message="删除后该设定条目将从当前世界书中移除。"
        confirmLabel="删除"
        destructive
        onCancel={() => setPendingDeleteEntry(null)}
        onConfirm={() => {
          const target = pendingDeleteEntry;
          setPendingDeleteEntry(null);
          if (target && activeBook) {
            const updated = {
              ...activeBook,
              entries: activeBook.entries.filter((e) => e.uid !== target.uid),
            };
            void saveWorldBook(updated)
              .then(() => showToast('已删除设定条目'))
              .catch((err) => showToast(formatHostError(err, '删除条目失败'), true));
          }
        }}
      />
    </DetentSheet>
  );
}
