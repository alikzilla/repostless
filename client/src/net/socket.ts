import { useEffect, useState, useSyncExternalStore } from 'react';
import { CLOSE_ROOM_GONE, type Ack, type ClientToServer, type View, type WireMessage } from '@repostless/shared';

type Handler = (...args: never[]) => void;

/** Пульс: сервер отвечает «pong», не просыпаясь. */
const HEARTBEAT_MS = 20_000;
/** Столько тишины — и соединение считаем мёртвым (телефон уснул, сменил сеть). */
const SILENCE_LIMIT_MS = 45_000;
/** Сколько ждём ответа на запрос, пока соединения нет. */
const REQUEST_TIMEOUT_MS = 12_000;
const RECONNECT_MIN_MS = 400;
const RECONNECT_MAX_MS = 5_000;

/** События, которые сами по себе не должны ждать связи: потерялись — и ладно. */
const FIRE_AND_FORGET = new Set(['clock:ping', 'clock:probe', 'board:playing', 'board:videoLeft']);
/** События, которые подключают к комнате по коду из данных. */
const ENTER = new Set(['host:attach', 'board:attach', 'player:join', 'player:rejoin']);

interface Pending {
  event: string;
  data: unknown;
  ack: ((result: unknown) => void) | null;
  timer: number | null;
}

/**
 * Соединение с комнатой, как в Свояке. Наружу — те же `emit`, `on`, `off` и
 * `connected`, что были у Socket.IO, поэтому экраны о замене почти не знают.
 * Внутри — голый WebSocket на `/ws/<код>`: на Cloudflare комнату держит Durable
 * Object. Соединение само переподключается, держит пульс и проверяет связь,
 * когда телефон просыпается.
 *
 * Комната выбирается по коду из запроса: `host:attach`, `board:attach`,
 * `player:join` и `player:rejoin` подключают к своей комнате, `host:create`
 * создаёт новую по HTTP.
 */
class RoomSocket {
  private ws: WebSocket | null = null;
  private code: string | null = null;
  private readonly listeners = new Map<string, Set<Handler>>();
  private readonly waiting = new Map<number, (result: unknown) => void>();
  private queue: Pending[] = [];
  private nextId = 1;
  private reconnectDelay = RECONNECT_MIN_MS;
  private reconnectTimer: number | null = null;
  private heartbeat: number | null = null;
  private lastHeard = 0;
  private wasOpen = false;
  /** Пока комната не выбрана, связь «есть»: сервер не нужен, чтобы ждать. */
  connected = true;

