import { useEffect, useState } from 'react';
import { Check, CloudOff, Loader2 } from 'lucide-react';
import { useSaveStatus } from '../store/saveStatus';

function relativeLabel(at: number | null, now: number): string {
  if (!at) return 'Not saved yet';
  const seconds = Math.max(0, Math.round((now - at) / 1000));
  if (seconds < 10) return 'Saved just now';
  if (seconds < 60) return `Saved ${seconds}s ago`;
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `Saved ${minutes} min ago`;
  return `Saved at ${new Date(at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}`;
}

/**
 * Shows whether the manuscript is saved. Ticks locally so the relative label
 * stays truthful without writing to the book store.
 */
export default function SaveIndicator() {
  const status = useSaveStatus((s) => s.status);
  const lastSavedAt = useSaveStatus((s) => s.lastSavedAt);
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 15000);
    return () => clearInterval(timer);
  }, []);

  if (status === 'error') {
    return (
      <span className="flex items-center gap-1 text-red-600" title="The last save failed. Export a backup.">
        <CloudOff size={12} /> Not saved
      </span>
    );
  }

  if (status === 'saving') {
    return (
      <span className="flex items-center gap-1 text-stone-500">
        <Loader2 size={12} className="animate-spin" /> Saving…
      </span>
    );
  }

  if (!lastSavedAt) {
    return <span className="text-stone-400">Changes save automatically</span>;
  }

  return (
    <span
      className="flex items-center gap-1 text-emerald-600"
      title={new Date(lastSavedAt).toLocaleString()}
    >
      <Check size={12} /> {relativeLabel(lastSavedAt, now)}
    </span>
  );
}
