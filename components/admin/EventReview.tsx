'use client';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { api } from '@/lib/clientApi';

export default function EventReview({ id, status }: { id: string; status: string }) {
  const router = useRouter();
  const [note, setNote] = useState('');
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const act = async (action: string) => {
    if (action === 'reject' && note.trim().length < 5) { setMsg({ ok: false, text: 'Write a reason for the organiser first.' }); return; }
    const r = await api('/api/admin/events', { id, action, note });
    setMsg(r.ok ? { ok: true, text: 'Done.' } : { ok: false, text: r.error || 'Failed.' });
    if (r.ok) router.refresh();
  };
  return (
    <div className="space-y-2">
      <label className="block"><span className="label">Note to the organiser</span><textarea className="input min-h-[70px]" maxLength={300} value={note} onChange={e => setNote(e.target.value)} /></label>
      <div className="flex flex-wrap gap-2">
        {status !== 'published' && <button type="button" className="btn-primary" onClick={() => act('publish')}>Publish</button>}
        {status === 'awaiting_payment' && <button type="button" className="btn-ghost" onClick={() => act('waive')}>Waive fee</button>}
        {status !== 'rejected' && status !== 'published' && <button type="button" className="btn-danger" onClick={() => act('reject')}>Reject</button>}
        {status === 'published' && <button type="button" className="btn-danger" onClick={() => act('unpublish')}>Unpublish</button>}
      </div>
      <p aria-live="polite" className={msg ? (msg.ok ? 'alert-ok' : 'alert-error') : 'sr-only'}>{msg?.text}</p>
    </div>
  );
}
