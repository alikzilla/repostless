// Время реакции, как кнопка в Свояке (svoyak/client/src/net/reaction.ts): телефон
// сам меряет, сколько кнопки голосования горели до нажатия. Сервер сверяет это со
// своим пингом, и медленный интернет перестаёт отнимать очки.

import { useCallback, useEffect, useRef } from 'react';

/** Копит время, пока кнопки горят; пауза ведущего гасит их и останавливает счёт. */
export class ReactionClock {
  private since: number | null = null;
  private acc = 0;
  private ever = false;

  set(lit: boolean, now: number): void {
    if (lit && this.since === null) {
      this.since = now;
      this.ever = true;
    } else if (!lit && this.since !== null) {
      this.acc += now - this.since;
      this.since = null;
    }
  }

  /** Сколько кнопки горели, мс; null — ни разу не горели в этом раунде. */
  read(now: number): number | null {
    if (!this.ever) return null;
    const live = this.since === null ? 0 : now - this.since;
    return Math.max(0, Math.round(this.acc + live));
  }

  reset(): void {
    this.since = null;
    this.acc = 0;
    this.ever = false;
  }
}

/** `lit` — кнопки сейчас активны; `roundKey` меняется с раундом и обнуляет счёт. */
export function useVoteReaction(lit: boolean, roundKey: number): () => number | null {
  const clock = useRef(new ReactionClock());

  // Эффекты срабатывают после отрисовки — ровно тогда, когда игрок видит кнопки.
  useEffect(() => {
    clock.current.reset();
  }, [roundKey]);
  useEffect(() => {
    clock.current.set(lit, performance.now());
  }, [lit, roundKey]);

  return useCallback(() => clock.current.read(performance.now()), []);
}
