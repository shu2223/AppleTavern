import { useEffect, useState } from 'react';
import { formatHostError } from '../bridge/hostBridge.ts';
import { Avatar, DetentSheet } from '../components/ApplePrimitives.tsx';
import { ChevronRightIcon } from '../components/Icons.tsx';
import { WorldInfoSheet } from '../components/WorldInfoSheet.tsx';
import type { CharacterCard } from '../domain/types.ts';
import { useApp } from '../state/AppContext.tsx';

export function CharacterEditorSheet({
  open,
  character,
  onClose,
}: {
  open: boolean;
  character: CharacterCard | null;
  onClose: () => void;
}) {
  const { saveCharacter, worldBooks, showToast } = useApp();

  const [name, setName] = useState('');
  const [tagline, setTagline] = useState('');
  const [description, setDescription] = useState('');
  const [personality, setPersonality] = useState('');
  const [scenario, setScenario] = useState('');
  const [firstMessage, setFirstMessage] = useState('');
  const [altGreeting, setAltGreeting] = useState('');
  const [mesExample, setMesExample] = useState('');
  const [systemPrompt, setSystemPrompt] = useState('');
  const [postHistoryInstructions, setPostHistoryInstructions] = useState('');
  const [linkedWorldBook, setLinkedWorldBook] = useState('');
  const [worldSheetOpen, setWorldSheetOpen] = useState(false);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
    setName(character?.name ?? '');
    setTagline(character?.tagline ?? '');
    setDescription(character?.description ?? '');
    setPersonality(character?.personality ?? '');
    setScenario(character?.scenario ?? '');
    setFirstMessage(character?.firstMessage ?? '');
    setAltGreeting(character?.alternateGreetings?.[0] ?? '');
    setMesExample(character?.mesExample ?? '');
    setSystemPrompt(character?.systemPrompt ?? '');
    setPostHistoryInstructions(character?.postHistoryInstructions ?? '');
    setLinkedWorldBook(character?.linkedWorldBook ?? '');
  }, [character, open]);

  const handleSave = async () => {
    if (!name.trim()) {
      showToast('请填写角色名称', true);
      return;
    }
    const remainingAlt = character?.alternateGreetings?.slice(1) ?? [];
    const nextAltGreetings = altGreeting.trim()
      ? [altGreeting.trim(), ...remainingAlt]
      : remainingAlt;
    setSaving(true);
    try {
      await saveCharacter({
        id: character?.id ?? '',
        name: name.trim(),
        tagline: tagline.trim(),
        description: description.trim(),
        personality: personality.trim(),
        scenario: scenario.trim(),
        firstMessage: firstMessage.trim(),
        alternateGreetings: nextAltGreetings,
        mesExample: mesExample.trim(),
        systemPrompt: systemPrompt.trim(),
        postHistoryInstructions: postHistoryInstructions.trim(),
        fav: character?.fav ?? false,
        linkedWorldBook,
        avatarUrl: character?.avatarUrl ?? '',
        dateLastChat: character?.dateLastChat ?? Date.now(),
        rawCardJson: character?.rawCardJson,
        regexScripts: character?.regexScripts,
      });
      showToast(character ? '已更新角色卡' : '已创建新角色');
      onClose();
    } catch (err) {
      showToast(formatHostError(err, '保存角色失败'), true);
    } finally {
      setSaving(false);
    }
  };

  return (
    <DetentSheet
      open={open}
      title={character ? '编辑角色卡' : '新建角色'}
      onClose={onClose}
      trailing={
        <button
          type="button"
          className="apple-btn-plain"
          style={{ fontWeight: 600 }}
          disabled={saving}
          onClick={() => void handleSave()}
        >
          {saving ? '保存中' : '保存'}
        </button>
      }
    >
      <div style={{ display: 'flex', justifyContent: 'center', padding: '8px 0 14px' }}>
        <Avatar src={character?.avatarUrl} name={name || '新角色'} size={80} rounded={22} />
      </div>

      <div className="inset-section">
        <div className="inset-section-title">基本信息</div>
        <div className="inset-group">
          <div className="inset-row static">
            <div className="inset-row-body">
              <label className="apple-field-label">角色名称</label>
              <input
                type="text"
                className="apple-field-input"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="例如：塞拉菲娜"
              />
            </div>
          </div>
          <div className="inset-row static">
            <div className="inset-row-body">
              <label className="apple-field-label">一句话简介</label>
              <input
                type="text"
                className="apple-field-input"
                value={tagline}
                onChange={(e) => setTagline(e.target.value)}
                placeholder="展示在角色卡片下方"
              />
            </div>
          </div>
        </div>
      </div>

      <div className="inset-section">
        <div className="inset-section-title">核心设定</div>
        <div className="inset-group">
          <div className="inset-row static">
            <div className="inset-row-body">
              <label className="apple-field-label">背景与人设描述</label>
              <textarea
                className="apple-field-textarea"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="角色的性格、经历、说话方式..."
              />
            </div>
          </div>
          <div className="inset-row static">
            <div className="inset-row-body">
              <label className="apple-field-label">性格关键词</label>
              <input
                type="text"
                className="apple-field-input"
                value={personality}
                onChange={(e) => setPersonality(e.target.value)}
                placeholder="例如：温柔、克制、幽默"
              />
            </div>
          </div>
          <div className="inset-row static">
            <div className="inset-row-body">
              <label className="apple-field-label">初始场景</label>
              <textarea
                className="apple-field-textarea"
                style={{ minHeight: 64 }}
                value={scenario}
                onChange={(e) => setScenario(e.target.value)}
                placeholder="故事开始时你们所处的环境"
              />
            </div>
          </div>
        </div>
      </div>

      <div className="inset-section">
        <div className="inset-section-title">开场白与世界书</div>
        <div className="inset-group">
          <div className="inset-row static">
            <div className="inset-row-body">
              <label className="apple-field-label">默认开场白</label>
              <textarea
                className="apple-field-textarea"
                value={firstMessage}
                onChange={(e) => setFirstMessage(e.target.value)}
                placeholder="开始新对话时，角色对你说的第一句话"
              />
            </div>
          </div>
          <div className="inset-row static">
            <div className="inset-row-body">
              <label className="apple-field-label">备用开场白（可选）</label>
              <textarea
                className="apple-field-textarea"
                style={{ minHeight: 64 }}
                value={altGreeting}
                onChange={(e) => setAltGreeting(e.target.value)}
                placeholder="另一条可选的开场版本"
              />
            </div>
          </div>
          <div className="inset-row static">
            <div className="inset-row-body">
              <label className="apple-field-label">专属世界书</label>
              <select
                className="apple-field-select"
                value={linkedWorldBook}
                onChange={(e) => setLinkedWorldBook(e.target.value)}
              >
                <option value="">不绑定专属世界书</option>
                {worldBooks.map((wb) => (
                  <option key={wb.name} value={wb.name}>
                    {wb.name}
                  </option>
                ))}
              </select>
            </div>
          </div>
          {linkedWorldBook && (
            <button
              type="button"
              className="inset-row"
              onClick={() => setWorldSheetOpen(true)}
            >
              <div className="inset-row-body">
                <div className="inset-row-title" style={{ color: 'var(--apple-blue)' }}>
                  查看并编辑专属世界书条目
                </div>
                <div className="inset-row-subtitle">
                  修改「{linkedWorldBook}」里的作品名与各项设定
                </div>
              </div>
              <ChevronRightIcon size={16} style={{ color: 'var(--apple-label-tertiary)' }} />
            </button>
          )}
        </div>
      </div>

      <div className="inset-section">
        <div className="inset-section-title">进阶角色指令</div>
        <div className="inset-group">
          <div className="inset-row static">
            <div className="inset-row-body">
              <label className="apple-field-label">对话示例（原版示例对话格式）</label>
              <textarea
                className="apple-field-textarea"
                style={{ minHeight: 84 }}
                value={mesExample}
                onChange={(e) => setMesExample(e.target.value)}
                placeholder="<START>&#10;{{user}}: ...&#10;{{char}}: ..."
              />
            </div>
          </div>
          <div className="inset-row static">
            <div className="inset-row-body">
              <label className="apple-field-label">角色专属主指令（可选）</label>
              <textarea
                className="apple-field-textarea"
                style={{ minHeight: 72 }}
                value={systemPrompt}
                onChange={(e) => setSystemPrompt(e.target.value)}
                placeholder="填写后会替换或补充预设的主系统提示词"
              />
            </div>
          </div>
          <div className="inset-row static">
            <div className="inset-row-body">
              <label className="apple-field-label">历史对话后置指令（可选）</label>
              <textarea
                className="apple-field-textarea"
                style={{ minHeight: 72 }}
                value={postHistoryInstructions}
                onChange={(e) => setPostHistoryInstructions(e.target.value)}
                placeholder="追加在聊天记录末尾的重点叮嘱"
              />
            </div>
          </div>
        </div>
      </div>

      <WorldInfoSheet
        open={worldSheetOpen}
        initialBookName={linkedWorldBook}
        onClose={() => setWorldSheetOpen(false)}
      />
    </DetentSheet>
  );
}
