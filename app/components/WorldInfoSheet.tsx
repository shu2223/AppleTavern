import { useEffect, useMemo, useRef, useState } from 'react';
import { formatHostError, hostBridge } from '../bridge/hostBridge.ts';
import { AlertDialog, AppleSwitch, DetentSheet } from '../components/ApplePrimitives.tsx';
import { ImportIcon, PlusIcon, SearchIcon, ShareIcon, TrashIcon, XMarkIcon } from '../components/Icons.tsx';
import {
  createDefaultWorldBookEntry,
  extractWorldBookQuickVars,
  updateWorldBookQuickVar,
} from '../domain/nativeCodecs.ts';
import type {
  WorldBook,
  WorldBookEntry,
  WorldBookPosition,
  WorldBookRole,
} from '../domain/types.ts';
import { useApp } from '../state/AppContext.tsx';

function formatPositionTag(entry: WorldBookEntry): string {
  switch (entry.position) {
    case 0:
    case 2:
      return '角色前';
    case 1:
    case 3:
      return '角色后';
    case 4:
      return `@深度 ${entry.depth}`;
    case 5:
      return '示例前';
    case 6:
      return '示例后';
    default:
      return '角色前';
  }
}

export function WorldInfoSheet({
  open,
  initialBookName,
  onClose,
}: {
  open: boolean;
  initialBookName?: string | null;
  onClose: () => void;
}) {
  const { worldBooks, saveWorldBook, importWorldBookFiles, deleteWorldBook, showToast } = useApp();

  const [activeBookName, setActiveBookName] = useState<string | null>(null);
  const [editingEntry, setEditingEntry] = useState<WorldBookEntry | null>(null);
  const [keywordsDraft, setKeywordsDraft] = useState('');
  const [secondaryDraft, setSecondaryDraft] = useState('');
  const [entrySearch, setEntrySearch] = useState('');
  const [newBookName, setNewBookName] = useState('');
  const [addingBook, setAddingBook] = useState(false);
  const [pendingDelete, setPendingDelete] = useState<WorldBook | null>(null);
  const [pendingDeleteEntry, setPendingDeleteEntry] = useState<WorldBookEntry | null>(null);
  const [quickVarDrafts, setQuickVarDrafts] = useState<Record<string, string>>({});
  const importInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!open) {
      setActiveBookName(null);
      setEditingEntry(null);
      setKeywordsDraft('');
      setSecondaryDraft('');
      setEntrySearch('');
      setAddingBook(false);
      setPendingDelete(null);
      setPendingDeleteEntry(null);
      setQuickVarDrafts({});
      return;
    }
    if (initialBookName && worldBooks.some((b) => b.name === initialBookName)) {
      setActiveBookName(initialBookName);
    }
  }, [initialBookName, open, worldBooks]);

  const activeBook = activeBookName
    ? (worldBooks.find((b) => b.name === activeBookName) ?? null)
    : null;

  const quickVars = useMemo(
    () => (activeBook ? extractWorldBookQuickVars(activeBook) : []),
    [activeBook],
  );

  useEffect(() => {
    const next: Record<string, string> = {};
    for (const qv of quickVars) {
      next[`${qv.entryUid}::${qv.varName}`] = qv.value;
    }
    setQuickVarDrafts(next);
  }, [quickVars]);

  const filteredEntries = useMemo(() => {
    if (!activeBook) return [];
    const q = entrySearch.trim().toLowerCase();
    if (!q) return activeBook.entries;
    return activeBook.entries.filter(
      (e) =>
        e.comment.toLowerCase().includes(q) ||
        e.keys.some((k) => k.toLowerCase().includes(q)) ||
        e.content.toLowerCase().includes(q),
    );
  }, [activeBook, entrySearch]);

  const openEntryEditor = (entry: WorldBookEntry) => {
    setEditingEntry({ ...entry });
    setKeywordsDraft(entry.keys.join(', '));
    setSecondaryDraft(entry.secondaryKeys.join(', '));
  };

  const handleImportFiles = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files ?? []);
    e.target.value = '';
    if (files.length === 0) return;
    try {
      await importWorldBookFiles(files);
    } catch (err) {
      showToast(formatHostError(err, '导入世界书失败'), true);
    }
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
    const parsedSecondary = secondaryDraft
      .split(/[,，]/)
      .map((s) => s.trim())
      .filter(Boolean);
    const entryToSave: WorldBookEntry = {
      ...editingEntry,
      keys: parsedKeys,
      secondaryKeys: parsedSecondary,
    };
    const exists = activeBook.entries.some((e) => e.uid === entryToSave.uid);
    const entries = exists
      ? activeBook.entries.map((e) => (e.uid === entryToSave.uid ? entryToSave : e))
      : [...activeBook.entries, entryToSave];
    entries.sort((a, b) => a.order - b.order);
    const updated: WorldBook = { ...activeBook, entries };
    try {
      await saveWorldBook(updated);
      setEditingEntry(null);
      setKeywordsDraft('');
      setSecondaryDraft('');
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
          setSecondaryDraft('');
        } else if (activeBook) {
          setActiveBookName(null);
          setEntrySearch('');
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
          <div className="sheet-header-actions">
            <button
              type="button"
              className="apple-icon-btn"
              aria-label="导出世界书"
              onClick={() => {
                void hostBridge
                  .exportWorldBook(activeBook)
                  .then((ok) => {
                    if (ok) showToast('已准备好世界书文件');
                  })
                  .catch((err) => showToast(formatHostError(err, '导出世界书失败'), true));
              }}
            >
              <ShareIcon size={18} />
            </button>
            <button
              type="button"
              className="apple-icon-btn"
              aria-label="新增条目"
              onClick={() => openEntryEditor(createDefaultWorldBookEntry())}
            >
              <PlusIcon size={20} />
            </button>
          </div>
        ) : (
          <div className="sheet-header-actions">
            <button
              type="button"
              className="apple-icon-btn"
              aria-label="导入世界书"
              onClick={() => importInputRef.current?.click()}
            >
              <ImportIcon size={19} />
            </button>
            <button
              type="button"
              className="apple-icon-btn"
              aria-label="新建世界书"
              onClick={() => setAddingBook(true)}
            >
              <PlusIcon size={20} />
            </button>
          </div>
        )
      }
    >
      <input
        ref={importInputRef}
        type="file"
        accept=".json,application/json,image/png,.png"
        multiple
        style={{ display: 'none' }}
        onChange={(e) => void handleImportFiles(e)}
      />

      {editingEntry ? (
        <>
          <div className="inset-section">
            <div className="inset-section-title">触发与内容</div>
            <div className="inset-group">
              <div className="inset-row static">
                <div className="inset-row-body">
                  <label className="apple-field-label">条目标题 / 备注</label>
                  <input
                    type="text"
                    className="apple-field-input"
                    value={editingEntry.comment}
                    onChange={(e) =>
                      setEditingEntry({ ...editingEntry, comment: e.target.value })
                    }
                    placeholder="方便辨认的条目名称（可选）"
                  />
                </div>
              </div>

              <div className="inset-row static">
                <div className="inset-row-body">
                  <div className="inset-row-title">启用该条目</div>
                </div>
                <AppleSwitch
                  label="启用该条目"
                  checked={editingEntry.enabled}
                  onChange={(v) => setEditingEntry({ ...editingEntry, enabled: v })}
                />
              </div>

              <div className="inset-row static">
                <div className="inset-row-body">
                  <div className="inset-row-title">常驻生效（蓝灯）</div>
                  <div className="inset-row-subtitle">开启后无需关键词，每轮对话都会带入</div>
                </div>
                <AppleSwitch
                  label="常驻生效"
                  checked={editingEntry.constant}
                  onChange={(v) => setEditingEntry({ ...editingEntry, constant: v })}
                />
              </div>

              {!editingEntry.constant && (
                <>
                  <div className="inset-row static">
                    <div className="inset-row-body">
                      <label className="apple-field-label">主触发关键词（多个用逗号隔开）</label>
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
                      <div className="inset-row-title">次级过滤（可选项）</div>
                      <div className="inset-row-subtitle">配合次级关键词精准控制何时唤醒</div>
                    </div>
                    <AppleSwitch
                      label="次级过滤"
                      checked={editingEntry.selective}
                      onChange={(v) => setEditingEntry({ ...editingEntry, selective: v })}
                    />
                  </div>
                  {editingEntry.selective && (
                    <>
                      <div className="inset-row static">
                        <div className="inset-row-body">
                          <label className="apple-field-label">次级关键词（多个用逗号隔开）</label>
                          <input
                            type="text"
                            className="apple-field-input"
                            value={secondaryDraft}
                            onChange={(e) => setSecondaryDraft(e.target.value)}
                            placeholder="用于辅助筛选或排除的条件词"
                          />
                        </div>
                      </div>
                      <div className="inset-row static">
                        <div className="inset-row-body">
                          <label className="apple-field-label">次级过滤逻辑</label>
                          <select
                            className="apple-field-select"
                            value={editingEntry.selectiveLogic}
                            onChange={(e) =>
                              setEditingEntry({
                                ...editingEntry,
                                selectiveLogic: Number(e.target.value),
                              })
                            }
                          >
                            <option value={0}>命中任一次级词即可（包含任一）</option>
                            <option value={3}>必须同时命中所有次级词（全部包含）</option>
                            <option value={2}>不能出现任何次级词（全部排除）</option>
                            <option value={1}>不能同时出现全部次级词（非全含）</option>
                          </select>
                        </div>
                      </div>
                    </>
                  )}
                </>
              )}

              <div className="inset-row static">
                <div className="inset-row-body">
                  <label className="apple-field-label">设定正文</label>
                  <textarea
                    className="apple-field-textarea"
                    style={{ minHeight: 130 }}
                    value={editingEntry.content}
                    onChange={(e) =>
                      setEditingEntry({ ...editingEntry, content: e.target.value })
                    }
                    placeholder="补充的世界观、地点背景或专有名词说明"
                  />
                </div>
              </div>
            </div>
          </div>

          <div className="inset-section">
            <div className="inset-section-title">插入位置与权重</div>
            <div className="inset-group">
              <div className="inset-row static">
                <div className="inset-row-body">
                  <label className="apple-field-label">插入位置</label>
                  <select
                    className="apple-field-select"
                    value={editingEntry.position}
                    onChange={(e) =>
                      setEditingEntry({
                        ...editingEntry,
                        position: Number(e.target.value) as WorldBookPosition,
                      })
                    }
                  >
                    <option value={0}>角色设定前</option>
                    <option value={1}>角色设定后</option>
                    <option value={4}>对话记录内（按深度插入）</option>
                    <option value={5}>对话示例前</option>
                    <option value={6}>对话示例后</option>
                  </select>
                </div>
              </div>

              {editingEntry.position === 4 && (
                <>
                  <div className="inset-row static">
                    <div className="inset-row-body">
                      <label className="apple-field-label">插入深度（0 表示放在最新消息后）</label>
                      <input
                        type="number"
                        min={0}
                        max={999}
                        className="apple-field-input tabular-nums"
                        value={editingEntry.depth}
                        onChange={(e) =>
                          setEditingEntry({
                            ...editingEntry,
                            depth: Math.max(0, Math.round(Number(e.target.value) || 0)),
                          })
                        }
                      />
                    </div>
                  </div>
                  <div className="inset-row static">
                    <div className="inset-row-body">
                      <label className="apple-field-label">消息身份</label>
                      <select
                        className="apple-field-select"
                        value={editingEntry.role}
                        onChange={(e) =>
                          setEditingEntry({
                            ...editingEntry,
                            role: Number(e.target.value) as WorldBookRole,
                          })
                        }
                      >
                        <option value={0}>系统指令</option>
                        <option value={1}>用户口吻</option>
                        <option value={2}>角色口吻</option>
                      </select>
                    </div>
                  </div>
                </>
              )}

              <div className="inset-row static">
                <div className="inset-row-body">
                  <label className="apple-field-label">排序权重（数值越小越靠前）</label>
                  <input
                    type="number"
                    className="apple-field-input tabular-nums"
                    value={editingEntry.order}
                    onChange={(e) =>
                      setEditingEntry({
                        ...editingEntry,
                        order: Math.round(Number(e.target.value) || 0),
                      })
                    }
                  />
                </div>
              </div>

              <div className="inset-row static">
                <div className="inset-row-body">
                  <div className="preset-param-header">
                    <span className="apple-field-label" style={{ marginBottom: 0 }}>
                      触发概率
                    </span>
                    <span className="tabular-nums" style={{ fontSize: 13 }}>
                      {editingEntry.probability}%
                    </span>
                  </div>
                  <input
                    type="range"
                    className="apple-slider"
                    min={0}
                    max={100}
                    step={5}
                    value={editingEntry.probability}
                    onChange={(e) =>
                      setEditingEntry({
                        ...editingEntry,
                        probability: Number(e.target.value),
                        useProbability: true,
                      })
                    }
                  />
                </div>
              </div>
            </div>
          </div>
        </>
      ) : activeBook ? (
        <>
          {activeBook.entries.length > 5 && (
            <div className="ios-search-wrap" style={{ paddingTop: 4 }}>
              <div className="ios-search-field">
                <SearchIcon size={16} style={{ color: 'var(--apple-label-secondary)' }} />
                <input
                  type="search"
                  className="ios-search-input"
                  value={entrySearch}
                  onChange={(e) => setEntrySearch(e.target.value)}
                  placeholder="搜索条目标题、关键词或正文"
                />
                {Boolean(entrySearch) && (
                  <button
                    type="button"
                    className="ios-clear-btn"
                    aria-label="清除搜索"
                    onClick={() => setEntrySearch('')}
                  >
                    <XMarkIcon size={12} />
                  </button>
                )}
              </div>
            </div>
          )}
          {quickVars.length > 0 && (
            <div className="inset-section">
              <div className="inset-section-title">快捷设定项</div>
              <div className="inset-group">
                {quickVars.map((qv) => {
                  const key = `${qv.entryUid}::${qv.varName}`;
                  const draft = quickVarDrafts[key] ?? qv.value;
                  const dirty = draft.trim() !== qv.value;
                  return (
                    <div key={key} className="inset-row static">
                      <div className="inset-row-body">
                        <label className="apple-field-label">{qv.varName}</label>
                        <input
                          type="text"
                          className="apple-field-input"
                          value={draft}
                          onChange={(e) =>
                            setQuickVarDrafts((prev) => ({ ...prev, [key]: e.target.value }))
                          }
                          placeholder={`输入${qv.varName}`}
                        />
                      </div>
                      <button
                        type="button"
                        className="apple-btn-plain"
                        style={{ fontSize: 14, fontWeight: 600, flexShrink: 0 }}
                        disabled={!dirty || !draft.trim()}
                        onClick={() => {
                          const updated = updateWorldBookQuickVar(
                            activeBook,
                            qv.entryUid,
                            qv.varName,
                            draft.trim(),
                          );
                          void saveWorldBook(updated)
                            .then(() => showToast(`已更新「${qv.varName}」`))
                            .catch((err) => showToast(formatHostError(err, '保存失败'), true));
                        }}
                      >
                        保存
                      </button>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
          <div className="inset-section">
            <div className="inset-section-title">
              设定条目（共 {activeBook.entries.length} 条）
            </div>
            <div className="inset-group">
              {filteredEntries.map((entry) => (
                <div key={entry.uid} className="inset-row">
                  <button
                    type="button"
                    style={{
                      flex: 1,
                      minWidth: 0,
                      border: 'none',
                      background: 'transparent',
                      textAlign: 'left',
                      padding: 0,
                      cursor: 'pointer',
                    }}
                    onClick={() => openEntryEditor(entry)}
                  >
                    <div className="inset-row-title">
                      {entry.comment ||
                        (entry.constant ? '常驻设定' : entry.keys.join('、') || '未命名条目')}
                    </div>
                    <div className="inset-row-subtitle tabular-nums">
                      {entry.constant ? '常驻' : entry.keys.join('、') || '无关键词'} ·{' '}
                      {formatPositionTag(entry)} · 排序 {entry.order}
                    </div>
                  </button>
                  <AppleSwitch
                    label={`启用 ${entry.comment || entry.uid}`}
                    checked={entry.enabled}
                    onChange={(nextEnabled) => {
                      const updated: WorldBook = {
                        ...activeBook,
                        entries: activeBook.entries.map((item) =>
                          item.uid === entry.uid ? { ...item, enabled: nextEnabled } : item,
                        ),
                      };
                      void saveWorldBook(updated).catch((err) =>
                        showToast(formatHostError(err, '更新条目开关失败'), true),
                      );
                    }}
                  />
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
              {filteredEntries.length === 0 && (
                <div className="inset-row static">
                  <div className="inset-row-subtitle">
                    {activeBook.entries.length === 0
                      ? '还没有条目，点右上角「+」添加一条设定。'
                      : '没有匹配的条目，换个关键词试试。'}
                  </div>
                </div>
              )}
            </div>
          </div>
        </>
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
            <div className="inset-section-title">全部世界书（支持导入原版世界书）</div>
            <div className="inset-group">
              {worldBooks.map((wb) => (
                <div key={wb.name} className="inset-row">
                  <button
                    type="button"
                    style={{
                      flex: 1,
                      minWidth: 0,
                      border: 'none',
                      background: 'transparent',
                      textAlign: 'left',
                      padding: 0,
                      cursor: 'pointer',
                    }}
                    onClick={() => setActiveBookName(wb.name)}
                  >
                    <div className="inset-row-title">{wb.name}</div>
                    <div className="inset-row-subtitle tabular-nums">
                      {wb.entries.length} 条设定
                    </div>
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
                    aria-label="导出世界书"
                    onClick={() => {
                      void hostBridge
                        .exportWorldBook(wb)
                        .then((ok) => {
                          if (ok) showToast('已准备好世界书文件');
                        })
                        .catch((err) => showToast(formatHostError(err, '导出世界书失败'), true));
                    }}
                  >
                    <ShareIcon size={17} />
                  </button>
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
                  <div className="inset-row-subtitle">
                    还没有世界书，可点右上角导入按钮导入或点「+」新建。
                  </div>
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
