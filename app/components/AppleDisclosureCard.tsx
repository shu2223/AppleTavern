import { useState } from 'react';
import { ChevronRightIcon } from '../components/Icons.tsx';

export function AppleDisclosureCard({
  title,
  content,
  defaultOpen = false,
}: {
  title: string;
  content: string;
  defaultOpen?: boolean;
}) {
  const [open, setOpen] = useState(defaultOpen);

  return (
    <div
      className={`apple-disclosure${open ? ' open' : ''}`}
      onTouchStart={(e) => e.stopPropagation()}
      onTouchEnd={(e) => e.stopPropagation()}
    >
      <button
        type="button"
        className="apple-disclosure-trigger"
        aria-expanded={open}
        onClick={() => setOpen((prev) => !prev)}
      >
        <span className="apple-disclosure-title">{title}</span>
        <span className="apple-disclosure-chevron">
          <ChevronRightIcon size={14} />
        </span>
      </button>
      {open && <div className="apple-disclosure-body">{content}</div>}
    </div>
  );
}
