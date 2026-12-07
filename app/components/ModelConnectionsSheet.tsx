import { useState } from 'react';
import { hostBridge } from '../bridge/hostBridge.ts';
import { AlertDialog, DetentSheet } from '../components/ApplePrimitives.tsx';
import { CheckIcon, PlusIcon, TrashIcon } from '../components/Icons.tsx';
import type { ModelConnectionProfile, ProviderSourceId } from '../domain/types.ts';
import { useApp } from '../state/AppContext.tsx';

const SOURCE_LABELS: Record<ProviderSourceId, string> = {
  openai: 'OpenAI 及兼容服务',
  claude: 'Anthropic Claude',
  makersuite: 'Google Gemini',
  openrouter: 'OpenRouter 聚合',
  deepseek: 'DeepSeek',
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
  const [pendingDelete, setPendingDelete] = useState<ModelConnectionProfile | null>(null);

  const allowedSources = (Object.keys(SOURCE_LABELS) as ProviderSourceId[]).filter(
    (s) => policy.availableSources.includes(s) || (s === 'custom' && policy.allowEndpointOverrides),
  );

  const openEditor = (conn?: ModelConnectionProfile) => {
    if (conn) {
      setEditing(conn);
      setName(conn.name);
      setSource(conn.source);
      setModel(conn.model);
      setCustomUrl(conn.customUrl ?? '');
      setApiKey('');
    } else {
      const defSource = allowedSources[0] ?? 'openai';
      setEditing({
        id: `conn-${Date.now()}`,
        name: '',
        source: defSource,
        model: defSource === 'claude' ? 'claude-3-5-sonnet-latest' : 'gpt-4o-mini',
        isActive: connections.length === 0,
      });
      setName('');
      setSource(defSource);
      setModel(defSource === 'claude' ? 'claude-3-5-sonnet-latest' : 'gpt-4o-mini');
      setCustomUrl('');
      setApiKey('');
    }
  };

  const handleSave = async () => {
    if (!editing) return;
    if (!model.trim()) {
      showToast('请填写模型名称', true);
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
    try {
      await saveConnection(profile, apiKey);
      showToast('已保存并启用该连接方案');
      setEditing(null);
    } catch (err) {
      showToast(err instanceof Error ? err.message : '保存连接失败', true);
    }
  };

  const handleTest = async () => {
    if (!editing) return;
    setTesting(true);
    try {
      await hostBridge.testConnection({
        ...editing,
        source,
        model: model.trim(),
        customUrl: source === 'custom' ? customUrl.trim() : undefined,
      });
      showToast('连接畅通，可以正常对话');
    } catch (err) {
      showToast(err instanceof Error ? err.message : '测通失败，请检查密钥与地址', true);
    } finally {
      setTesting(false);
    }
  };

  return (
    <DetentSheet
      open={open}
      title={editing ? '配置大模型' : '模型与通行密钥'}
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
                    onChange={(e) => setSource(e.target.value as ProviderSourceId)}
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
                  <label className="apple-field-label">模型名称</label>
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
                    通行密钥{editing.secretId ? '（留空则保持原密钥）' : ''}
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
              {testing ? '正在测试连接…' : '一键测通'}
            </button>
          </div>
        </>
      ) : (
        <div className="inset-section">
          <div className="inset-section-title">已保存的连接方案（点按切换）</div>
          <div className="inset-group">
            {connections.map((conn) => {
              const active = conn.id === preferences.activeConnectionId || conn.isActive;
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
          if (pendingDelete) void deleteConnection(pendingDelete.id);
          setPendingDelete(null);
        }}
      />
    </DetentSheet>
  );
}
