import { useEffect, useState } from 'react';

// A short success message that announces itself and fades after 6 s.
export default function Toast({ text }: { text: string }) {
  const [visible, setVisible] = useState(true);

  useEffect(() => {
    const timer = window.setTimeout(() => setVisible(false), 6000);
    return () => window.clearTimeout(timer);
  }, []);

  if (!visible) return null;

  return (
    <div className="pointer-events-none fixed inset-x-0 top-16 z-20 flex justify-center px-4">
      <div
        role="status"
        className="pointer-events-auto flex items-start gap-3 rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-900 shadow-lg"
      >
        <span>{text}</span>
        <button
          type="button"
          onClick={() => setVisible(false)}
          aria-label="Dismiss message"
          className="rounded px-1 font-bold focus-visible:outline focus-visible:outline-2 focus-visible:outline-indigo-700"
        >
          ×
        </button>
      </div>
    </div>
  );
}
