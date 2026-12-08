import { useEffect, useState } from 'react';
import { formatHostError } from '../bridge/hostBridge.ts';
import { AlertDialog, DetentSheet } from '../components/ApplePrimitives.tsx';
import { CheckIcon, PlusIcon, TrashIcon } from '../components/Icons.tsx';
import type { DialoguePreset } from '../domain/types.ts';
import { useApp } from '../state/AppContext.tsx';

export function PresetsSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { presets, preferences, updatePreferences, savePreset, deletePreset, showToast } = useApp();

  const [editing, setEditing] = useState<DialoguePreset | null>(null);
  const [originalName, setOriginalName] = useState<string | null>(null);
  const [pendingDelete, setPendingDelete] = useState<DialoguePreset | null>(null);

  useEffect(() => {
    if (!open) {
      setEditing(null);
      setOriginalName(null);
      setPendingDelete(null);
    }
  }, [open]);

  const activePresetName =
    preferences.activePresetName ||
    presets.find((p) => p.isDefault)?.name ||
    presets[0]?.name;

  const openEditor = (preset?: DialoguePreset) => {
    setOriginalName(preset ? preset.name : null);
    setEditing(
      preset
        ? { ...preset }
        : {
            name: '',
            systemPrompt: '请自然、细腻地扮演 {{char}}，与 {{user}} 进行一对一沉浸式对话。',
            temperature: 0.85,
            maxTokens: 1200,
            contextTurns: 24,
            isDefault: presets.length === 0,
          },
    );
  };

  const handleSave = async () => {
    const trimmedName = editing?.name.trim() ?? '';
    if (!editing || !trimmedName) {
      showToast('请填写预设名称', true);
      return;
    }
    if (
      presets.some(
        (p) =>
          p.name.trim().toLowerCase() === trimmedName.toLowerCase() &&
          p.name !== originalName,
      )
    ) {
      showToast('已有同名预设，请换一个名称', true);
      return;
    }
    try {
      await savePreset(
        {
          ...editing,
          name: trimmedName,
          isDefault:
            editing.isDefault ||
            presets.length === 0 ||
            (Boolean(originalName) && activePresetName === originalName),
        },
        originalName ?? undefined,
      );
      showToast('已保存对话预设');
      setEditing(null);
      setOriginalName(null);
    } catch (err) {
      showToast(formatHostError(err, '保存预设失败'), true);
    }
  };

  return (
    <DetentSheet
      open={open}
      title={editing ? '编辑对话预设' : '对话预设'}
      closeLabel={editing ? '返回' : '关闭'}
      onClose={() => {
        if (editing) {
          setEditing(null);
          setOriginalName(null);
        } else {
          onClose();
        }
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
            aria-label="新建预设"
            onClick={() => openEditor()}
          >
            <PlusIcon size={20} />
          </button>
        )
      }
    >
      {editing ? (
        <>
          <div className="inset-section">
            <div className="inset-section-title">预设名称与系统指导语</div>
            <div className="inset-group">
              <div className="inset-row static">
                <div className="inset-row-body">
                  <label className="apple-field-label">预设名称</label>
                  <input
                    type="text"
                    className="apple-field-input"
                    value={editing.name}
                    onChange={(e) => setEditing({ ...editing, name: e.target.value })}
                    placeholder="例如：温柔细腻日常"
                  />
                </div>
              </div>
              <div className="inset-row static">
                <div className="inset-row-body">
                  <label className="apple-field-label">核心系统指导语</label>
                  <textarea
                    className="apple-field-textarea"
                    style={{ minHeight: 110 }}
                    value={editing.systemPrompt}
                    onChange={(e) => setEditing({ ...editing, systemPrompt: e.target.value })}
                    placeholder="告诉模型你偏好的文风、视角与回复节奏"
                  />
                </div>
              </div>
            </div>
          </div>

          <div className="inset-section">
            <div className="inset-section-title">常用调节</div>
            <div className="inset-group">
              <div className="inset-row static">
                <div className="inset-row-body">
                  <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                    <span className="apple-field-label">回复创意度</span>
                    <span className="tabular-nums" style={{ fontSize: 13 }}>
                      {editing.temperature.toFixed(2)}
                    </span>
                  </div>
                  <input
                    type="range"
                    className="apple-slider"
                    min={0.1}
                    max={1.5}
                    step={0.05}
                    value={editing.temperature}
                    onChange={(e) =>
                      setEditing({ ...editing, temperature: Number(e.target.value) })
                    }
                  />
                </div>
              </div>

              <div className="inset-row static">
                <div className="inset-row-body">
                  <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                    <span className="apple-field-label">单次最大回复长度</span>
                    <span className="tabular-nums" style={{ fontSize: 13 }}>
                      {editing.maxTokens} 字词量
                    </span>
                  </div>
                  <input
                    type="range"
                    className="apple-slider"
                    min={200}
                    max={4000}
                    step={100}
                    value={editing.maxTokens}
                    onChange={(e) =>
                      setEditing({ ...editing, maxTokens: Number(e.target.value) })
                    }
                  />
                </div>
              </div>

              <div className="inset-row static">
                <div className="inset-row-body">
                  <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                    <span className="apple-field-label">携带历史对话轮数</span>
                    <span className="tabular-nums" style={{ fontSize: 13 }}>
                      最近 {editing.contextTurns} 条
                    </span>
                  </div>
                  <input
                    type="range"
                    className="apple-slider"
                    min={4}
                    max={60}
                    step={2}
                    value={editing.contextTurns}
                    onChange={(e) =>
                      setEditing({ ...editing, contextTurns: Number(e.target.value) })
                    }
                  />
                </div>
              </div>
            </div>
          </div>
        </>
      ) : (
        <div className="inset-section">
          <div className="inset-section-title">全部预设（点按设为默认）</div>
          <div className="inset-group">
            {presets.map((p) => {
              const active = p.name === activePresetName;
              return (
                <div key={p.name} className="inset-row">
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
                      gap: 10,
                      cursor: 'pointer',
                    }}
                    onClick={() => {
                      void updatePreferences({ activePresetName: p.name }).then(() =>
                        showToast(`已设为默认预设「${p.name}」`),
                      );
                    }}
                  >
                    <div className="inset-row-body">
                      <div className="inset-row-title">{p.name}</div>
                      <div className="inset-row-subtitle">
                        创意度 {p.temperature.toFixed(2)} · 历史 {p.contextTurns} 条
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
                  {presets.length > 1 && (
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
        title="删除这套预设？"
        message={`确定删除「${pendingDelete?.name ?? ''}」吗？`}
        confirmLabel="删除"
        destructive
        onCancel={() => setPendingDelete(null)}
        onConfirm={() => {
          const target = pendingDelete;
          setPendingDelete(null);
          if (target) {
            void deletePreset(target.name).catch((err) =>
              showToast(formatHostError(err, '删除预设失败'), true),
            );
          }
        }}
      />
    </DetentSheet>
  );
}