  constructor() {
    if (typeof window === 'undefined') return;
    window.addEventListener('online', () => this.reconnectNow());
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') this.checkAlive();
    });
  }

  on(event: string, handler: Handler): this {
    let set = this.listeners.get(event);
    if (!set) {
      set = new Set();
      this.listeners.set(event, set);
    }
    set.add(handler);
    return this;
  }

  off(event: string, handler?: Handler): this {
    if (handler) this.listeners.get(event)?.delete(handler);
    else this.listeners.delete(event);
    return this;
  }

  /** Как у Socket.IO: последним аргументом может идти подтверждение. */
  emit(event: string, ...args: unknown[]): this {
    const last = args.at(-1);
    const ack = typeof last === 'function' ? (last as (result: unknown) => void) : null;
    const data = ack ? (args.length > 1 ? args[0] : undefined) : args[0];
    void this.request(event, data, ack);
    return this;
  }

  private dispatch(event: string, ...args: unknown[]): void {
    for (const handler of this.listeners.get(event) ?? []) {
      (handler as (...values: unknown[]) => void)(...args);
    }
  }

  private async request(event: string, data: unknown, ack: ((result: unknown) => void) | null): Promise<void> {
    const reply = ack ?? (() => {});

    if (event === 'host:create') {
      reply(await this.createRoom());
      return;
    }

    if (ENTER.has(event) && data) {
      const code = (data as { code?: unknown }).code;
      if (typeof code === 'string') this.target(code);
    }

    if (!this.code) {
      if (!FIRE_AND_FORGET.has(event)) reply({ ok: false, error: 'Вы не в комнате' });
      return;
    }

    if (this.ws?.readyState === WebSocket.OPEN) {
      this.send(event, data, ack);
      return;
    }
    if (FIRE_AND_FORGET.has(event)) return;

    const pending: Pending = { event, data, ack, timer: null };
    pending.timer = window.setTimeout(() => {
      this.queue = this.queue.filter((item) => item !== pending);
      reply({ ok: false, error: 'Нет связи с сервером' });
    }, REQUEST_TIMEOUT_MS);
    this.queue.push(pending);
  }

  private send(event: string, data: unknown, ack: ((result: unknown) => void) | null): void {
    const message: Record<string, unknown> = { e: event };
    if (data !== undefined) message['d'] = data;
    if (ack) {
      const id = this.nextId++;
      message['i'] = id;
      this.waiting.set(id, ack);
    }
    this.ws?.send(JSON.stringify(message));
  }

  /** Комната создаётся по HTTP; ведущий подключается к ней следом через `host:attach`. */
  private async createRoom(): Promise<unknown> {
    let response: Response;
    try {
      response = await fetch('/api/rooms', { method: 'POST' });
    } catch {
      return { ok: false, error: 'Нет связи с сервером' };
    }
    const body = (await response.json().catch(() => ({}))) as { code?: string; hostToken?: string; error?: string };
    if (!response.ok || !body.code || !body.hostToken) return { ok: false, error: body.error ?? `Ошибка ${response.status}` };
    return { ok: true, data: { code: body.code, hostToken: body.hostToken } };
  }

  /** Подключиться к комнате с этим кодом (null — отключиться). */
  private target(code: string | null): void {
    if (code === this.code && (code === null || this.ws)) return;
    this.code = code;
    this.closeSocket();
    this.wasOpen = false;
    this.reconnectDelay = RECONNECT_MIN_MS;
    if (code === null) {
      this.failQueue('Вы вышли из комнаты');
      this.setConnected(true);
      return;
    }
    this.open();
  }

  private open(): void {
    if (!this.code || typeof window === 'undefined') return;
    const scheme = window.location.protocol === 'https:' ? 'wss' : 'ws';
    const ws = new WebSocket(`${scheme}://${window.location.host}/ws/${this.code}`);
    this.ws = ws;

    ws.onopen = () => {
      if (this.ws !== ws) return;
      this.lastHeard = Date.now();
      this.reconnectDelay = RECONNECT_MIN_MS;
      this.startHeartbeat();
      const reconnected = this.wasOpen;
      this.wasOpen = true;
      // Сначала очередь: в ней может лежать сам вход в комнату.
      const queued = this.queue;
      this.queue = [];
      for (const item of queued) {
        if (item.timer !== null) clearTimeout(item.timer);
        this.send(item.event, item.data, item.ack);
      }
      this.setConnected(true);
      // После обрыва экраны сами возвращаются в комнату по сохранённой сессии.
      if (reconnected) this.dispatch('connect');
      this.dispatch('open');
    };

    ws.onmessage = (event: MessageEvent) => {
      if (this.ws !== ws) return;
      this.lastHeard = Date.now();
      if (typeof event.data !== 'string' || event.data === 'pong') return;
      let message: WireMessage;
      try {
        message = JSON.parse(event.data) as WireMessage;
      } catch {
        return;
      }
      if ('a' in message) {
        const ack = this.waiting.get(message.a);
        this.waiting.delete(message.a);
        ack?.(message.r);
        return;
      }
      this.dispatch(message.e, message.d);
    };

    ws.onclose = (event: CloseEvent) => {
      if (this.ws !== ws) return;
      this.ws = null;
      this.stopHeartbeat();
      this.failWaiting();
      if (event.code === CLOSE_ROOM_GONE) {
        this.code = null;
        this.failQueue('Комната закрыта');
        this.setConnected(true);
        return;
      }
      this.setConnected(false);
      this.scheduleReconnect();
    };
  }

  private setConnected(value: boolean): void {
    if (this.connected === value) return;
    this.connected = value;
    this.dispatch(value ? 'connect' : 'disconnect');
  }

  private scheduleReconnect(): void {
    if (this.reconnectTimer !== null || !this.code) return;
    this.reconnectTimer = window.setTimeout(() => {
      this.reconnectTimer = null;
      this.open();
    }, this.reconnectDelay);
    this.reconnectDelay = Math.min(RECONNECT_MAX_MS, this.reconnectDelay * 2);
  }

  private reconnectNow(): void {
    if (!this.code || this.ws?.readyState === WebSocket.OPEN) return;
    if (this.reconnectTimer !== null) clearTimeout(this.reconnectTimer);
    this.reconnectTimer = null;
    this.reconnectDelay = RECONNECT_MIN_MS;
    this.closeSocket();
    this.open();
  }

  /** Телефон проснулся: соединение могло умереть молча. Пингуем и ждём ответа. */
  private checkAlive(): void {
    if (!this.code) return;
    if (this.ws?.readyState !== WebSocket.OPEN) {
      this.reconnectNow();
      return;
    }
    const before = this.lastHeard;
    try {
      this.ws.send('ping');
    } catch {
      this.reconnectNow();
      return;
    }
    window.setTimeout(() => {
      if (this.lastHeard === before) this.dropAndReconnect();
    }, 3000);
  }

  private dropAndReconnect(): void {
    const ws = this.ws;
    if (!ws) return;
    this.ws = null;
    this.stopHeartbeat();
    this.failWaiting();
    try {
      ws.close();
    } catch {
      // уже закрыт
    }
    this.setConnected(false);
    this.scheduleReconnect();
  }

  private startHeartbeat(): void {
    this.stopHeartbeat();
    this.heartbeat = window.setInterval(() => {
      if (Date.now() - this.lastHeard > SILENCE_LIMIT_MS) {
        this.dropAndReconnect();
        return;
      }
      try {
        this.ws?.send('ping');
      } catch {
        this.dropAndReconnect();
      }
    }, HEARTBEAT_MS);
  }

  private stopHeartbeat(): void {
    if (this.heartbeat !== null) clearInterval(this.heartbeat);
    this.heartbeat = null;
  }

  private closeSocket(): void {
    if (this.reconnectTimer !== null) clearTimeout(this.reconnectTimer);
    this.reconnectTimer = null;
    this.stopHeartbeat();
    const ws = this.ws;
    this.ws = null;
    this.failWaiting();
    if (ws) {
      try {
        ws.close(1000);
      } catch {
        // уже закрыт
      }
    }
  }

  /** Запросы, ответ на которые уже не придёт: соединение, по которому их ждали, закрыто. */
  private failWaiting(): void {
    const waiting = [...this.waiting.values()];
    this.waiting.clear();
    for (const ack of waiting) ack({ ok: false, error: 'Связь прервалась' });
  }

  private failQueue(error: string): void {
    const queued = this.queue;
    this.queue = [];
    for (const item of queued) {
      if (item.timer !== null) clearTimeout(item.timer);
      if (!FIRE_AND_FORGET.has(item.event)) item.ack?.({ ok: false, error });
    }
  }
}

