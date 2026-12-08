import type { ReactNode } from 'react';
import { useEffect, useRef, useState } from 'react';
import { SearchIcon, XMarkIcon } from './Icons.tsx';

export function Avatar({
  src,
  name,
  size = 48,
  rounded = 9999,
}: {
  src?: string;
  name: string;
  size?: number;
  rounded?: number;
}) {
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setFailed(false);
  }, [src]);
  const initial = (name || '角').trim().slice(0, 1);

  if (src && !failed) {
    return (
      <img
        src={src}
        alt={name}
        onError={() => setFailed(true)}
        style={{
          width: size,
          height: size,
          borderRadius: rounded,
          objectFit: 'cover',
          flexShrink: 0,
          background: 'var(--apple-fill-tertiary)',
          display: 'block',
        }}
      />
    );
  }

  return (
    <div
      aria-label={name}
      style={{
        width: size,
        height: size,
        borderRadius: rounded,
        flexShrink: 0,
        background: 'var(--apple-blue-tint)',
        color: 'var(--apple-blue)',
        display: 'grid',
        placeItems: 'center',
        fontWeight: 600,
        fontSize: Math.max(13, Math.round(size * 0.4)),
        userSelect: 'none',
      }}
    >
      {initial}
    </div>
  );
}

export function AppleSwitch({
  checked,
  onChange,
  label,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  label: string;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      className={`apple-switch ${checked ? 'checked' : ''}`}
      onClick={() => onChange(!checked)}
    >
      <span className="apple-switch-thumb" />
    </button>
  );
}

export function SegmentedControl<T extends string>({
  options,
  value,
  onChange,
}: {
  options: Array<{ value: T; label: string }>;
  value: T;
  onChange: (val: T) => void;
}) {
  return (
    <div className="apple-segmented" role="tablist">
      {options.map((opt) => (
        <button
          key={opt.value}
          type="button"
          role="tab"
          aria-selected={value === opt.value}
          className={`apple-segmented-item ${value === opt.value ? 'active' : ''}`}
          onClick={() => onChange(opt.value)}
        >
          {opt.label}
        </button>
      ))}
    </div>
  );
}

export function LargeTitleHeader({
  title,
  scrolled,
  trailing,
  searchValue,
  onSearchChange,
  searchPlaceholder,
  belowSearch,
}: {
  title: string;
  scrolled: boolean;
  trailing?: ReactNode;
  searchValue?: string;
  onSearchChange?: (val: string) => void;
  searchPlaceholder?: string;
  belowSearch?: ReactNode;
}) {
  return (
    <>
      <header className={`ios-nav-header ${scrolled ? 'scrolled' : ''}`}>
        <div className="ios-nav-bar">
          <div />
          <div className="ios-nav-compact-title">{title}</div>
          <div className="ios-nav-trailing">{trailing}</div>
        </div>
      </header>
      <div className="ios-large-header-flow">
        <div className="ios-large-title-wrap">
          <h1 className="ios-large-title">{title}</h1>
        </div>
        {onSearchChange !== undefined && (
          <div className="ios-search-wrap">
            <div className="ios-search-field">
              <SearchIcon size={16} style={{ color: 'var(--apple-label-secondary)' }} />
              <input
                type="search"
                className="ios-search-input"
                value={searchValue ?? ''}
                onChange={(e) => onSearchChange(e.target.value)}
                placeholder={searchPlaceholder ?? '搜索'}
              />
              {Boolean(searchValue) && (
                <button
                  type="button"
                  className="ios-clear-btn"
                  aria-label="清除搜索"
                  onClick={() => onSearchChange('')}
                >
                  <XMarkIcon size={12} />
                </button>
              )}
            </div>
          </div>
        )}
        {belowSearch}
      </div>
    </>
  );
}

