import React, { useEffect, useState } from 'react';
import { DuffelAncillaries } from '@duffel/components';
import api from '../services/api.web';

// Extra bags and seats for a Duffel fare, using Duffel's own picker.

export interface ChosenExtra { id: string; quantity: number }

// The server has already put Drift's price on every bag and seat.
function totalOf(chosen: ChosenExtra[], offer: any, seatMaps: any[]): number {
  const prices = new Map<string, number>();
  const add = (s: any) => prices.set(s.id, parseFloat(s.total_amount));
  (offer.available_services ?? []).forEach(add);
  seatMaps.forEach((map) => map.cabins?.forEach((cabin: any) => cabin.rows?.forEach((row: any) =>
    row.sections?.forEach((section: any) => section.elements?.forEach((el: any) => el.available_services?.forEach(add))))));
  return chosen.reduce((sum, c) => sum + Math.round((prices.get(c.id) ?? 0) * 100) * c.quantity, 0) / 100;
}

interface Props {
  offerId: string;
  passengers: { id: string; given_name: string; family_name: string; born_on: string }[];
  onChange: (services: ChosenExtra[], total: number) => void;
}

export default function FlightExtras({ offerId, passengers, onChange }: Props) {
  const [data, setData] = useState<{ offer: any; seatMaps: any[] } | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    api.get(`/flights/offers/${offerId}/extras`, { timeout: 30000 })
      .then((res) => setData(res.data))
      .catch(() => setFailed(true));
  }, [offerId]);

  if (failed) return <p style={s.note}>Extra bags and seats can't be loaded for this fare. You can still book it.</p>;
  if (!data) return <p style={s.note}>Checking for extra bags and seats...</p>;

  return (
    <div style={s.box}>
      <DuffelAncillaries
        offer={data.offer}
        seat_maps={data.seatMaps}
        passengers={passengers as any}
        services={['bags', 'seats']}
        styles={{ accentColor: '201,168,76', buttonCornerRadius: '10px' }}
        onPayloadReady={(order: any) => {
          const chosen: ChosenExtra[] = (order.services ?? []).map((x: any) => ({ id: x.id, quantity: x.quantity }));
          onChange(chosen, totalOf(chosen, data.offer, data.seatMaps));
        }}
      />
    </div>
  );
}

const s: Record<string, React.CSSProperties> = {
  box: { margin: '12px 0' },
  note: { margin: '12px 0', fontSize: 12, color: '#9B9590' },
};
