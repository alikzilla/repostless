// Честное время голоса, как кнопка в Свояке (svoyak/server/src/engine/buzz.ts):
// телефон меряет, сколько кнопки горели до нажатия, а сервер верит этому
// только в физически возможных границах — по своему пингу до телефона.

/** Запас на дрожание сети сверх измеренного пинга. */
export const JITTER_SLACK_MS = 100;
/** Пинг, пока замеров ещё нет (сразу после подключения). */
export const DEFAULT_RTT_MS = 250;
/** Больше этого пингу не верим: телефон, который тянет с ответом, не получает лишний запас. */
export const MAX_TRUSTED_RTT_MS = 1500;
/** Сколько последних замеров пинга хранить на соединение. */
export const RTT_SAMPLES = 10;

/** Пинг соединения: минимальный из последних замеров. */
export function rttOf(samples: readonly number[]): number {
  if (samples.length === 0) return DEFAULT_RTT_MS;
  return Math.min(MAX_TRUSTED_RTT_MS, ...samples);
}

export interface VoteTimeArgs {
  /** Сколько кнопки горели на телефоне до нажатия. null — нажал, когда не горели;
   *  undefined — старый клиент, который этого не присылает. */
  reactionMs: number | null | undefined;
  /** Серверное время открытия голосования (после пауз — сдвинутое). */
  openedAt: number;
  /** Когда голос пришёл на сервер. */
  receivedAt: number;
  /** Пинг до этого телефона, измеренный сервером. */
  rttMs: number;
}

/**
 * Метка голоса «будто кнопки загорелись у всех разом»: открытие плюс реакция.
 * Реакция не дольше, чем прошло на сервере, и не короче, чем прошло минус
 * дорога туда и обратно и запас. Жулик выиграет не больше своего пинга и запаса.
 */
export function adjustVoteTime({ reactionMs, openedAt, receivedAt, rttMs }: VoteTimeArgs): number | 'early' {
  if (reactionMs === null) return 'early';
  if (typeof reactionMs !== 'number' || !Number.isFinite(reactionMs)) return receivedAt;
  const elapsed = Math.max(0, receivedAt - openedAt);
  const fastestPossible = Math.max(0, elapsed - Math.max(0, rttMs) - JITTER_SLACK_MS);
  return openedAt + Math.min(elapsed, Math.max(fastestPossible, reactionMs));
}