export function DetentSheet({
  open,
  title,
  onClose,
  size = 'large',
  closeLabel = '关闭',
  trailing,
  children,
}: {
  open: boolean;
  title: string;
  onClose: () => void;
  size?: 'medium' | 'large';
  closeLabel?: string;
  trailing?: ReactNode;
  children: ReactNode;
}) {
  const [dragY, setDragY] = useState(0);
  const [dragging, setDragging] = useState(false);
  const dragStartYRef = useRef<number | null>(null);
  const didDragRef = useRef(false);

  useEffect(() => {
    if (!open) {
      setDragY(0);
      setDragging(false);
      dragStartYRef.current = null;
      didDragRef.current = false;
    }
  }, [open]);

  if (!open) return null;

  const handleTouchStart = (e: React.TouchEvent) => {
    dragStartYRef.current = e.touches[0].clientY;
    didDragRef.current = false;
  };

  const handleTouchMove = (e: React.TouchEvent) => {
    if (dragStartYRef.current === null) return;
    const dy = e.touches[0].clientY - dragStartYRef.current;
    if (dy > 6) {
      didDragRef.current = true;
      setDragging(true);
      setDragY(dy);
    } else if (didDragRef.current) {
      setDragY(Math.max(0, dy));
    }
  };

  const handleTouchEnd = () => {
    const shouldClose = dragY > 80;
    dragStartYRef.current = null;
    setDragging(false);
    setDragY(0);
    if (shouldClose) {
      onClose();
    }
  };

  return (
    <div
      className="sheet-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label={title}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className={`detent-sheet ${size}${dragging ? ' dragging' : ''}`}
        style={dragY > 0 ? { transform: `translateY(${dragY}px)` } : undefined}
      >
        <div
          className="sheet-handle-bar"
          onTouchStart={handleTouchStart}
          onTouchMove={handleTouchMove}
          onTouchEnd={handleTouchEnd}
          onTouchCancel={handleTouchEnd}
          onClick={() => {
            if (didDragRef.current) {
              didDragRef.current = false;
              return;
            }
            onClose();
          }}
        >
          <div className="sheet-handle" />
        </div>
        <div
          className="sheet-header"
          onTouchStart={handleTouchStart}
          onTouchMove={handleTouchMove}
          onTouchEnd={handleTouchEnd}
          onTouchCancel={handleTouchEnd}
        >
          <button type="button" className="apple-btn-plain" onClick={onClose}>
            {closeLabel}
          </button>
          <div className="sheet-title">{title}</div>
          <div style={{ display: 'flex', justifyContent: 'flex-end' }}>{trailing}</div>
        </div>
        <div className="sheet-scroll">{children}</div>
      </div>
    </div>
  );
}

export interface ContextMenuItem {
  label: string;
  icon?: ReactNode;
  destructive?: boolean;
  dividerBefore?: boolean;
  onSelect: () => void;
}

export function ContextMenu({
  open,
  items,
  onClose,
}: {
  open: boolean;
  items: ContextMenuItem[];
  onClose: () => void;
}) {
  if (!open) return null;

  return (
    <div
      className="context-menu-backdrop"
      role="dialog"
      aria-modal="true"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="context-menu-card apple-glass">
        {items.map((item, idx) => (
          <div key={`${item.label}-${idx}`}>
            {item.dividerBefore && <div className="context-menu-divider" />}
            <button
              type="button"
              className={`context-menu-item ${item.destructive ? 'destructive' : ''}`}
              onClick={() => {
                onClose();
                item.onSelect();
              }}
            >
              <span>{item.label}</span>
              {item.icon}
            </button>
          </div>
        ))}
      </div>
    </div>
  );
}

export function AlertDialog({
  open,
  title,
  message,
  confirmLabel = '确认',
  cancelLabel = '取消',
  destructive = false,
  onConfirm,
  onCancel,
}: {
  open: boolean;
  title: string;
  message: string;
  confirmLabel?: string;
  cancelLabel?: string;
  destructive?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  if (!open) return null;

  return (
    <div className="context-menu-backdrop" role="alertdialog" aria-modal="true">
      <div className="alert-card apple-material-thick">
        <div className="alert-body">
          <h3 className="alert-title">{title}</h3>
          <p className="alert-message">{message}</p>
        </div>
        <div className="alert-actions">
          <button type="button" className="alert-action-btn" onClick={onCancel}>
            {cancelLabel}
          </button>
          <button
            type="button"
            className={`alert-action-btn ${destructive ? 'destructive' : 'primary'}`}
            onClick={onConfirm}
          >
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
