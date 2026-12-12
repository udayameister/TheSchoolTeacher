'use client';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { CreditCard } from 'lucide-react';
import { useI18n } from '@/lib/i18n/client';
import { api } from '@/lib/clientApi';

/*
 * Razorpay checkout (adapted from AcadeXMatch components/PremiumCheckout). The server creates the order and
 * decides the amount; this only opens Razorpay's window and sends the result back for verification.
 */

type RzpResponse = { razorpay_order_id: string; razorpay_payment_id: string; razorpay_signature: string };
type RzpOptions = Record<string, unknown> & { handler: (r: RzpResponse) => void; modal: { ondismiss: () => void } };
declare global { interface Window { Razorpay?: new (o: RzpOptions) => { open: () => void; on: (e: string, cb: (r: { error?: { description?: string } }) => void) => void } } }

let loading: Promise<boolean> | null = null;
function loadCheckout(): Promise<boolean> {
  if (typeof window !== 'undefined' && window.Razorpay) return Promise.resolve(true);
  loading ||= new Promise(resolve => {
    const s = document.createElement('script');
    s.src = 'https://checkout.razorpay.com/v1/checkout.js';
    s.async = true;
    s.onload = () => resolve(true);
    s.onerror = () => { loading = null; resolve(false); };
    document.body.appendChild(s);
  });
  return loading;
}

export default function PayButton({ product, eventId, amount, label, className = 'btn-primary', disabled, onPaid }: {
  product: 'school_subscription' | 'event_listing' | 'donation'; eventId?: string; amount?: number; label: string; className?: string; disabled?: boolean; onPaid?: (paymentId: string) => void;
}) {
  const { t } = useI18n();
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  async function pay() {
    setBusy(true); setMsg(null);
    const o = await api<{ keyId: string; order: { id: string; amount: number; currency: string }; paymentId: string; name: string; email: string; testMode: boolean }>('/api/payments/order', { product, eventId, amount });
    if (!o.ok) { setBusy(false); setMsg({ ok: false, text: o.error === 'network' ? t('common.somethingWrong') : o.error || t('common.somethingWrong') }); return; }
    if (!(await loadCheckout()) || !window.Razorpay) { setBusy(false); setMsg({ ok: false, text: t('pay.noCheckout') }); return; }
    const rzp = new window.Razorpay({
      key: o.keyId, order_id: o.order.id, amount: o.order.amount, currency: o.order.currency,
      name: 'TheSchoolTeacher', description: t(`pay.product_${product}`), image: '/brand/logo-mark-192.png',
      prefill: { name: o.name, email: o.email }, theme: { color: '#76283A' },
      handler: async (r: RzpResponse) => {
        const v = await api<{ paymentId: string; invoice: string }>('/api/payments/verify', r);
        setBusy(false);
        if (v.ok) {
          setMsg({ ok: true, text: t('pay.done', { invoice: v.invoice }) });
          if (onPaid) onPaid(v.paymentId); else router.push(`/invoice/${v.paymentId}`);
          router.refresh();
        } else setMsg({ ok: false, text: v.error || t('pay.verifyFailed') });
      },
      modal: { ondismiss: () => { setBusy(false); setMsg({ ok: false, text: t('pay.cancelled') }); } },
    });
    rzp.on('payment.failed', r => { api('/api/payments/verify', { razorpay_order_id: o.order.id, failed: true, reason: r.error?.description || '' }); });
    rzp.open();
  }

  return (
    <div className="space-y-2">
      <button type="button" className={className} disabled={busy || disabled} onClick={pay}><CreditCard size={18} aria-hidden="true" />{busy ? t('common.loading') : label}</button>
      <p aria-live="polite" className={msg ? (msg.ok ? 'text-sm font-semibold text-success-700' : 'text-sm text-danger-700') : 'sr-only'}>{msg?.text}</p>
    </div>
  );
}
