import { useEffect, useState } from 'react';
import { formatHostError } from '../bridge/hostBridge.ts';
import { Avatar, DetentSheet, AlertDialog } from '../components/ApplePrimitives.tsx';
import { CheckIcon, PlusIcon, TrashIcon } from '../components/Icons.tsx';
import type { PersonaItem } from '../domain/types.ts';
import { useApp } from '../state/AppContext.tsx';

export function PersonasSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { personas, preferences, savePersonas, showToast } = useApp();
  const [editing, setEditing] = useState<PersonaItem | null>(null);
  const [pendingDelete, setPendingDelete] = useState<PersonaItem | null>(null);

  useEffect(() => {
    if (!open) {
      setEditing(null);
      setPendingDelete(null);
    }
  }, [open]);

  const activePersonaId =
    preferences.activePersonaId ||
    personas.find((p) => p.isDefault)?.id ||
    personas[0]?.id;

  const openEditor = (p?: PersonaItem) => {
    setEditing(
      p
        ? { ...p }
        : {
            id: `persona-${Date.now()}.png`,
            name: '',
            description: '',
            avatarUrl: '',
            isDefault: personas.length === 0,
          },
    );
  };

  const handleSave = async () => {
    if (!editing || !editing.name.trim()) {
      showToast('请填写你的称呼', true);
      return;
    }
    const clean: PersonaItem = { ...editing, name: editing.name.trim() };
    const exists = personas.some((p) => p.id === clean.id);
    const next = exists
      ? personas.map((p) => (p.id === clean.id ? clean : p))
      : [...personas, clean];
    try {
      await savePersonas(next);
      showToast('已保存个人身份');
      setEditing(null);
    } catch (err) {
      showToast(formatHostError(err, '保存个人身份失败'), true);
    }
  };

  const handleDelete = async (id: string) => {
    if (personas.length <= 1) {
      showToast('至少保留一个身份', true);
      return;
    }
    const remaining = personas.filter((p) => p.id !== id);
    const next = remaining.some((p) => p.isDefault)
      ? remaining
      : remaining.map((p, idx) => ({ ...p, isDefault: idx === 0 }));
    try {
      await savePersonas(next);
      showToast('已删除身份');
    } catch (err) {
      showToast(formatHostError(err, '删除身份失败'), true);
    }
  };

  return (
    <DetentSheet
      open={open}
      title={editing ? '编辑我的人设' : '我的人设'}
      closeLabel={editing ? '返回' : '关闭'}
      onClose={() => {
        if (editing) setEditing(null);
        else onClose();
      }}
      trailing={
        editing ? (
          <button
            type="button"
            className="apple-btn-plain"
            style={{ fontWeight: 600 }}
            onClick={() => void handleSave()}
          >
            保存
          </button>
        ) : (
          <button
            type="button"
            className="apple-icon-btn"
            aria-label="新增人设"
            onClick={() => openEditor()}
          >
            <PlusIcon size={20} />
          </button>
        )
      }
    >
      {editing ? (
        <div className="inset-section">
          <div className="inset-group">
            <div className="inset-row static">
              <div className="inset-row-body">
                <label className="apple-field-label">你的称呼</label>
                <input
                  type="text"
                  className="apple-field-input"
                  value={editing.name}
                  onChange={(e) => setEditing({ ...editing, name: e.target.value })}
                  placeholder="角色将用这个名字称呼你"
                />
              </div>
            </div>
            <div className="inset-row static">
              <div className="inset-row-body">
                <label className="apple-field-label">身份背景简述</label>
                <textarea
                  className="apple-field-textarea"
                  value={editing.description}
                  onChange={(e) => setEditing({ ...editing, description: e.target.value })}
                  placeholder="简要写下你的身份、性格或与角色的关系"
                />
              </div>
            </div>
          </div>
        </div>
      ) : (
        <div className="inset-section">
          <div className="inset-section-title">身份卡片（点按设为默认）</div>
          <div className="inset-group">
            {personas.map((p) => {
              const active = p.id === activePersonaId;
              return (
                <div key={p.id} className="inset-row">
                  <button
                    type="button"
                    style={{
                      flex: 1,
                      border: 'none',
                      background: 'transparent',
                      textAlign: 'left',
                      padding: 0,
                      display: 'flex',
                      alignItems: 'center',
                      gap: 12,
                      cursor: 'pointer',
                    }}
                    onClick={() => {
                      const next = personas.map((item) => ({
                        ...item,
                        isDefault: item.id === p.id,
                      }));
                      void savePersonas(next)
                        .then(() => showToast(`已将「${p.name}」设为默认身份`))
                        .catch((err) => showToast(formatHostError(err, '切换默认身份失败'), true));
                    }}
                  >
                    <Avatar src={p.avatarUrl} name={p.name} size={40} />
                    <div className="inset-row-body">
                      <div className="inset-row-title">{p.name}</div>
                      <div className="inset-row-subtitle">
                        {p.description || '未填写身份描述'}
                      </div>
                    </div>
                    {active && <CheckIcon size={18} style={{ color: 'var(--apple-blue)' }} />}
                  </button>
                  <button
                    type="button"
                    className="apple-btn-plain"
                    style={{ fontSize: 14 }}
                    onClick={() => openEditor(p)}
                  >
                    编辑
                  </button>
                  {personas.length > 1 && (
                    <button
                      type="button"
                      className="apple-icon-btn"
                      style={{ color: 'var(--apple-red)' }}
                      aria-label="删除"
                      onClick={() => setPendingDelete(p)}
                    >
                      <TrashIcon size={17} />
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      <AlertDialog
        open={Boolean(pendingDelete)}
        title="删除这个身份？"
        message={`确定删除「${pendingDelete?.name ?? ''}」吗？`}
        confirmLabel="删除"
        destructive
        onCancel={() => setPendingDelete(null)}
        onConfirm={() => {
          const target = pendingDelete;
          setPendingDelete(null);
          if (target) {
            void handleDelete(target.id);
          }
        }}
      />
    </DetentSheet>
  );
}
