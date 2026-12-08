import { useState } from 'react';
import { formatHostError, hostBridge } from '../bridge/hostBridge.ts';
import {
  AppleSwitch,
  DetentSheet,
  LargeTitleHeader,
  SegmentedControl,
} from '../components/ApplePrimitives.tsx';
import {
  ArchiveIcon,
  BookIcon,
  ChevronRightIcon,
  DiagnosticIcon,
  RefreshIcon,
  ShieldIcon,
  SlidersIcon,
  SparklesIcon,
  UserCircleIcon,
} from '../components/Icons.tsx';
import { ModelConnectionsSheet } from '../components/ModelConnectionsSheet.tsx';
import { PersonasSheet } from '../components/PersonasSheet.tsx';
import { PresetsSheet } from '../components/PresetsSheet.tsx';
import { WorldInfoSheet } from '../components/WorldInfoSheet.tsx';
import type { ThemeMode } from '../domain/types.ts';
import { useApp } from '../state/AppContext.tsx';

export function SettingsTab() {
  const {
    version,
    preferences,
    updatePreferences,
    connections,
    presets,
    personas,
    worldBooks,
    refreshAll,
    showToast,
  } = useApp();

  const [scrolled, setScrolled] = useState(false);
  const [sheet, setSheet] = useState<null | 'models' | 'presets' | 'personas' | 'world'>(null);
  const [busyBackup, setBusyBackup] = useState(false);
  const [exportingDebug, setExportingDebug] = useState(false);
  const [checkingUpdate, setCheckingUpdate] = useState(false);
  const [downloadingUpdate, setDownloadingUpdate] = useState(false);
  const [updateInfo, setUpdateInfo] = useState<{
    hasUpdate: boolean;
    currentVersion: string;
    latestVersion: string;
    releaseName: string;
    releaseNotes: string;
    htmlUrl: string;
    ipaDownloadUrl?: string;
    ipaFileName?: string;
    ipaSizeBytes?: number;
  } | null>(null);

  const activeConn =
    connections.find((c) => c.id === preferences.activeConnectionId) ??
    connections.find((c) => c.isActive) ??
    connections[0];
  const activePreset =
    presets.find((p) => p.name === preferences.activePresetName) ??
    presets.find((p) => p.isDefault) ??
    presets[0];
  const activePersona =
    personas.find((p) => p.id === preferences.activePersonaId) ??
    personas.find((p) => p.isDefault) ??
    personas[0];

  const handleImportBackup = async () => {
    setBusyBackup(true);
    try {
      const ok = await hostBridge.importFullBackup();
      if (ok) {
        await refreshAll();
        showToast('已完成整包导入搬家');
      }
    } catch (err) {
      showToast(formatHostError(err, '导入备份失败'), true);
    } finally {
      setBusyBackup(false);
    }
  };

  const handleExportBackup = async () => {
    setBusyBackup(true);
    try {
      await hostBridge.exportFullBackup();
      showToast('已准备好本机完整备份');
    } catch (err) {
      showToast(formatHostError(err, '导出备份失败'), true);
    } finally {
      setBusyBackup(false);
    }
  };

  const handleExportDebugLog = async () => {
    setExportingDebug(true);
    try {
      const delivered = await hostBridge.exportDebugLog({
        connections,
        activeConnectionId: activeConn?.id,
        version: displayVersion,
        preferences,
      });
      if (delivered) {
        showToast('已导出脱敏调试记录');
      }
    } catch (err) {
      showToast(formatHostError(err, '导出调试记录失败'), true);
    } finally {
      setExportingDebug(false);
    }
  };

  const handleCheckUpdate = async () => {
    setCheckingUpdate(true);
    try {
      const info = await hostBridge.checkForUpdate();
      setUpdateInfo(info);
    } catch (err) {
      showToast(formatHostError(err, '检查更新失败，请检查网络'), true);
    } finally {
      setCheckingUpdate(false);
    }
  };

  const handleDownloadIpa = async () => {
    if (!updateInfo?.ipaDownloadUrl || !updateInfo?.ipaFileName) {
      if (updateInfo?.htmlUrl) {
        void hostBridge
          .openExternalUrl(updateInfo.htmlUrl)
          .catch((err) => showToast(formatHostError(err, '无法打开发布页'), true));
      }
      return;
    }
    setDownloadingUpdate(true);
    try {
      await hostBridge.downloadReleaseIpa(updateInfo.ipaDownloadUrl, updateInfo.ipaFileName);
      showToast('已拉取安装包，请在弹出菜单中选择安装或存储');
    } catch (err) {
      showToast(formatHostError(err, '拉取安装包失败'), true);
    } finally {
      setDownloadingUpdate(false);
    }
  };

  const displayVersion = typeof version === 'string' && version ? version : '1.0.5';
  const safeFontScaleIndex = Math.min(4, Math.max(0, Math.round(preferences.fontScaleIndex ?? 2)));

  return (
    <div className="tab-viewport">
      <div
        className="tab-scroll grouped"
        onScroll={(e) => setScrolled(e.currentTarget.scrollTop > 36)}
      >
        <LargeTitleHeader title="设置" scrolled={scrolled} />

        {/* Group 1: 大模型连接 */}
        <div className="inset-section">
          <div className="inset-section-title">大模型连接</div>
          <div className="inset-group">
            <button
              type="button"
              className="inset-row has-icon"
              onClick={() => setSheet('models')}
            >
              <span className="inset-row-icon" style={{ background: 'var(--apple-blue)' }}>
                <SparklesIcon size={16} />
              </span>
              <div className="inset-row-body">
                <div className="inset-row-title">模型与通行密钥</div>
              </div>
              <span className="inset-row-value">{activeConn?.model || '未配置'}</span>
              <ChevronRightIcon size={16} style={{ color: 'var(--apple-label-tertiary)' }} />
            </button>

            <button
              type="button"
              className="inset-row has-icon"
              onClick={() => setSheet('presets')}
            >
              <span className="inset-row-icon" style={{ background: 'var(--apple-indigo)' }}>
                <SlidersIcon size={16} />
              </span>
              <div className="inset-row-body">
                <div className="inset-row-title">对话预设</div>
              </div>
              <span className="inset-row-value">{activePreset?.name || '默认'}</span>
              <ChevronRightIcon size={16} style={{ color: 'var(--apple-label-tertiary)' }} />
            </button>
          </div>
        </div>

        {/* Group 2: 设定与身份 */}
        <div className="inset-section">
          <div className="inset-section-title">设定与身份</div>
          <div className="inset-group">
            <button
              type="button"
              className="inset-row has-icon"
              onClick={() => setSheet('personas')}
            >
              <span className="inset-row-icon" style={{ background: 'var(--apple-green)' }}>
                <UserCircleIcon size={16} />
              </span>
              <div className="inset-row-body">
                <div className="inset-row-title">我的人设</div>
              </div>
              <span className="inset-row-value">{activePersona?.name || '默认'}</span>
              <ChevronRightIcon size={16} style={{ color: 'var(--apple-label-tertiary)' }} />
            </button>

            <button
              type="button"
              className="inset-row has-icon"
              onClick={() => setSheet('world')}
            >
              <span className="inset-row-icon" style={{ background: 'var(--apple-orange)' }}>
                <BookIcon size={16} />
              </span>
              <div className="inset-row-body">
                <div className="inset-row-title">世界书设定集</div>
              </div>
              <span className="inset-row-value tabular-nums">{worldBooks.length} 本</span>
              <ChevronRightIcon size={16} style={{ color: 'var(--apple-label-tertiary)' }} />
            </button>
          </div>
        </div>

        {/* Group 3: 外观与体验 */}
        <div className="inset-section">
          <div className="inset-section-title">外观与体验</div>
          <div className="inset-group">
            <div className="inset-row static">
              <div className="inset-row-body">
                <div className="inset-row-title" style={{ marginBottom: 10 }}>
                  外观模式
                </div>
                <SegmentedControl<ThemeMode>
                  value={preferences.theme}
                  onChange={(theme) => void updatePreferences({ theme })}
                  options={[
                    { value: 'system', label: '跟随系统' },
                    { value: 'light', label: '浅色' },
                    { value: 'dark', label: '深色' },
                  ]}
                />
              </div>
            </div>

            <div className="inset-row static">
              <div className="inset-row-body">
                <div
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    marginBottom: 8,
                  }}
                >
                  <span className="inset-row-title">阅读字号</span>
                  <span className="tabular-nums" style={{ fontSize: 13, color: 'var(--apple-label-secondary)' }}>
                    第 {safeFontScaleIndex + 1} / 5 档
                  </span>
                </div>
                <div
                  style={{
                    padding: '10px 14px',
                    borderRadius: 14,
                    background: 'var(--apple-bg-bubble-assistant)',
                    fontSize: 'calc(15.5px * var(--app-font-scale))',
                    lineHeight: 1.5,
                    marginBottom: 8,
                  }}
                >
                  雨夜里的暖茶和对话，字号大小刚好合适。
                </div>
                <input
                  type="range"
                  className="apple-slider"
                  min={0}
                  max={4}
                  step={1}
                  value={safeFontScaleIndex}
                  onChange={(e) =>
                    void updatePreferences({ fontScaleIndex: Number(e.target.value) })
                  }
                />
              </div>
            </div>

            <div className="inset-row static">
              <div className="inset-row-body">
                <div className="inset-row-title">后台回复完成提醒</div>
                <div className="inset-row-subtitle">切到后台等待生成时，完成后温和提醒</div>
              </div>
              <AppleSwitch
                label="后台回复完成提醒"
                checked={preferences.notifyOnBackgroundDone}
                onChange={(v) => {
                  if (v) void hostBridge.requestNotificationPermission();
                  void updatePreferences({ notifyOnBackgroundDone: v });
                }}
              />
            </div>
          </div>
        </div>

        {/* Group 4: 数据与搬家 */}
        <div className="inset-section">
          <div className="inset-section-title">数据与搬家</div>
          <div className="inset-group">
            <button
              type="button"
              className="inset-row has-icon"
              disabled={busyBackup}
              onClick={() => void handleImportBackup()}
            >
              <span className="inset-row-icon" style={{ background: 'var(--apple-purple)' }}>
                <ArchiveIcon size={16} />
              </span>
              <div className="inset-row-body">
                <div className="inset-row-title">一键导入旧数据搬家</div>
                <div className="inset-row-subtitle">导入原有角色卡、聊天记录、世界书与预设</div>
              </div>
            </button>

            <button
              type="button"
              className="inset-row has-icon"
              disabled={busyBackup}
              onClick={() => void handleExportBackup()}
            >
              <span className="inset-row-icon" style={{ background: 'var(--apple-gray)' }}>
                <ArchiveIcon size={16} />
              </span>
              <div className="inset-row-body">
                <div className="inset-row-title">整包导出本机备份</div>
                <div className="inset-row-subtitle">保存到「文件」或隔空投送给其他设备</div>
              </div>
            </button>
          </div>
          <div className="inset-section-footer">
            所有角色卡、聊天记录与通行密钥均 100% 保存在你的手机本机，不经过任何第三方中转服务器。
          </div>
        </div>

        {/* Group 5: 关于与保障 */}
        <div className="inset-section">
          <div className="inset-section-title">关于与保障</div>
          <div className="inset-group">
            <button
              type="button"
              className="inset-row has-icon"
              disabled={checkingUpdate}
              onClick={() => void handleCheckUpdate()}
            >
              <span className="inset-row-icon" style={{ background: 'var(--apple-blue)' }}>
                <RefreshIcon size={16} />
              </span>
              <div className="inset-row-body">
                <div className="inset-row-title">
                  {checkingUpdate ? '正在检查最新版本…' : '一键更新与调试拉取'}
                </div>
                <div className="inset-row-subtitle">
                  拉取仓库最新发布版安装包，方便直接覆盖更新调试
                </div>
              </div>
              <ChevronRightIcon size={16} style={{ color: 'var(--apple-label-tertiary)' }} />
            </button>

            <button
              type="button"
              className="inset-row has-icon"
              disabled={exportingDebug}
              onClick={() => void handleExportDebugLog()}
            >
              <span className="inset-row-icon" style={{ background: 'var(--apple-orange)' }}>
                <DiagnosticIcon size={16} />
              </span>
              <div className="inset-row-body">
                <div className="inset-row-title">
                  {exportingDebug ? '正在打包调试记录…' : '导出调试记录'}
                </div>
                <div className="inset-row-subtitle">
                  包含报错日志与不含密钥的模型配置，不含对话、预设与世界书
                </div>
              </div>
              <ChevronRightIcon size={16} style={{ color: 'var(--apple-label-tertiary)' }} />
            </button>

            <div className="inset-row static has-icon">
              <span className="inset-row-icon" style={{ background: 'var(--apple-gray)' }}>
                <ShieldIcon size={16} />
              </span>
              <div className="inset-row-body">
                <div className="inset-row-title">苹果酒馆</div>
                <div className="inset-row-subtitle">
                  若遇异常无法进入，连续快速退出再打开 5 次可触发安全恢复
                </div>
              </div>
              <span className="inset-row-value tabular-nums">v{displayVersion}</span>
            </div>
          </div>
          <div className="inset-section-footer">
            调试记录会自动剔除对话内容、预设、世界书、人设及所有通行密钥，仅保留脱敏日志与模型连接参数用于排查报错。
          </div>
        </div>
      </div>

      <DetentSheet
        open={Boolean(updateInfo)}
        title="检查更新"
        size="medium"
        onClose={() => setUpdateInfo(null)}
      >
        {updateInfo && (
          <div className="inset-section">
            <div className="inset-group">
              <div className="inset-row static">
                <div className="inset-row-body">
                  <div className="inset-row-title">
                    {updateInfo.hasUpdate ? '发现新版本' : '已是最新发布版本'}
                  </div>
                  <div className="inset-row-subtitle tabular-nums">
                    当前 v{updateInfo.currentVersion} · 最新 v{updateInfo.latestVersion}
                    {updateInfo.ipaSizeBytes
                      ? ` · ${(updateInfo.ipaSizeBytes / (1024 * 1024)).toFixed(1)} MB`
                      : ''}
                  </div>
                </div>
              </div>
              {updateInfo.releaseNotes && (
                <div className="inset-row static">
                  <div
                    className="inset-row-subtitle"
                    style={{ whiteSpace: 'pre-wrap', lineHeight: 1.5 }}
                  >
                    {updateInfo.releaseNotes}
                  </div>
                </div>
              )}
            </div>

            <div style={{ display: 'flex', flexDirection: 'column', gap: 10, paddingTop: 16 }}>
              <button
                type="button"
                className="apple-btn-primary"
                disabled={downloadingUpdate}
                onClick={() => void handleDownloadIpa()}
              >
                {downloadingUpdate
                  ? '正在拉取最新安装包…'
                  : updateInfo.ipaDownloadUrl
                    ? '一键拉取最新安装包'
                    : '打开发布页查看安装包'}
              </button>
              {updateInfo.ipaDownloadUrl && (
                <button
                  type="button"
                  className="apple-btn-plain"
                  style={{ justifyContent: 'center' }}
                  onClick={() => {
                    void hostBridge
                      .openExternalUrl(updateInfo.htmlUrl)
                      .catch((err) => showToast(formatHostError(err, '无法打开发布页'), true));
                  }}
                >
                  前往发布页查看详情
                </button>
              )}
            </div>
          </div>
        )}
      </DetentSheet>

      <ModelConnectionsSheet open={sheet === 'models'} onClose={() => setSheet(null)} />
      <PresetsSheet open={sheet === 'presets'} onClose={() => setSheet(null)} />
      <PersonasSheet open={sheet === 'personas'} onClose={() => setSheet(null)} />
      <WorldInfoSheet open={sheet === 'world'} onClose={() => setSheet(null)} />
    </div>
  );
}