export const socket = new RoomSocket();

// ─── Связь ─────────────────────────────────────────────────────────

const connListeners = new Set<() => void>();
socket.on('connect', () => connListeners.forEach((l) => l()));
socket.on('disconnect', () => connListeners.forEach((l) => l()));

export function useConnected(): boolean {
  return useSyncExternalStore(
    (l) => (connListeners.add(l), () => connListeners.delete(l)),
    () => socket.connected,
  );
}

/** Вызов с подтверждением: ошибка сервера превращается в исключение с его текстом. */
export function call<T, P>(event: keyof ClientToServer, payload?: P): Promise<T> {
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error('Нет связи с сервером')), 15_000);
    const done: Ack<T> = (res) => {
      clearTimeout(timeout);
      if (res.ok) resolve(res.data);
      else reject(new Error(res.error));
    };
    if (payload === undefined) socket.emit(event, done);
    else socket.emit(event, payload, done);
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
    run();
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

function ping(): Promise<number | null> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(null), 3000);
    socket.emit('clock:ping', (r: { t?: unknown; probe?: unknown } | number) => {
      clearTimeout(timer);
      // Сразу замыкаем замер: по нему сервер мерит пинг до телефона и сверяет время реакции.
      if (typeof r === 'object' && r && typeof r.probe === 'string') socket.emit('clock:probe', { probe: r.probe });
      const t = typeof r === 'number' ? r : r?.t;
      resolve(typeof t === 'number' ? t : null);
    });
  });
}

let syncing = false;
async function syncClock() {
  if (syncing) return;
  syncing = true;
  try {
    const samples: { rtt: number; off: number }[] = [];
    for (let i = 0; i < 5; i++) {
      const t0 = Date.now();
      const server = await ping();
      const t1 = Date.now();
      if (server !== null) samples.push({ rtt: t1 - t0, off: server - (t0 + t1) / 2 });
    }
    samples.sort((a, b) => a.rtt - b.rtt);
    if (samples[0]) offset = samples[0].off;
  } finally {
    syncing = false;
  }
}
// Каждый раз, когда соединение с комнатой открылось: по интернету часы важнее, чем в Wi-Fi.
socket.on('open', () => void syncClock());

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
