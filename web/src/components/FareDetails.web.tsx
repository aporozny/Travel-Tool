import React from 'react';

// Included bags and the airline's refund and change rules, as the airline sent them.

interface Rule { allowed: boolean; penaltyAmount: number | null; penaltyCurrency: string | null }

export interface FareInfo {
  bags?: ({ carryOn: number; checked: number } | null)[];
  refund?: Rule | null;
  change?: Rule | null;
}

function bagText(b: { carryOn: number; checked: number } | null): string {
  if (!b) return 'not stated';
  const parts = [
    b.carryOn ? `${b.carryOn} carry-on` : 'no carry-on',
    b.checked ? `${b.checked} checked` : 'no checked bag',
  ];
  return parts.join(', ');
}

function ruleText(word: string, rule: Rule | null | undefined): string {
  if (!rule) return `${word}: not stated by the airline`;
  if (!rule.allowed) return `${word}: not allowed`;
  if (rule.penaltyAmount === null) return `${word}: allowed, fee not stated`;
  if (rule.penaltyAmount === 0) return `${word}: free`;
  return `${word}: ${rule.penaltyCurrency} ${rule.penaltyAmount.toFixed(2)} airline fee`;
}

export default function FareDetails({ offer }: { offer: FareInfo }) {
  if (!offer.bags) return null;
  const same = offer.bags.every((b) => bagText(b) === bagText(offer.bags![0]));
  return (
    <div style={s.box}>
      {same ? (
        <span>Included per person: {bagText(offer.bags[0])}</span>
      ) : (
        offer.bags.map((b, i) => <span key={i}>Flight {i + 1} includes per person: {bagText(b)}</span>)
      )}
      <span>Before departure. {ruleText('Refund', offer.refund)}. {ruleText('Changes', offer.change)}.</span>
    </div>
  );
}

const s: Record<string, React.CSSProperties> = {
  box: { display: 'flex', flexDirection: 'column', gap: 2, margin: '10px 0', fontSize: 12, color: '#6B6660' },
};
