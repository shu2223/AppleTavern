import { useEffect, useRef, useState } from 'react';
import { formatHostError, hostBridge } from '../bridge/hostBridge.ts';
import {
  AlertDialog,
  AppleSwitch,
  DetentSheet,
  SegmentedControl,
} from '../components/ApplePrimitives.tsx';
import {
  CheckIcon,
  ChevronDownIcon,
  ChevronUpIcon,
  ImportIcon,
  PlusIcon,
  ShareIcon,
  TrashIcon,
} from '../components/Icons.tsx';
import { createDefaultDialoguePreset } from '../domain/nativeCodecs.ts';
import type {
  DialoguePreset,
  PresetPromptItem,
  PromptInjectionPosition,
  PromptRole,
} from '../domain/types.ts';
import { useApp } from '../state/AppContext.tsx';

type WorkbenchTab = 'params' | 'prompts' | 'advanced';

const MARKER_SLOT_DESCRIPTIONS: Record<string, string> = {
  worldInfoBefore: '自动插入匹配到的「角色设定前」世界书条目，保持原版触发规则。',
  worldInfoAfter: '自动插入匹配到的「角色设定后」世界书条目，补充世界观细节。',
  personaDescription: '自动插入你在「我的人设」中填写的身份描述。',
  charDescription: '自动插入当前角色卡里的背景与人设描述。',
  charPersonality: '自动插入当前角色卡里的性格关键词（套用高级模板中的性格格式）。',
  scenario: '自动插入当前角色卡里的初始场景设定（套用高级模板中的场景格式）。',
  dialogueExamples: '自动插入角色卡中的示例对话，以及设定在示例前后的世界书条目。',
  chatHistory: '自动插入最近的聊天历史记录（按上下文容量上限智能裁剪，并混排按深度插入的指令）。',
};

function clonePreset(preset: DialoguePreset): DialoguePreset {
  return {
    ...preset,
    stopStrings: [...preset.stopStrings],
    prompts: preset.prompts.map((p) => ({ ...p })),
  };
}

function ParamSliderRow({
  label,
  hint,
  value,
  min,
  max,
  step,
  decimals = 2,
  onChange,
}: {
  label: string;
  hint?: string;
  value: number;
  min: number;
  max: number;
  step: number;
  decimals?: number;
  onChange: (next: number) => void;
}) {
  const clampedForSlider = Math.min(max, Math.max(min, value));
  return (
    <div className="inset-row static">
      <div className="inset-row-body">
        <div className="preset-param-header">
          <div>
            <span className="apple-field-label" style={{ marginBottom: 0 }}>
              {label}
            </span>
            {hint && (
              <div style={{ fontSize: 11, color: 'var(--apple-label-tertiary)', marginTop: 1 }}>
                {hint}
              </div>
            )}
          </div>
          <input
            type="number"
            className="preset-param-num"
            min={min}
            max={max}
            step={step}
            value={Number.isFinite(value) ? Number(value.toFixed(decimals)) : min}
            onChange={(e) => {
              const parsed = Number(e.target.value);
              if (Number.isFinite(parsed)) {
                onChange(parsed);
              }
            }}
          />
        </div>
        <input
          type="range"
          className="apple-slider"
          min={min}
          max={max}
          step={step}
          value={clampedForSlider}
          onChange={(e) => onChange(Number(e.target.value))}
        />
      </div>
    </div>
  );
}

function roleLabel(item: PresetPromptItem): string {
  if (item.marker) return '插槽';
  switch (item.role) {
    case 'user':
      return '用户';
    case 'assistant':
      return '助手';
    default:
      return '系统';
  }
}

