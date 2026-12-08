import { useEffect, useState } from 'react';
import { formatHostError, hostBridge } from '../bridge/hostBridge.ts';
import { AppleSwitch, Avatar, DetentSheet } from '../components/ApplePrimitives.tsx';
import { BranchIcon, CheckIcon, PhotoIcon, PlusIcon, ShareIcon, SlidersIcon } from '../components/Icons.tsx';
import { PresetsSheet } from '../components/PresetsSheet.tsx';
import { formatTimeShort } from '../domain/chatSerializer.ts';
import type { CharacterCard, ChatSession } from '../domain/types.ts';
import { useApp } from '../state/AppContext.tsx';

export function ChatControlSheet({
  open,
  session,
  character,
  onClose,
  onUpdateSession,
  onSwitchBranch,
  onNewBranch,
}: {
  open: boolean;
  session: ChatSession;
  character: CharacterCard;
  onClose: () => void;
  onUpdateSession: (next: ChatSession) => Promise<void>;
  onSwitchBranch: (branch: ChatSession) => void;
  onNewBranch: () => void;
}) {
  const { personas, worldBooks, presets, preferences, showToast } = useApp();
  const [branches, setBranches] = useState<ChatSession[]>([]);
  const [presetEditorOpen, setPresetEditorOpen] = useState(false);

  useEffect(() => {
    if (!open) return;
    void hostBridge
      .getCharacterChats(character.id)
      .then(setBranches)
      .catch(() => setBranches([session]));
  }, [character.id, open, session]);

  const activePersonaName =
    session.personaName ||
    personas.find((p) => p.id === preferences.activePersonaId)?.name ||
    personas[0]?.name ||
    '我';

  const activePresetName = session.presetName || preferences.activePresetName || presets[0]?.name || '';

  const activeWorldSet = new Set(
    session.worldBooks ?? [
      ...preferences.enabledWorldBooks,
      ...(character.linkedWorldBook ? [character.linkedWorldBook] : []),
    ],
  );

  const handlePickWallpaper = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        void onUpdateSession({ ...session, wallpaperUrl: reader.result });
        showToast('已更换本场氛围壁纸');
      }
    };
    reader.readAsDataURL(file);
  };

  const handleExportChat = () => {
    void hostBridge
      .exportChat(session, `${character.name}-${session.fileName}`)
      .then((delivered) => {
        if (delivered) {
          showToast('已调起分享菜单');
        }
      })
      .catch((err) => showToast(formatHostError(err, '导出聊天记录失败'), true));
  };

  return (
    <DetentSheet open={open} title="本场对话控制台" onClose={onClose}>
      {/* Character Summary */}
      <div style={{ display: 'flex', alignItems: 'center', gap: 14, padding: '6px 20px 14px' }}>
        <Avatar src={character.avatarUrl} name={character.name} size={56} rounded={16} />
        <div style={{ minWidth: 0, flex: 1 }}>
          <div style={{ fontSize: 18, fontWeight: 600 }}>{character.name}</div>
          <div style={{ fontSize: 13, color: 'var(--apple-label-secondary)', marginTop: 2 }}>
            {character.tagline || '一对一沉浸对话'}
          </div>
        </div>
      </div>

      {/* Chat Branches */}
      <div className="inset-section">
        <div
          className="inset-section-title"
          style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}
        >
          <span>历史对话分支（{branches.length}）</span>
          <button
            type="button"
            className="apple-btn-plain"
            style={{ fontSize: 13, padding: '2px 6px', minHeight: 24 }}
            onClick={() => {
              onClose();
              onNewBranch();
            }}
          >
            <PlusIcon size={14} /> 新建分支
          </button>
        </div>
        <div className="inset-group">
          {branches.map((b) => {
            const isCurrent = b.fileName === session.fileName;
            const last = b.messages[b.messages.length - 1];
            return (
              <button
                key={b.fileName}
                type="button"
                className="inset-row"
                onClick={() => {
                  onSwitchBranch(b);
                  onClose();
                }}
              >
                <BranchIcon size={17} style={{ color: 'var(--apple-blue)', flexShrink: 0 }} />
                <div className="inset-row-body">
                  <div className="inset-row-title">
                    {last?.content?.slice(0, 26) || '空对话分支'}
                  </div>
                  <div className="inset-row-subtitle tabular-nums">
                    {b.messages.length} 条消息 · {formatTimeShort(b.createDate)}
                  </div>
                </div>
                {isCurrent && <CheckIcon size={18} style={{ color: 'var(--apple-blue)' }} />}
              </button>
            );
          })}
        </div>
      </div>

      {/* Current Persona */}
      <div className="inset-section">
        <div className="inset-section-title">本场我的身份</div>
        <div className="inset-group">
          <div className="inset-row static">
            <select
              className="apple-field-select"
              value={activePersonaName}
              onChange={(e) => {
                void onUpdateSession({
                  ...session,
                  personaName: e.target.value,
                  userName: e.target.value,
                });
                showToast(`本场身份已切换为「${e.target.value}」`);
              }}
            >
              {personas.map((p) => (
                <option key={p.id} value={p.name}>
                  {p.name}
                  {p.description ? ` · ${p.description.slice(0, 18)}` : ''}
                </option>
              ))}
            </select>
          </div>
        </div>
      </div>

      {/* World Info Switches */}
      {worldBooks.length > 0 && (
        <div className="inset-section">
          <div className="inset-section-title">本场生效的世界书</div>
          <div className="inset-group">
            {worldBooks.map((wb) => {
              const checked = activeWorldSet.has(wb.name);
              return (
                <div key={wb.name} className="inset-row static">
                  <div className="inset-row-body">
                    <div className="inset-row-title">
                      {wb.name}
                      {wb.name === character.linkedWorldBook ? '（角色绑定）' : ''}
                    </div>
                    <div className="inset-row-subtitle">{wb.entries.length} 条设定</div>
                  </div>
                  <AppleSwitch
                    label={`本场启用 ${wb.name}`}
                    checked={checked}
                    onChange={(nextChecked) => {
                      const nextSet = new Set(activeWorldSet);
                      if (nextChecked) nextSet.add(wb.name);
                      else nextSet.delete(wb.name);
                      void onUpdateSession({ ...session, worldBooks: [...nextSet] });
                    }}
                  />
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Dialogue Preset */}
      <div className="inset-section">
        <div className="inset-section-title">本场对话预设</div>
        <div className="inset-group">
          <div className="inset-row static">
            <select
              className="apple-field-select"
              style={{ flex: 1 }}
              value={activePresetName}
              onChange={(e) => {
                void onUpdateSession({ ...session, presetName: e.target.value });
                showToast(`本场已切换预设「${e.target.value}」`);
              }}
            >
              {presets.map((p) => (
                <option key={p.name} value={p.name}>
                  {p.name}
                </option>
              ))}
            </select>
            <button
              type="button"
              className="apple-btn-plain"
              style={{ fontSize: 14, flexShrink: 0 }}
              onClick={() => setPresetEditorOpen(true)}
            >
              <SlidersIcon size={15} />
              调参
            </button>
          </div>
        </div>
      </div>

      {/* Wallpaper & Export */}
      <div className="inset-section">
        <div className="inset-section-title">氛围与记录</div>
        <div className="inset-group">
          <label className="inset-row" style={{ cursor: 'pointer' }}>
            <PhotoIcon size={18} style={{ color: 'var(--apple-blue)' }} />
            <div className="inset-row-body">
              <div className="inset-row-title">更换氛围壁纸</div>
            </div>
            <input
              type="file"
              accept="image/*"
              style={{ display: 'none' }}
              onChange={handlePickWallpaper}
            />
          </label>
          {session.wallpaperUrl && (
            <button
              type="button"
              className="inset-row"
              onClick={() => {
                void onUpdateSession({ ...session, wallpaperUrl: undefined });
                showToast('已恢复纯净背景');
              }}
            >
              <div className="inset-row-body">
                <div className="inset-row-title" style={{ color: 'var(--apple-red)' }}>
                  清除氛围壁纸
                </div>
              </div>
            </button>
          )}
          <button type="button" className="inset-row" onClick={handleExportChat}>
            <ShareIcon size={18} style={{ color: 'var(--apple-blue)' }} />
            <div className="inset-row-body">
              <div className="inset-row-title">导出本场聊天记录</div>
            </div>
          </button>
        </div>
      </div>

      <PresetsSheet
        open={presetEditorOpen}
        initialPresetName={activePresetName}
        onClose={() => setPresetEditorOpen(false)}
      />
    </DetentSheet>
  );
}
