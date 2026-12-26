import { useEffect } from 'react';
import type { PublicPlayer } from '@repostless/shared';
import { Avatar } from '../ui/kit';
import { sfx } from '../ui/sounds';

function placesOf(players: PublicPlayer[]) {
  const sorted = [...players].sort((a, b) => b.score - a.score);
  let place = 0;
  let prev: number | null = null;
  return sorted.map((p, i) => {
    if (p.score !== prev) place = i + 1;
    prev = p.score;
    return { ...p, place };
  });
}

const STEP = { 1: 'h-64 bg-brand', 2: 'h-48 bg-brand-2 text-black', 3: 'h-36 bg-amber-400 text-black' } as const;

export function Podium({ players }: { players: PublicPlayer[] }) {
  const ranked = placesOf(players);
  const top = ranked.filter((p) => p.place <= 3);
  // Порядок на пьедестале: 2 — 1 — 3. При равенстве места общие.
  const order = [...top.filter((p) => p.place === 2), ...top.filter((p) => p.place === 1), ...top.filter((p) => p.place === 3)];
  useEffect(() => sfx.podium(), []);
  return (
    <div className="flex h-full flex-col items-center justify-center gap-10 p-10">
      <h1 className="text-6xl font-display font-extrabold">Итоги</h1>
      <div className="flex items-end gap-6">
        {order.map((p, i) => (
          <div key={p.id} className="pop-in flex w-56 flex-col items-center gap-3" style={{ animationDelay: `${i * 150}ms` }}>
            <Avatar name={p.name} src={p.avatar ?? undefined} size={p.place === 1 ? 144 : 112} ring />
            <div className="text-center">
              <div className="text-2xl font-bold">{p.name}</div>
              <div className="text-xl tabular-nums text-dim">{p.score}</div>
            </div>
            <div className={`grid w-full place-items-center rounded-t-2xl text-6xl font-display font-extrabold ${STEP[p.place as 1 | 2 | 3]}`}>
              {p.place}
            </div>
          </div>
        ))}
      </div>
      {ranked.some((p) => p.place > 3) && (
        <ol className="grid w-full max-w-xl gap-1 text-xl">
          {ranked.filter((p) => p.place > 3).map((p) => (
            <li key={p.id} className="flex items-center gap-4 rounded-xl bg-panel px-4 py-2">
              <span className="w-8 text-dim">{p.place}</span>
              <Avatar name={p.name} src={p.avatar ?? undefined} size={40} />
              <span className="flex-1 font-semibold">{p.name}</span>
              <span className="tabular-nums">{p.score}</span>
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}
