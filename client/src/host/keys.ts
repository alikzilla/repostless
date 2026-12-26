// Клавиши ведущего: одни и те же на пульте и на доске, открытой в браузере ведущего.

import { useEffect, useRef } from 'react';
import type { HostAction, Phase } from '@repostless/shared';

export interface HostSession {
  code: string;
  hostToken: string;
}
export const HOST_KEY = 'rg:host';

type Key = Pick<KeyboardEvent, 'code' | 'repeat' | 'metaKey' | 'ctrlKey' | 'altKey'>;

/** Пробел — раскрыть или дальше, R — раскрыть, P — пауза, S — пропустить. */
export function keyAction(e: Key, phase: Phase): HostAction | null {
  if (phase !== 'round' && phase !== 'reveal') return null;
  // Cmd+R и другие сочетания остаются браузеру.
  if (e.metaKey || e.ctrlKey || e.altKey) return null;
  if (e.code === 'Space') return { type: 'next' };
  if (e.code === 'KeyR') return { type: 'revealNow' };
  if (e.code === 'KeyP') return { type: 'pause' };
  if (e.code === 'KeyS') return { type: 'skip' };
  return null;
}

export function useGameKeys(phase: Phase | undefined, act: ((action: HostAction) => void) | null): void {
  const latest = useRef({ phase, act });
  latest.current = { phase, act };
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      const { phase, act } = latest.current;
      if (!phase || !act || (e.target as HTMLElement)?.tagName === 'INPUT') return;
      const action = keyAction(e, phase);
      if (!action) return;
      e.preventDefault();
      // Зажатый пробел не должен пролистать всю игру.
      if (!e.repeat) act(action);
    };
    window.addEventListener('keydown', on);
    return () => window.removeEventListener('keydown', on);
  }, []);
}