export function PresetsSheet({
  open,
  initialPresetName,
  onClose,
}: {
  open: boolean;
  initialPresetName?: string;
  onClose: () => void;
}) {
  const {
    presets,
    preferences,
    updatePreferences,
    savePreset,
    importPresetFiles,
    deletePreset,
    showToast,
  } = useApp();

  const [editing, setEditing] = useState<DialoguePreset | null>(null);
  const [originalName, setOriginalName] = useState<string | null>(null);
  const [tab, setTab] = useState<WorkbenchTab>('params');
  const [editingPromptIdx, setEditingPromptIdx] = useState<number | null>(null);
  const [pendingDelete, setPendingDelete] = useState<DialoguePreset | null>(null);
  const importInputRef = useRef<HTMLInputElement | null>(null);

  const activePresetName =
    preferences.activePresetName ||
    presets.find((p) => p.isDefault)?.name ||
    presets[0]?.name;

  useEffect(() => {
    if (!open) {
      setEditing(null);
      setOriginalName(null);
      setTab('params');
      setEditingPromptIdx(null);
      setPendingDelete(null);
      return;
    }
    if (initialPresetName) {
      const target = presets.find((p) => p.name === initialPresetName);
      if (target) {
        setOriginalName(target.name);
        setEditing(clonePreset(target));
        setTab('params');
        setEditingPromptIdx(null);
      }
    }
  }, [initialPresetName, open, presets]);

  const openEditor = (preset?: DialoguePreset) => {
    setOriginalName(preset ? preset.name : null);
    setEditing(
      preset
        ? clonePreset(preset)
        : createDefaultDialoguePreset('', presets.length === 0),
    );
    setTab('params');
    setEditingPromptIdx(null);
  };

  const handleImportFiles = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files ?? []);
    e.target.value = '';
    if (files.length === 0) return;
    try {
      await importPresetFiles(files);
    } catch (err) {
      showToast(formatHostError(err, '导入预设失败'), true);
    }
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
      if (initialPresetName) {
        onClose();
      } else {
        setEditing(null);
        setOriginalName(null);
        setEditingPromptIdx(null);
      }
    } catch (err) {
      showToast(formatHostError(err, '保存预设失败'), true);
    }
  };

  const updatePromptAt = (idx: number, patch: Partial<PresetPromptItem>) => {
    if (!editing) return;
    setEditing({
      ...editing,
      prompts: editing.prompts.map((item, i) => (i === idx ? { ...item, ...patch } : item)),
    });
  };

  const movePrompt = (idx: number, delta: -1 | 1) => {
    if (!editing) return;
    const nextIdx = idx + delta;
    if (nextIdx < 0 || nextIdx >= editing.prompts.length) return;
    const nextPrompts = [...editing.prompts];
    const [picked] = nextPrompts.splice(idx, 1);
    nextPrompts.splice(nextIdx, 0, picked);
    setEditing({ ...editing, prompts: nextPrompts });
  };

  const addCustomPrompt = () => {
    if (!editing) return;
    const newItem: PresetPromptItem = {
      identifier: `custom-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      name: '新自定义提示词',
      role: 'system',
      content: '',
      enabled: true,
      marker: false,
      systemPrompt: false,
      injectionPosition: 0,
      injectionDepth: 4,
      injectionOrder: 100,
      forbidOverrides: false,
    };
    const nextPrompts = [...editing.prompts, newItem];
    setEditing({ ...editing, prompts: nextPrompts });
    setEditingPromptIdx(nextPrompts.length - 1);
  };

  const deletePromptAt = (idx: number) => {
    if (!editing) return;
    setEditing({
      ...editing,
      prompts: editing.prompts.filter((_, i) => i !== idx),
    });
    setEditingPromptIdx(null);
  };

  const activePromptItem =
    editing && editingPromptIdx !== null ? (editing.prompts[editingPromptIdx] ?? null) : null;

  const sheetTitle = activePromptItem
    ? activePromptItem.name || '编辑提示词'
    : editing
      ? editing.name.trim() || '新建对话预设'
      : '对话预设';

  const closeLabel = activePromptItem
    ? '返回'
    : editing && !initialPresetName
      ? '返回'
      : '关闭';

  return (
    <DetentSheet
      open={open}
      title={sheetTitle}
      closeLabel={closeLabel}
      onClose={() => {
        if (activePromptItem) {
          setEditingPromptIdx(null);
        } else if (editing && !initialPresetName) {
          setEditing(null);
          setOriginalName(null);
          setEditingPromptIdx(null);
        } else {
          onClose();
        }
      }}
      trailing={
        activePromptItem ? (
          <button
            type="button"
            className="apple-btn-plain"
            style={{ fontWeight: 600 }}
            onClick={() => setEditingPromptIdx(null)}
          >
            完成
          </button>
        ) : editing ? (
          <button
            type="button"
            className="apple-btn-plain"
            style={{ fontWeight: 600 }}
            onClick={() => void handleSave()}
          >
            保存
          </button>
        ) : (
          <div className="sheet-header-actions">
            <button
              type="button"
              className="apple-icon-btn"
              aria-label="导入预设"
              onClick={() => importInputRef.current?.click()}
            >
              <ImportIcon size={19} />
            </button>
            <button
              type="button"
              className="apple-icon-btn"
              aria-label="新建预设"
              onClick={() => openEditor()}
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
        accept=".json,application/json"
        multiple
        style={{ display: 'none' }}
        onChange={(e) => void handleImportFiles(e)}
      />

      {activePromptItem && editingPromptIdx !== null ? (
        <>
          {activePromptItem.marker ? (
            <div className="inset-section">
              <div className="inset-section-title">内置内容插槽</div>
              <div className="inset-group">
                <div className="inset-row static">
                  <div className="inset-row-body">
                    <div className="inset-row-title">{activePromptItem.name}</div>
                    <div className="inset-row-subtitle" style={{ marginTop: 6, lineHeight: 1.5 }}>
                      {MARKER_SLOT_DESCRIPTIONS[activePromptItem.identifier] ||
                        '这是系统内置的内容占位插槽，用于在发给大模型时决定该块资料的插入位置。'}
                    </div>
                  </div>
                </div>
                <div className="inset-row static">
                  <div className="inset-row-body">
                    <div className="inset-row-title">启用此插槽</div>
                  </div>
                  <AppleSwitch
                    label={`启用 ${activePromptItem.name}`}
                    checked={activePromptItem.enabled}
                    onChange={(v) => updatePromptAt(editingPromptIdx, { enabled: v })}
                  />
                </div>
              </div>
            </div>
          ) : (
            <>
              <div className="inset-section">
                <div className="inset-section-title">条目标题与发送身份</div>
                <div className="inset-group">
                  <div className="inset-row static">
                    <div className="inset-row-body">
                      <label className="apple-field-label">提示词名称</label>
                      <input
                        type="text"
                        className="apple-field-input"
                        value={activePromptItem.name}
                        onChange={(e) =>
                          updatePromptAt(editingPromptIdx, { name: e.target.value })
                        }
                        placeholder="例如：破限指令 / 文风指导"
                      />
                    </div>
                  </div>

                  <div className="inset-row static">
                    <div className="inset-row-body">
                      <label className="apple-field-label">发送身份</label>
                      <select
                        className="apple-field-select"
                        value={activePromptItem.role}
                        onChange={(e) =>
                          updatePromptAt(editingPromptIdx, {
                            role: e.target.value as PromptRole,
                          })
                        }
                      >
                        <option value="system">系统指令</option>
                        <option value="user">用户口吻</option>
                        <option value="assistant">助手口吻</option>
                      </select>
                    </div>
                  </div>

                  <div className="inset-row static">
                    <div className="inset-row-body">
                      <div className="inset-row-title">启用这条提示词</div>
                    </div>
                    <AppleSwitch
                      label={`启用 ${activePromptItem.name}`}
                      checked={activePromptItem.enabled}
                      onChange={(v) => updatePromptAt(editingPromptIdx, { enabled: v })}
                    />
                  </div>
                </div>
              </div>

              <div className="inset-section">
                <div className="inset-section-title">插入位置</div>
                <div className="inset-group">
                  <div className="inset-row static">
                    <div className="inset-row-body">
                      <label className="apple-field-label">定位方式</label>
                      <select
                        className="apple-field-select"
                        value={activePromptItem.injectionPosition}
                        onChange={(e) =>
                          updatePromptAt(editingPromptIdx, {
                            injectionPosition: Number(e.target.value) as PromptInjectionPosition,
                          })
                        }
                      >
                        <option value={0}>按提示词列表顺序排列</option>
                        <option value={1}>插入聊天记录内部（按深度定位）</option>
                      </select>
                    </div>
                  </div>

                  {activePromptItem.injectionPosition === 1 && (
                    <>
                      <div className="inset-row static">
                        <div className="inset-row-body">
                          <label className="apple-field-label">
                            插入深度（0 表示贴在最新消息后）
                          </label>
                          <input
                            type="number"
                            min={0}
                            max={999}
                            className="apple-field-input tabular-nums"
                            value={activePromptItem.injectionDepth}
                            onChange={(e) =>
                              updatePromptAt(editingPromptIdx, {
                                injectionDepth: Math.max(0, Math.round(Number(e.target.value) || 0)),
                              })
                            }
                          />
                        </div>
                      </div>
                      <div className="inset-row static">
                        <div className="inset-row-body">
                          <label className="apple-field-label">同深度排序权重</label>
                          <input
                            type="number"
                            className="apple-field-input tabular-nums"
                            value={activePromptItem.injectionOrder}
                            onChange={(e) =>
                              updatePromptAt(editingPromptIdx, {
                                injectionOrder: Math.round(Number(e.target.value) || 0),
                              })
                            }
                          />
                        </div>
                      </div>
                    </>
                  )}

                  {(activePromptItem.identifier === 'main' ||
                    activePromptItem.identifier === 'jailbreak') && (
                    <div className="inset-row static">
                      <div className="inset-row-body">
                        <div className="inset-row-title">禁止角色卡覆盖</div>
                        <div className="inset-row-subtitle">
                          开启后将始终使用预设里的这条内容，忽略角色卡自带覆盖
                        </div>
                      </div>
                      <AppleSwitch
                        label="禁止角色卡覆盖"
                        checked={Boolean(activePromptItem.forbidOverrides)}
                        onChange={(v) =>
                          updatePromptAt(editingPromptIdx, { forbidOverrides: v })
                        }
                      />
                    </div>
                  )}
                </div>
              </div>

              <div className="inset-section">
                <div className="inset-section-title">提示词正文</div>
                <div className="inset-group">
                  <div className="inset-row static">
                    <div className="inset-row-body">
                      <textarea
                        className="apple-field-textarea"
                        style={{ minHeight: 180 }}
                        value={activePromptItem.content}
                        onChange={(e) =>
                          updatePromptAt(editingPromptIdx, { content: e.target.value })
                        }
                        placeholder="输入系统指令或引导词，可使用 {{char}}、{{user}} 等占位标签"
                      />
                    </div>
                  </div>
                </div>
              </div>

              {activePromptItem.identifier !== 'main' &&
                activePromptItem.identifier !== 'chatHistory' && (
                  <div className="inset-section">
                    <div className="inset-group">
                      <button
                        type="button"
                        className="inset-row"
                        style={{ justifyContent: 'center' }}
                        onClick={() => deletePromptAt(editingPromptIdx)}
                      >
                        <span style={{ color: 'var(--apple-red)', fontWeight: 600 }}>
                          删除这条提示词
                        </span>
                      </button>
                    </div>
                  </div>
                )}
            </>
          )}
        </>
      ) : editing ? (
        <>
          <div style={{ padding: '4px 16px 8px' }}>
            <SegmentedControl<WorkbenchTab>
              value={tab}
              onChange={setTab}
              options={[
                { value: 'params', label: '采样参数' },
                { value: 'prompts', label: '提示词编排' },
                { value: 'advanced', label: '高级模板' },
              ]}
            />
          </div>

          {tab === 'params' && (
            <>
              <div className="inset-section">
                <div className="inset-section-title">预设名称与上下文容量</div>
                <div className="inset-group">
                  <div className="inset-row static">
                    <div className="inset-row-body">
                      <label className="apple-field-label">预设名称</label>
                      <input
                        type="text"
                        className="apple-field-input"
                        value={editing.name}
                        onChange={(e) => setEditing({ ...editing, name: e.target.value })}
                        placeholder="例如：细腻沉浸文风"
                      />
                    </div>
                  </div>

                  <ParamSliderRow
                    label="上下文总长度上限"
                    hint="对话加上所有设定的总字词容量"
                    value={editing.maxContext}
                    min={1024}
                    max={200000}
                    step={512}
                    decimals={0}
                    onChange={(v) => setEditing({ ...editing, maxContext: Math.max(512, Math.round(v)) })}
                  />

                  <ParamSliderRow
                    label="单次最大回复长度"
                    hint="限制模型单次最多生成多少字词"
                    value={editing.maxTokens}
                    min={64}
                    max={32768}
                    step={64}
                    decimals={0}
                    onChange={(v) => setEditing({ ...editing, maxTokens: Math.max(1, Math.round(v)) })}
                  />
                </div>
              </div>

              <div className="inset-section">
                <div className="inset-section-title">核心采样调节</div>
                <div className="inset-group">
                  <ParamSliderRow
                    label="温度（回复创意度）"
                    hint="越高越有想象力，越低越稳重保守"
                    value={editing.temperature}
                    min={0}
                    max={2}
                    step={0.01}
                    onChange={(v) => setEditing({ ...editing, temperature: v })}
                  />
                  <ParamSliderRow
                    label="核采样比例"
                    hint="保留累计概率前多少的候选词（默认 1.00 为全保留）"
                    value={editing.topP}
                    min={0}
                    max={1}
                    step={0.01}
                    onChange={(v) => setEditing({ ...editing, topP: v })}
                  />
                  <ParamSliderRow
                    label="频率惩罚"
                    hint="抑制同一句话里高频重复相同用词"
                    value={editing.frequencyPenalty}
                    min={-2}
                    max={2}
                    step={0.01}
                    onChange={(v) => setEditing({ ...editing, frequencyPenalty: v })}
                  />
                  <ParamSliderRow
                    label="存在惩罚"
                    hint="鼓励模型引入新话题，减少原地打转"
                    value={editing.presencePenalty}
                    min={-2}
                    max={2}
                    step={0.01}
                    onChange={(v) => setEditing({ ...editing, presencePenalty: v })}
                  />
                  <ParamSliderRow
                    label="重复惩罚"
                    hint="1.00 表示不惩罚，略微调高可减少八股文复读"
                    value={editing.repetitionPenalty}
                    min={1}
                    max={2}
                    step={0.01}
                    onChange={(v) => setEditing({ ...editing, repetitionPenalty: v })}
                  />
                  <ParamSliderRow
                    label="最小概率过滤"
                    hint="过滤掉低于主选概率一定比例的冷门词（0 为关闭）"
                    value={editing.minP}
                    min={0}
                    max={1}
                    step={0.01}
                    onChange={(v) => setEditing({ ...editing, minP: v })}
                  />
                  <ParamSliderRow
                    label="候选词数量截断"
                    hint="只从概率最高的前若干个词里挑选（0 为不限）"
                    value={editing.topK}
                    min={0}
                    max={200}
                    step={1}
                    decimals={0}
                    onChange={(v) => setEditing({ ...editing, topK: Math.max(0, Math.round(v)) })}
                  />
                  <ParamSliderRow
                    label="动态概率阈值"
                    hint="按最高候选词的平方关系动态收窄候选范围（0 为关闭）"
                    value={editing.topA}
                    min={0}
                    max={1}
                    step={0.01}
                    onChange={(v) => setEditing({ ...editing, topA: v })}
                  />
                </div>
              </div>

              <div className="inset-section">
                <div className="inset-section-title">生成控制与推理设置</div>
                <div className="inset-group">
                  <div className="inset-row static">
                    <div className="inset-row-body">
                      <label className="apple-field-label">随机种子（-1 表示每次随机）</label>
                      <input
                        type="number"
                        className="apple-field-input tabular-nums"
                        value={editing.seed}
                        onChange={(e) =>
                          setEditing({
                            ...editing,
                            seed: Math.round(Number(e.target.value) || -1),
                          })
                        }
                      />
                    </div>
                  </div>

                  <div className="inset-row static">
                    <div className="inset-row-body">
                      <label className="apple-field-label">思考推理强度</label>
                      <select
                        className="apple-field-select"
                        value={editing.reasoningEffort}
                        onChange={(e) =>
                          setEditing({ ...editing, reasoningEffort: e.target.value })
                        }
                      >
                        <option value="">跟随模型默认（不指定）</option>
                        <option value="minimal">极简思考</option>
                        <option value="low">低强度</option>
                        <option value="medium">中等强度</option>
                        <option value="high">高强度</option>
                        <option value="max">最高强度</option>
                        <option value="auto">自动</option>
                      </select>
                    </div>
                  </div>

                  <div className="inset-row static">
                    <div className="inset-row-body">
                      <div className="inset-row-title">逐字流式输出</div>
                      <div className="inset-row-subtitle">关闭后将等整段回复生成完毕再一次性显示</div>
                    </div>
                    <AppleSwitch
                      label="逐字流式输出"
                      checked={editing.stream}
                      onChange={(v) => setEditing({ ...editing, stream: v })}
                    />
                  </div>

                  <div className="inset-row static">
                    <div className="inset-row-body">
                      <div className="inset-row-title">合并连续系统指令</div>
                      <div className="inset-row-subtitle">将相邻的多条系统设定合并成一整段发送</div>
                    </div>
                    <AppleSwitch
                      label="合并连续系统指令"
                      checked={editing.squashSystemMessages}
                      onChange={(v) => setEditing({ ...editing, squashSystemMessages: v })}
                    />
                  </div>

                  <div className="inset-row static">
                    <div className="inset-row-body">
                      <label className="apple-field-label">停止词（每行填写一个）</label>
                      <textarea
                        className="apple-field-textarea"
                        style={{ minHeight: 72 }}
                        value={editing.stopStrings.join('\n')}
                        onChange={(e) =>
                          setEditing({
                            ...editing,
                            stopStrings: e.target.value
                              .split(/\r?\n/)
                              .map((s) => s.trim())
                              .filter(Boolean),
                          })
                        }
                        placeholder="模型吐出这些词时立即停止继续生成"
                      />
                    </div>
                  </div>
                </div>
              </div>
            </>
          )}

          {tab === 'prompts' && (
            <div className="inset-section">
              <div
                className="inset-section-title"
                style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}
              >
                <span>提示词组装顺序（共 {editing.prompts.length} 段）</span>
                <button
                  type="button"
                  className="apple-btn-plain"
                  style={{ fontSize: 13, padding: '2px 6px', minHeight: 24 }}
                  onClick={addCustomPrompt}
                >
                  <PlusIcon size={14} /> 新增提示词
                </button>
              </div>
              <div className="inset-group">
                {editing.prompts.map((item, idx) => (
                  <div key={`${item.identifier}-${idx}`} className="inset-row">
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
                      onClick={() => setEditingPromptIdx(idx)}
                    >
                      <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                        <span className={`prompt-role-badge ${item.marker ? 'slot' : ''}`}>
                          {roleLabel(item)}
                        </span>
                        <span
                          className="inset-row-title"
                          style={{
                            overflow: 'hidden',
                            textOverflow: 'ellipsis',
                            whiteSpace: 'nowrap',
                            opacity: item.enabled ? 1 : 0.45,
                          }}
                        >
                          {item.name}
                        </span>
                      </div>
                      <div className="inset-row-subtitle" style={{ opacity: item.enabled ? 1 : 0.45 }}>
                        {item.injectionPosition === 1
                          ? `插入对话内 @深度 ${item.injectionDepth}`
                          : item.marker
                            ? '内置自动插槽'
                            : item.content.trim()
                              ? item.content.trim().slice(0, 32)
                              : '（内容为空，轻点编辑）'}
                      </div>
                    </button>

                    <div className="order-btn-group">
                      <button
                        type="button"
                        className="order-mini-btn"
                        aria-label={`上移 ${item.name}`}
                        disabled={idx === 0}
                        onClick={() => movePrompt(idx, -1)}
                      >
                        <ChevronUpIcon size={14} />
                      </button>
                      <button
                        type="button"
                        className="order-mini-btn"
                        aria-label={`下移 ${item.name}`}
                        disabled={idx === editing.prompts.length - 1}
                        onClick={() => movePrompt(idx, 1)}
                      >
                        <ChevronDownIcon size={14} />
                      </button>
                    </div>

                    <AppleSwitch
                      label={`开关 ${item.name}`}
                      checked={item.enabled}
                      onChange={(v) => updatePromptAt(idx, { enabled: v })}
                    />
                  </div>
                ))}
              </div>
              <div className="inset-section-footer">
                轻点任意一条可编辑正文、发送身份或设置插入聊天记录的深度；使用右侧箭头调整上下顺序。
              </div>
            </div>
          )}

          {tab === 'advanced' && (
            <>
              <div className="inset-section">
                <div className="inset-section-title">续写与模板格式</div>
                <div className="inset-group">
                  <div className="inset-row static">
                    <div className="inset-row-body">
                      <label className="apple-field-label">助手预填充开头（可选）</label>
                      <textarea
                        className="apple-field-textarea"
                        style={{ minHeight: 72 }}
                        value={editing.assistantPrefill}
                        onChange={(e) =>
                          setEditing({ ...editing, assistantPrefill: e.target.value })
                        }
                        placeholder="强迫模型从这段文字之后接着往下写"
                      />
                    </div>
                  </div>

                  <div className="inset-row static">
                    <div className="inset-row-body">
                      <label className="apple-field-label">继续生成提示语</label>
                      <textarea
                        className="apple-field-textarea"
                        style={{ minHeight: 64 }}
                        value={editing.continueNudgePrompt}
                        onChange={(e) =>
                          setEditing({ ...editing, continueNudgePrompt: e.target.value })
                        }
                      />
                    </div>
                  </div>

                  <div className="inset-row static">
                    <div className="inset-row-body">
                      <label className="apple-field-label">世界书包裹格式（{`{0}`} 代表条目内容）</label>
                      <input
                        type="text"
                        className="apple-field-input"
                        value={editing.wiFormat}
                        onChange={(e) => setEditing({ ...editing, wiFormat: e.target.value })}
                      />
                    </div>
                  </div>

                  <div className="inset-row static">
                    <div className="inset-row-body">
                      <label className="apple-field-label">场景包裹格式</label>
                      <input
                        type="text"
                        className="apple-field-input"
                        value={editing.scenarioFormat}
                        onChange={(e) =>
                          setEditing({ ...editing, scenarioFormat: e.target.value })
                        }
                      />
                    </div>
                  </div>

                  <div className="inset-row static">
                    <div className="inset-row-body">
                      <label className="apple-field-label">性格包裹格式</label>
                      <input
                        type="text"
                        className="apple-field-input"
                        value={editing.personalityFormat}
                        onChange={(e) =>
                          setEditing({ ...editing, personalityFormat: e.target.value })
                        }
                      />
                    </div>
                  </div>
                </div>
              </div>

              <div className="inset-section">
                <div className="inset-section-title">请求体高级微调（专家选填）</div>
                <div className="inset-group">
                  <div className="inset-row static">
                    <div className="inset-row-body">
                      <label className="apple-field-label">额外附加参数内容</label>
                      <textarea
                        className="apple-field-textarea"
                        style={{ minHeight: 64 }}
                        value={editing.customIncludeBody}
                        onChange={(e) =>
                          setEditing({ ...editing, customIncludeBody: e.target.value })
                        }
                        placeholder="留空即可，仅在服务商需要特殊字段时填写"
                      />
                    </div>
                  </div>

                  <div className="inset-row static">
                    <div className="inset-row-body">
                      <label className="apple-field-label">强制剔除参数列表</label>
                      <textarea
                        className="apple-field-textarea"
                        style={{ minHeight: 56 }}
                        value={editing.customExcludeBody}
                        onChange={(e) =>
                          setEditing({ ...editing, customExcludeBody: e.target.value })
                        }
                        placeholder="留空即可，如需屏蔽个别字段再填写"
                      />
                    </div>
                  </div>
                </div>
              </div>

              {editing.name.trim() && (
                <div className="inset-section">
                  <div className="inset-group">
                    <button
                      type="button"
                      className="inset-row"
                      onClick={() => {
                        void hostBridge
                          .exportPreset(editing)
                          .then((ok) => {
                            if (ok) showToast('已准备好原版预设文件');
                          })
                          .catch((err) =>
                            showToast(formatHostError(err, '导出预设失败'), true),
                          );
                      }}
                    >
                      <ShareIcon size={18} style={{ color: 'var(--apple-blue)' }} />
                      <div className="inset-row-body">
                        <div className="inset-row-title" style={{ color: 'var(--apple-blue)' }}>
                          导出原版预设文件
                        </div>
                      </div>
                    </button>
                  </div>
                </div>
              )}
            </>
          )}
        </>
      ) : (
        <div className="inset-section">
          <div className="inset-section-title">全部预设（点按设为默认，支持导入原版预设）</div>
          <div className="inset-group">
            {presets.map((p) => {
              const active = p.name === activePresetName;
              const enabledCount = p.prompts.filter((item) => item.enabled).length;
              return (
                <div key={p.name} className="inset-row">
                  <button
                    type="button"
                    style={{
                      flex: 1,
                      minWidth: 0,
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
                      <div className="inset-row-subtitle tabular-nums">
                        温度 {p.temperature.toFixed(2)} · 回复上限 {p.maxTokens} · {enabledCount} 段生效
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
                    调参
                  </button>
                  <button
                    type="button"
                    className="apple-icon-btn"
                    aria-label={`导出 ${p.name}`}
                    onClick={() => {
                      void hostBridge
                        .exportPreset(p)
                        .then((ok) => {
                          if (ok) showToast('已准备好预设文件');
                        })
                        .catch((err) => showToast(formatHostError(err, '导出预设失败'), true));
                    }}
                  >
                    <ShareIcon size={17} />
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
