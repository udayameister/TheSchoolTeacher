import type { Metadata } from 'next';
import LegalPage from '@/components/LegalPage';
import { CONTACT_EMAIL } from '@/lib/site';

export const metadata: Metadata = { title: 'Refund and cancellation policy', alternates: { canonical: '/refund-policy' } };

export default function Refund() {
  return (
    <LegalPage title="Refund and cancellation policy" updated="December 2026">
      <p>Teachers and job seekers never pay to use TheSchoolTeacher. This policy covers the three things that can be paid for: school subscriptions, event listings and voluntary contributions. All payments are processed by Razorpay; we never see or store your card or bank details.</p>
      <h2>School subscriptions</h2>
      <p>A subscription lets a verified school publish vacancies and search candidates for the period shown on the invoice. If you have not published a vacancy or used talent search, you can ask for a full refund within 7 days of payment. After that, or once the subscription has been used, it is not refundable, but it stays active until its end date. A subscription is not renewed automatically: we email you before it ends.</p>
      <h2>Event listings</h2>
      <p>Paid listings are reviewed before they appear. If we do not publish your listing, or you withdraw it before it is published, the full fee is refunded. Once a listing is published it is not refundable. If an event is cancelled, tell us and we will remove the listing.</p>
      <h2>Voluntary contributions</h2>
      <p>Contributions help run the free services for teachers. They are not donations to a registered charity and are not tax-deductible. They are refunded only if made by mistake (for example a wrong amount), when you tell us within 7 days.</p>
      <h2>How refunds are paid</h2>
      <p>Approved refunds go back to the original payment method through Razorpay, usually within 5–7 working days after we approve them (your bank may take longer to show it). We email you when the refund is issued, with a note on the invoice. Duplicate or failed charges are refunded in full.</p>
      <h2>Ask for a refund</h2>
      <p>Write to <a href={`mailto:${CONTACT_EMAIL}`}>{CONTACT_EMAIL}</a> from your account email with the invoice number. We reply within 3 working days.</p>
    </LegalPage>
  );
}
