// Управление на самой доске: появляется, только если доску открыли в браузере ведущего.
// Играть с одного ноутбука можно, не переключаясь на пульт.

import type { BoardView, HostAction } from '@repostless/shared';
import { Btn, Kbd } from '../host/parts';

export function Controls({ view, act, error }: { view: BoardView; act: (a: HostAction) => void; error: string | null }) {
  const round = view.round!;
  const revealed = view.phase === 'reveal';
  const last = round.index + 1 >= round.total;
  return (
    <div className="absolute bottom-6 right-6 z-30 flex max-w-[calc(50%-28.125vh-2.5rem)] flex-col items-end gap-2">
      {error && <p className="rounded-lg bg-brand px-3 py-1.5 text-sm font-semibold" role="alert">{error}</p>}
      <div className="flex flex-wrap justify-end gap-2">
        {!revealed && (
          <>
            <Btn onClick={() => act({ type: 'skip' })}>
              Пропустить <Kbd>S</Kbd>
            </Btn>
            <Btn onClick={() => act({ type: 'pause' })}>
              {round.pausedRemaining !== null ? 'Продолжить' : 'Пауза'} <Kbd>P</Kbd>
            </Btn>
          </>
        )}
        <Btn onClick={() => act({ type: 'next' })}>
          {revealed ? (last ? 'К итогам' : 'Дальше') : 'Раскрыть'} <Kbd>Пробел</Kbd>
        </Btn>
      </div>
    </div>
  );
}
