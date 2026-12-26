import { describe, expect, it } from 'vitest';
import { keyAction } from './keys';

const key = (code: string, extra = {}) => ({ code, repeat: false, metaKey: false, ctrlKey: false, altKey: false, ...extra });

describe('клавиши ведущего', () => {
  it('работают в раунде и на раскрытии', () => {
    expect(keyAction(key('Space'), 'round')).toEqual({ type: 'next' });
    expect(keyAction(key('Space'), 'reveal')).toEqual({ type: 'next' });
    expect(keyAction(key('KeyR'), 'round')).toEqual({ type: 'revealNow' });
    expect(keyAction(key('KeyP'), 'round')).toEqual({ type: 'pause' });
    expect(keyAction(key('KeyS'), 'round')).toEqual({ type: 'skip' });
  });
  it('молчат в лобби и на итогах', () => {
    expect(keyAction(key('Space'), 'lobby')).toBeNull();
    expect(keyAction(key('Space'), 'podium')).toBeNull();
  });
  it('Cmd+R и Ctrl+S остаются браузеру', () => {
    expect(keyAction(key('KeyR', { metaKey: true }), 'round')).toBeNull();
    expect(keyAction(key('KeyS', { ctrlKey: true }), 'round')).toBeNull();
  });
});
