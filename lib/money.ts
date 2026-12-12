/* Rupee amounts in words, Indian numbering (lakh, crore), for invoices. */

const ONES = ['', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen'];
const TENS = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];

function upTo99(n: number): string { return n < 20 ? ONES[n] : `${TENS[Math.floor(n / 10)]}${n % 10 ? ` ${ONES[n % 10]}` : ''}`; }
function upTo999(n: number): string { const h = Math.floor(n / 100), r = n % 100; return [h ? `${ONES[h]} Hundred` : '', r ? upTo99(r) : ''].filter(Boolean).join(' '); }

export function wholeInWords(n: number): string {
  n = Math.floor(Math.abs(n));
  if (n === 0) return 'Zero';
  const crore = Math.floor(n / 1e7), lakh = Math.floor((n % 1e7) / 1e5), thousand = Math.floor((n % 1e5) / 1e3), rest = n % 1e3;
  return [crore ? `${wholeInWords(crore)} Crore` : '', lakh ? `${upTo99(lakh)} Lakh` : '', thousand ? `${upTo99(thousand)} Thousand` : '', rest ? upTo999(rest) : ''].filter(Boolean).join(' ');
}

/** 12345.5 → "Rupees Twelve Thousand Three Hundred Forty Five and Fifty Paise Only" */
export function rupeesInWords(amount: number): string {
  const paise = Math.round(amount * 100);
  const r = Math.floor(paise / 100), p = paise % 100;
  return `Rupees ${wholeInWords(r)}${p ? ` and ${upTo99(p)} Paise` : ''} Only`;
}

export const money = (n: number) => `₹${n.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
