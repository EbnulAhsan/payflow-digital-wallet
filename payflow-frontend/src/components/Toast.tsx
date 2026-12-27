import { useEffect, useState } from 'react';
import Icon from './Icon';

// A short success message that announces itself and fades after 6 s.
export default function Toast({ text }: { text: string }) {
  const [visible, setVisible] = useState(true);

  useEffect(() => {
    const timer = window.setTimeout(() => setVisible(false), 6000);
    return () => window.clearTimeout(timer);
  }, []);

  if (!visible) return null;

  return (
    <div className="pointer-events-none fixed inset-x-0 top-20 z-40 flex justify-center px-4">
      <div
        role="status"
        aria-live="polite"
        className="pf-toast pf-rise pointer-events-auto max-w-md"
      >
        <span className="pf-toast-icon pf-tone-success">
          <Icon name="check" size={18} />
        </span>
        <span className="text-sm font-semibold">{text}</span>
        <button
          type="button"
          onClick={() => setVisible(false)}
          aria-label="Dismiss message"
          className="pf-eye !static !h-9 !w-9 !translate-y-0"
        >
          ×
        </button>
      </div>
    </div>
  );
}
