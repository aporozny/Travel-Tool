import React, { useState } from 'react';
import api from '../services/api.web';

// Cancel a flight: show what comes back first, then confirm.

interface Quote { id: string; refundAmount: number; refundCurrency: string; selfService: boolean }

export default function CancelBooking({ orderId, onCancelled }: { orderId: string; onCancelled: () => void }) {
  const [quote, setQuote] = useState<Quote | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const run = async (work: () => Promise<void>) => {
    setBusy(true);
    setError('');
    try {
      await work();
    } catch (err: any) {
      setError(err?.response?.data?.message || 'We could not reach the airline. Check your booking again before retrying.');
      setQuote(null);
    } finally {
      setBusy(false);
    }
  };

  const ask = () => run(async () => {
    setQuote((await api.post(`/flights/orders/${orderId}/cancellation`, {}, { timeout: 60000 })).data);
  });
  const confirm = () => run(async () => {
    await api.post(`/flights/orders/${orderId}/cancellation/confirm`, { quoteId: quote!.id }, { timeout: 60000 });
    onCancelled();
  });

  return (
    <div style={s.box}>
      {!quote && <button style={s.link} disabled={busy} onClick={ask}>{busy ? 'Checking...' : 'Cancel booking'}</button>}
      {quote && !quote.selfService && <p style={s.text}>This fare refunds as airline credit. Contact support to cancel it.</p>}
      {quote && quote.selfService && (
        <>
          <p style={s.text}>
            {quote.refundAmount > 0
              ? `You get back ${quote.refundCurrency} ${quote.refundAmount.toFixed(2)}. Drift's booking fee is not refunded.`
              : 'The airline gives no refund for this fare.'}
          </p>
          <div style={s.row}>
            <button style={s.danger} disabled={busy} onClick={confirm}>{busy ? 'Cancelling...' : 'Cancel this flight'}</button>
            <button style={s.link} disabled={busy} onClick={() => setQuote(null)}>Keep it</button>
          </div>
        </>
      )}
      {error && <p style={s.error}>{error}</p>}
    </div>
  );
}

const s: Record<string, React.CSSProperties> = {
  box: { marginTop: 8 },
  row: { display: 'flex', gap: 12, alignItems: 'center' },
  text: { fontSize: 13, color: '#1A1A1A', margin: '0 0 8px' },
  link: { background: 'none', border: 'none', padding: 0, fontSize: 13, color: '#9B9590', textDecoration: 'underline', cursor: 'pointer' },
  danger: { background: '#B3261E', color: '#FFFFFF', border: 'none', borderRadius: 10, padding: '8px 14px', fontSize: 13, cursor: 'pointer' },
  error: { fontSize: 13, color: '#B3261E', margin: '8px 0 0' },
};
