import React, { useEffect, useMemo, useState } from 'react';

// Airport picker: type a city, airport name or code, pick from the list.
// `value` is the chosen IATA code, '' until one is chosen.

interface Airport { code: string; city: string; name: string; country: string; haystack: string }

// The data has no passenger numbers, so without this "london" would list Biggin Hill first.
// Matches in this list are shown first, in this order.
const MAJOR = [
  'SYD', 'MEL', 'BNE', 'PER', 'ADL', 'OOL', 'CNS', 'DRW', 'HBA', 'CBR', 'AKL', 'CHC', 'WLG', 'ZQN',
  'DPS', 'CGK', 'SUB', 'LOP', 'SIN', 'KUL', 'BKK', 'DMK', 'HKT', 'CNX', 'SGN', 'HAN', 'DAD', 'MNL', 'CEB', 'REP', 'PNH',
  'HKG', 'PVG', 'PEK', 'CAN', 'TPE', 'ICN', 'HND', 'NRT', 'KIX', 'DEL', 'BOM', 'GOI', 'CMB', 'MLE', 'KTM',
  'DXB', 'DOH', 'AUH', 'IST', 'LHR', 'LGW', 'STN', 'LTN', 'LCY', 'MAN', 'EDI', 'DUB', 'CDG', 'ORY', 'AMS', 'FRA', 'MUC', 'BER',
  'ZRH', 'VIE', 'FCO', 'MXP', 'VCE', 'MAD', 'BCN', 'LIS', 'ATH', 'CPH', 'ARN', 'OSL', 'HEL', 'PRG', 'BUD', 'WAW',
  'JFK', 'EWR', 'LGA', 'LAX', 'SFO', 'ORD', 'MIA', 'SEA', 'LAS', 'BOS', 'HNL', 'YVR', 'YYZ', 'MEX', 'CUN', 'GRU', 'EZE', 'SCL', 'LIM', 'BOG',
  'JNB', 'CPT', 'NBO', 'CAI', 'RAK', 'NAN', 'PPT',
];
const RANK = new Map(MAJOR.map((code, i) => [code, i]));

// Names travellers use that are not in the airport data. These come first.
const ALIASES: Record<string, string[]> = { goa: ['GOI', 'GOX'], saigon: ['SGN'], 'koh samui': ['USM'] };

const fold = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

let cache: Promise<Airport[]> | null = null;
function loadAirports(): Promise<Airport[]> {
  if (!cache) {
    cache = import('../../../backend/src/data/airports.json').then((mod) => {
      const countries = new Intl.DisplayNames(['en'], { type: 'region' });
      const data = (mod.default ?? mod) as Record<string, { cc: string; city: string; name: string }>;
      return Object.entries(data).map(([code, a]) => ({
        code,
        city: a.city,
        name: a.name,
        country: /^[A-Z]{2}$/.test(a.cc) ? countries.of(a.cc) ?? a.cc : a.cc,
        haystack: ` ${fold(`${a.city} ${a.name}`).replace(/[^a-z0-9]+/g, ' ')}`,
      }));
    });
    cache.catch(() => { cache = null; });
  }
  return cache;
}

function search(airports: Airport[], text: string): Airport[] {
  const q = fold(text).replace(/[^a-z0-9]+/g, ' ').trim();
  if (q.length < 2) return [];
  const scored: { a: Airport; score: number[] }[] = [];
  for (const a of airports) {
    const alias = ALIASES[q]?.includes(a.code) ?? false;
    const exactCode = q === a.code.toLowerCase();
    const tier = fold(a.city) === q ? 0 : a.haystack.startsWith(` ${q}`) ? 1 : a.haystack.includes(` ${q}`) ? 2 : -1;
    if (!alias && !exactCode && tier < 0) continue;
    const intl = a.haystack.includes(' international') ? 0 : 1;
    scored.push({ a, score: [alias ? 0 : exactCode ? 1 : 2, RANK.has(a.code) ? 0 : 1, tier, RANK.get(a.code) ?? 0, intl] });
  }
  scored.sort((x, y) => {
    for (let i = 0; i < x.score.length; i++) if (x.score[i] !== y.score[i]) return x.score[i] - y.score[i];
    return x.a.name.localeCompare(y.a.name);
  });
  return scored.slice(0, 8).map((s) => s.a);
}

const label = (a: Airport) => `${a.name} (${a.code})`;

interface Props {
  value: string;
  onChange: (code: string) => void;
  placeholder: string;
  ariaLabel: string;
  inputStyle: React.CSSProperties;
}

export default function AirportInput({ value, onChange, placeholder, ariaLabel, inputStyle }: Props) {
  const [airports, setAirports] = useState<Airport[]>([]);
  const [text, setText] = useState(value);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);

  useEffect(() => { loadAirports().then(setAirports).catch(() => {}); }, []);

  const matches = useMemo(() => (open ? search(airports, text) : []), [airports, text, open]);

  const pick = (a: Airport) => {
    setText(label(a));
    onChange(a.code);
    setOpen(false);
  };

  const onType = (next: string) => {
    setText(next);
    setOpen(true);
    setActive(0);
    // A bare code still works if the list has not loaded.
    onChange(!airports.length && /^[a-z]{3}$/i.test(next.trim()) ? next.trim().toUpperCase() : '');
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (!matches.length) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      setActive((i) => (i + (e.key === 'ArrowDown' ? 1 : matches.length - 1)) % matches.length);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      pick(matches[active]);
    } else if (e.key === 'Escape') {
      setOpen(false);
    }
  };

  // Leaving the box takes the highlighted match, so it never looks filled while nothing is chosen.
  const onBlur = () => {
    if (matches.length) pick(matches[active]);
    else setOpen(false);
  };

  return (
    <div style={{ position: 'relative', display: 'flex', flexDirection: 'column' }}>
      <input
        style={inputStyle}
        value={text}
        placeholder={placeholder}
        aria-label={ariaLabel}
        autoComplete="off"
        onChange={(e) => onType(e.target.value)}
        onKeyDown={onKeyDown}
        onBlur={onBlur}
      />
      {open && text.trim().length >= 2 && airports.length > 0 && (
        <div role="listbox" style={s.list}>
          {matches.length === 0 && <div style={s.empty}>No airport found</div>}
          {matches.map((a, i) => (
            <div
              key={a.code}
              role="option"
              aria-selected={i === active}
              // preventDefault keeps focus in the input, so blur does not run before the pick
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => pick(a)}
              style={{ ...s.option, background: i === active ? '#FBF5E6' : '#FFFFFF' }}
            >
              <span style={s.name}>{a.name} ({a.code})</span>
              <span style={s.place}>{[a.city, a.country].filter(Boolean).join(', ')}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

const s: Record<string, React.CSSProperties> = {
  list: { position: 'absolute', top: '100%', left: 0, right: 0, minWidth: 260, zIndex: 20, background: '#FFFFFF', border: '1px solid #F0EDE8', borderRadius: 10, boxShadow: '0 12px 30px rgba(0,0,0,0.12)', maxHeight: 320, overflowY: 'auto', marginTop: 4 },
  option: { display: 'flex', flexDirection: 'column', gap: 2, padding: '10px 14px', cursor: 'pointer' },
  name: { fontSize: 14, color: '#1A1A1A' },
  place: { fontSize: 12, color: '#9B9590' },
  empty: { padding: '10px 14px', fontSize: 13, color: '#9B9590' },
};
