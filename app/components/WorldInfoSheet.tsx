import { useState } from 'react';
import { AlertDialog, AppleSwitch, DetentSheet } from '../components/ApplePrimitives.tsx';
import { PlusIcon, TrashIcon } from '../components/Icons.tsx';
import type { WorldBook, WorldBookEntry } from '../domain/types.ts';
import { useApp } from '../state/AppContext.tsx';

export function WorldInfoSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { worldBooks, saveWorldBook, deleteWorldBook, showToast } = useApp();

  const [activeBook, setActiveBook] = useState<WorldBook | null>(null);
  const [editingEntry, setEditingEntry] = useState<WorldBookEntry | null>(null);
  const [newBookName, setNewBookName] = useState('');
  const [addingBook, setAddingBook] = useState(false);
  const [pendingDelete, setPendingDelete] = useState<WorldBook | null>(null);

  const handleCreateBook = async () => {
    if (!newBookName.trim()) {
      showToast('请填写世界书名称', true);
      return;
    }
    const book: WorldBook = {
      name: newBookName.trim(),
      enabled: true,
      entries: [],
    };
    await saveWorldBook(book);
    setNewBookName('');
    setAddingBook(false);
    setActiveBook(book);
    showToast('已创建世界书');
  };

  const handleSaveEntry = async () => {
    if (!activeBook || !editingEntry) return;
    if (!editingEntry.content.trim()) {
      showToast('请填写设定正文', true);
      return;
    }
    const exists = activeBook.entries.some((e) => e.uid === editingEntry.uid);
    const entries = exists
      ? activeBook.entries.map((e) => (e.uid === editingEntry.uid ? editingEntry : e))
      : [...activeBook.entries, editingEntry];
    const updated: WorldBook = { ...activeBook, entries };
    await saveWorldBook(updated);
    setActiveBook(updated);
    setEditingEntry(null);
    showToast('已保存设定条目');
  };

  return (
    <DetentSheet
      open={open}
      title={editingEntry ? '编辑条目' : activeBook ? activeBook.name : '世界书设定集'}
      onClose={() => {
        if (editingEntry) setEditingEntry(null);
        else if (activeBook) setActiveBook(null);
        else onClose();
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
              setEditingEntry({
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
                  value={editingEntry.keys.join(', ')}
                  onChange={(e) =>
                    setEditingEntry({
                      ...editingEntry,
                      keys: e.target.value
                        .split(/[,，]/)
                        .map((s) => s.trim())
                        .filter(Boolean),
                    })
                  }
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
                  onClick={() => setEditingEntry({ ...entry })}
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
                  onClick={() => {
                    const updated = {
                      ...activeBook,
                      entries: activeBook.entries.filter((e) => e.uid !== entry.uid),
                    };
                    setActiveBook(updated);
                    void saveWorldBook(updated);
                  }}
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
                    onClick={() => setActiveBook(wb)}
                  >
                    <div className="inset-row-title">{wb.name}</div>
                    <div className="inset-row-subtitle">{wb.entries.length} 条设定</div>
                  </button>
                  <AppleSwitch
                    label={`启用 ${wb.name}`}
                    checked={wb.enabled}
                    onChange={(v) => void saveWorldBook({ ...wb, enabled: v })}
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
          if (pendingDelete) void deleteWorldBook(pendingDelete.name);
          setPendingDelete(null);
        }}
      />
    </DetentSheet>
  );
}
