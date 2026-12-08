import { useEffect, useState } from 'react';
import {
  defaultModelForSource,
  formatHostError,
  hostBridge,
  PROVIDER_SECRET_KEYS,
} from '../bridge/hostBridge.ts';
import { AlertDialog, DetentSheet } from '../components/ApplePrimitives.tsx';
import { CheckIcon, PlusIcon, SearchIcon, TrashIcon, XMarkIcon } from '../components/Icons.tsx';
import type {
  ModelConnectionProfile,
  ProviderModelCandidate,
  ProviderSourceId,
} from '../domain/types.ts';
import { useApp } from '../state/AppContext.tsx';

const SOURCE_LABELS: Record<ProviderSourceId, string> = {
  openai: 'OpenAI 及兼容服务',
  claude: 'Anthropic Claude',
  makersuite: 'Google Gemini',
  openrouter: 'OpenRouter 聚合',
  deepseek: 'DeepSeek',
  nanogpt: 'NanoGPT',
  custom: '自定义接入地址',
};

export function ModelConnectionsSheet({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  const {
    connections,
    preferences,
    policy,
    updatePreferences,
    saveConnection,
    deleteConnection,
    showToast,
  } = useApp();

  const [editing, setEditing] = useState<ModelConnectionProfile | null>(null);
  const [name, setName] = useState('');
  const [source, setSource] = useState<ProviderSourceId>('openai');
  const [model, setModel] = useState('gpt-4o-mini');
  const [customUrl, setCustomUrl] = useState('');
  const [apiKey, setApiKey] = useState('');
  const [testing, setTesting] = useState(false);
  const [saving, setSaving] = useState(false);
  const [pendingDelete, setPendingDelete] = useState<ModelConnectionProfile | null>(null);
  const [modelCandidates, setModelCandidates] = useState<ProviderModelCandidate[]>([]);
  const [modelSearch, setModelSearch] = useState('');

  useEffect(() => {
    if (!open) {
      setEditing(null);
      setPendingDelete(null);
      setModelCandidates([]);
      setModelSearch('');
    }
  }, [open]);

  const allowedSources = (Object.keys(SOURCE_LABELS) as ProviderSourceId[]).filter(
    (s) => policy.availableSources.includes(s) || (s === 'custom' && policy.allowEndpointOverrides),
  );

  const activeConnectionId =
    preferences.activeConnectionId ||
    connections.find((c) => c.isActive)?.id ||
    connections[0]?.id;

  const openEditor = (conn?: ModelConnectionProfile) => {
    setModelCandidates([]);
    setModelSearch('');
    if (conn) {
      setEditing(conn);
      setName(conn.name);
      setSource(conn.source);
      setModel(conn.model);
      setCustomUrl(conn.customUrl ?? '');
      setApiKey('');
    } else {
      const defSource = allowedSources[0] ?? 'openai';
      const defModel = defaultModelForSource(defSource);
      setEditing({
        id: `conn-${Date.now()}`,
        name: '',
        source: defSource,
        model: defModel,
        isActive: connections.length === 0,
      });
      setName('');
      setSource(defSource);
      setModel(defModel);
      setCustomUrl('');
      setApiKey('');
    }
  };

  const handleSourceChange = (nextSource: ProviderSourceId) => {
    setSource(nextSource);
    setModelCandidates([]);
    setModelSearch('');
    if (!model.trim() || model.trim() === defaultModelForSource(source)) {
      setModel(defaultModelForSource(nextSource));
    }
  };

  const hasMatchingSavedSecret =
    Boolean(editing?.secretId) &&
    (!editing?.secretKey || editing.secretKey === PROVIDER_SECRET_KEYS[source]);

  const handleSave = async () => {
    if (!editing || saving) return;
    if (!model.trim()) {
      showToast('请填写模型名称', true);
      return;
    }
    if (source === 'custom' && !customUrl.trim()) {
      showToast('请填写兼容接入地址', true);
      return;
    }
    if (source !== 'custom' && !apiKey.trim() && !hasMatchingSavedSecret) {
      showToast('请填写通行密钥', true);
      return;
    }
    const profile: ModelConnectionProfile = {
      ...editing,
      name: name.trim() || `${SOURCE_LABELS[source]} · ${model.trim()}`,
      source,
      model: model.trim(),
      customUrl: source === 'custom' ? customUrl.trim() : undefined,
      isActive: true,
    };
    setSaving(true);
    try {
      await saveConnection(profile, apiKey);
      showToast('已保存并启用该连接方案');
      setEditing(null);
    } catch (err) {
      showToast(formatHostError(err, '保存连接失败'), true);
    } finally {
      setSaving(false);
    }
  };

  const handleTest = async () => {
    if (!editing || testing) return;
    if (source === 'custom' && !customUrl.trim()) {
      showToast('请填写兼容接入地址', true);
      return;
    }
    setTesting(true);
    try {
      const profile: ModelConnectionProfile = {
        ...editing,
        name: name.trim() || `${SOURCE_LABELS[source]} · ${model.trim()}`,
        source,
        model: model.trim(),
        customUrl: source === 'custom' ? customUrl.trim() : undefined,
      };
      const res = await hostBridge.testConnection(profile, apiKey);
      if (res.secretId) {
        setEditing((prev) =>
          prev
            ? {
                ...prev,
                secretId: res.secretId,
                secretKey: res.secretKey,
                apiKeyHint: '已安全保存密钥',
              }
            : prev,
        );
        setApiKey('');
      }
      setModelCandidates(res.models);
      setModelSearch('');
      if (res.models.length > 0) {
        showToast(`连接畅通，已拉取 ${res.models.length} 个可选模型`);
      } else {
        showToast('连接畅通，服务商未返回模型列表，可手动填写模型名称');
      }
    } catch (err) {
      showToast(formatHostError(err, '测通失败，请检查密钥与地址'), true);
    } finally {
      setTesting(false);
    }
  };

  return (
    <DetentSheet
      open={open}
      title={editing ? '配置大模型' : '模型与通行密钥'}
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
            disabled={saving}
            onClick={() => void handleSave()}
          >
            {saving ? '保存中' : '保存'}
          </button>
        ) : (
          <button
            type="button"
            className="apple-icon-btn"
            aria-label="新增模型配置"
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
            <div className="inset-section-title">服务商与模型</div>
            <div className="inset-group">
              <div className="inset-row static">
                <div className="inset-row-body">
                  <label className="apple-field-label">方案名称（可选）</label>
                  <input
                    type="text"
                    className="apple-field-input"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="例如：日常主力模型"
                  />
                </div>
              </div>
              <div className="inset-row static">
                <div className="inset-row-body">
                  <label className="apple-field-label">服务商</label>
                  <select
                    className="apple-field-select"
                    value={source}
                    onChange={(e) => handleSourceChange(e.target.value as ProviderSourceId)}
                  >
                    {allowedSources.map((s) => (
                      <option key={s} value={s}>
                        {SOURCE_LABELS[s]}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
              <div className="inset-row static">
                <div className="inset-row-body">
                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: 8,
                    }}
                  >
                    <label className="apple-field-label" style={{ marginBottom: 0 }}>
                      模型名称
                    </label>
                    <button
                      type="button"
                      className="apple-btn-plain"
                      style={{ fontSize: 13, padding: 0, height: 'auto' }}
                      disabled={testing}
                      onClick={() => void handleTest()}
                    >
                      {testing ? '拉取中…' : '拉取候选模型'}
                    </button>
                  </div>
                  <input
                    type="text"
                    className="apple-field-input"
                    value={model}
                    onChange={(e) => setModel(e.target.value)}
                    placeholder="例如：gpt-4o-mini"
                  />
                </div>
              </div>
              {source === 'custom' && policy.allowEndpointOverrides && (
                <div className="inset-row static">
                  <div className="inset-row-body">
                    <label className="apple-field-label">兼容接入地址</label>
                    <input
                      type="url"
                      className="apple-field-input"
                      value={customUrl}
                      onChange={(e) => setCustomUrl(e.target.value)}
                      placeholder="https://example.com/v1"
                    />
                  </div>
                </div>
              )}
              <div className="inset-row static">
                <div className="inset-row-body">
                  <label className="apple-field-label">
                    通行密钥{hasMatchingSavedSecret ? '（留空则保持原密钥）' : ''}
                  </label>
                  <input
                    type="password"
                    className="apple-field-input"
                    value={apiKey}
                    onChange={(e) => setApiKey(e.target.value)}
                    placeholder="粘贴你的访问密钥"
                  />
                </div>
              </div>
            </div>
          </div>

          <div style={{ padding: '8px 16px' }}>
            <button
              type="button"
              className="apple-btn-secondary"
              style={{ width: '100%' }}
              disabled={testing}
              onClick={() => void handleTest()}
            >
              {testing ? '正在测通并拉取模型…' : '一键测通并拉取模型'}
            </button>
          </div>

          {modelCandidates.length > 0 && (() => {
            const q = modelSearch.trim().toLowerCase();
            const filtered = q
              ? modelCandidates.filter(
                  (c) =>
                    c.id.toLowerCase().includes(q) ||
                    (c.label && c.label.toLowerCase().includes(q)),
                )
              : modelCandidates;
            const visible = filtered.slice(0, 60);

            return (
              <div className="inset-section">
                <div className="inset-section-title tabular-nums">
                  服务商可选模型（共 {modelCandidates.length} 个）
                </div>
                <div style={{ padding: '0 0 8px' }}>
                  <div className="ios-search-field">
                    <SearchIcon size={16} style={{ color: 'var(--apple-label-secondary)', flexShrink: 0 }} />
                    <input
                      type="text"
                      className="ios-search-input"
                      value={modelSearch}
                      onChange={(e) => setModelSearch(e.target.value)}
                      placeholder="搜索模型名称，例如 deepseek、claude…"
                    />
                    {modelSearch && (
                      <button
                        type="button"
                        className="ios-clear-btn"
                        aria-label="清除搜索"
                        onClick={() => setModelSearch('')}
                      >
                        <XMarkIcon size={12} />
                      </button>
                    )}
                  </div>
                </div>
                <div className="inset-group" style={{ maxHeight: 280, overflowY: 'auto' }}>
                  {visible.map((candidate) => {
                    const selected = candidate.id === model.trim();
                    return (
                      <button
                        key={candidate.id}
                        type="button"
                        className="inset-row"
                        onClick={() => setModel(candidate.id)}
                      >
                        <div className="inset-row-body">
                          <div
                            className="inset-row-title"
                            style={{ wordBreak: 'break-all', fontSize: 15 }}
                          >
                            {candidate.id}
                          </div>
                          {candidate.label && (
                            <div className="inset-row-subtitle">{candidate.label}</div>
                          )}
                        </div>
                        {selected && (
                          <CheckIcon size={17} style={{ color: 'var(--apple-blue)', flexShrink: 0 }} />
                        )}
                      </button>
                    );
                  })}
                  {visible.length === 0 && (
                    <div className="inset-row static">
                      <div className="inset-row-subtitle">
                        未找到匹配的模型，可直接在上方的输入框手动填写。
                      </div>
                    </div>
                  )}
                </div>
                {filtered.length > 60 && (
                  <div className="inset-section-footer">
                    当前仅展示前 60 个匹配项，继续输入关键词可快速缩小范围。
                  </div>
                )}
              </div>
            );
          })()}
        </>
      ) : (
        <div className="inset-section">
          <div className="inset-section-title">已保存的连接方案（点按切换）</div>
          <div className="inset-group">
            {connections.map((conn) => {
              const active = conn.id === activeConnectionId;
              return (
                <div key={conn.id} className="inset-row">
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
                      void updatePreferences({ activeConnectionId: conn.id }).then(() =>
                        showToast(`已切换至「${conn.name}」`),
                      );
                    }}
                  >
                    <div className="inset-row-body">
                      <div className="inset-row-title">{conn.name}</div>
                      <div className="inset-row-subtitle">
                        {SOURCE_LABELS[conn.source] ?? conn.source} · {conn.model}
                      </div>
                    </div>
                    {active && <CheckIcon size={18} style={{ color: 'var(--apple-blue)' }} />}
                  </button>
                  <button
                    type="button"
                    className="apple-btn-plain"
                    style={{ fontSize: 14 }}
                    onClick={() => openEditor(conn)}
                  >
                    编辑
                  </button>
                  <button
                    type="button"
                    className="apple-icon-btn"
                    style={{ color: 'var(--apple-red)' }}
                    aria-label="删除"
                    onClick={() => setPendingDelete(conn)}
                  >
                    <TrashIcon size={17} />
                  </button>
                </div>
              );
            })}
            {connections.length === 0 && (
              <div className="inset-row static">
                <div className="inset-row-subtitle">
                  还没有连接任何大模型，点右上角「+」添加一套方案。
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      <AlertDialog
        open={Boolean(pendingDelete)}
        title="删除连接方案？"
        message={`确定删除「${pendingDelete?.name ?? ''}」吗？`}
        confirmLabel="删除"
        destructive
        onCancel={() => setPendingDelete(null)}
        onConfirm={() => {
          const target = pendingDelete;
          setPendingDelete(null);
          if (target) {
            void deleteConnection(target.id).catch((err) =>
              showToast(formatHostError(err, '删除连接失败'), true),
            );
          }
        }}
      />
    </DetentSheet>
  );
}
