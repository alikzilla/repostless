import { useEffect, useState, useSyncExternalStore } from 'react';
import { io, type Socket } from 'socket.io-client';
import type { Ack, ClientToServer, ServerToClient, View } from '@rg/shared';

export const socket: Socket<ServerToClient, ClientToServer> = io({ transports: ['websocket', 'polling'] });

// ─── Связь ─────────────────────────────────────────────────────────

let connected = socket.connected;
const connListeners = new Set<() => void>();
socket.on('connect', () => {
  connected = true;
  connListeners.forEach((l) => l());
});
socket.on('disconnect', () => {
  connected = false;
  connListeners.forEach((l) => l());
});

export function useConnected(): boolean {
  return useSyncExternalStore(
    (l) => (connListeners.add(l), () => connListeners.delete(l)),
    () => connected,
  );
}

/** Вызов с подтверждением: ошибка сервера превращается в исключение с его текстом. */
export function call<T, P>(event: keyof ClientToServer, payload?: P): Promise<T> {
  return new Promise((resolve, reject) => {
    const cb: Ack<T> = (res) => (res.ok ? resolve(res.data) : reject(new Error(res.error)));
    const timeout = setTimeout(() => reject(new Error('Нет связи с сервером')), 8000);
    const done: Ack<T> = (res) => {
      clearTimeout(timeout);
      cb(res);
    };
    // socket.io типизирует события строго; здесь обобщённая обёртка.
    if (payload === undefined) (socket.emit as (e: string, cb: unknown) => void)(event, done);
    else (socket.emit as (e: string, p: unknown, cb: unknown) => void)(event, payload, done);
  });
}

export function useView<T extends View>(): T | null {
  const [view, setView] = useState<T | null>(null);
  useEffect(() => {
    const on = (v: View) => setView(v as T);
    socket.on('view', on);
    return () => {
      socket.off('view', on);
    };
  }, []);
  return view;
}

/** Повторять подключение к комнате после каждого переподключения сокета. */
export function useAttach(attach: (() => Promise<unknown>) | null, onError?: (e: Error) => void) {
  useEffect(() => {
    if (!attach) return;
    const run = () => void attach().catch((e: Error) => onError?.(e));
    if (socket.connected) run();
    socket.on('connect', run);
    return () => {
      socket.off('connect', run);
    };
    // attach меняется вместе с кодом комнаты
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [attach]);
}

// ─── Часы: смещение клиента относительно сервера ─────────────────

let offset = 0;
const clockListeners = new Set<() => void>();

async function syncClock() {
  const samples: { rtt: number; off: number }[] = [];
  for (let i = 0; i < 5; i++) {
    const t0 = Date.now();
    const server = await new Promise<number>((r) => socket.emit('clock:ping', r));
    const t1 = Date.now();
    samples.push({ rtt: t1 - t0, off: server - (t0 + t1) / 2 });
  }
  samples.sort((a, b) => a.rtt - b.rtt);
  offset = samples[0]!.off;
  clockListeners.forEach((l) => l());
}
socket.on('connect', () => void syncClock());
if (socket.connected) void syncClock();

export const serverNow = () => Date.now() + offset;

/** Текущее серверное время, обновляется `fps` раз в секунду. */
export function useServerNow(fps = 10): number {
  const [now, setNow] = useState(serverNow);
  useEffect(() => {
    const id = setInterval(() => setNow(serverNow()), 1000 / fps);
    return () => clearInterval(id);
  }, [fps]);
  return now;
}

// ─── Сессии по ролям ───────────────────────────────────────────────

export const store = {
  get<T>(key: string): T | null {
    try {
      return JSON.parse(localStorage.getItem(key) ?? 'null') as T | null;
    } catch {
      return null;
    }
  },
  set(key: string, value: unknown) {
    localStorage.setItem(key, JSON.stringify(value));
  },
  del(key: string) {
    localStorage.removeItem(key);
  },
};

/** Экран не гаснет, пока страница открыта (телефон, ТВ). */
export function useWakeLock() {
  useEffect(() => {
    let lock: WakeLockSentinel | null = null;
    const take = async () => {
      try {
        if (document.visibilityState === 'visible') lock = await navigator.wakeLock?.request('screen');
      } catch {
        /* не дали */
      }
    };
    void take();
    document.addEventListener('visibilitychange', take);
    return () => {
      document.removeEventListener('visibilitychange', take);
      void lock?.release();
    };
  }, []);
}
