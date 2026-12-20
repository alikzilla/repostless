// Сервер игры: Express (статика клиента и медиа) + Socket.io (комнаты).
// Работает на ноутбуке ведущего: скрапер ходит в TikTok с домашнего IP.

import { rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { networkInterfaces } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { Server, type Socket } from 'socket.io';
import qrcode from 'qrcode-terminal';
import type { Ack, ClientToServer, ServerToClient } from '@rg/shared';
import { GameError, openVote, setConnected, vote } from './engine.js';
import { MockSource, mockSvg } from './mockSource.js';
import { RoomManager } from './rooms.js';
import { PythonSource, ScrapeService } from './scraper.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const DATA = path.join(ROOT, 'data');
const PORT = Number(process.env.PORT ?? 3000);
const MOCK = process.env.SCRAPER === 'mock';

const app = express();
const http = createServer(app);
const io = new Server<ClientToServer, ServerToClient>(http, { cors: { origin: true } });

// Скачанные картинки и музыка фото-постов: data/cache/media/<id>/…
app.use('/cache', express.static(path.join(DATA, 'cache'), { maxAge: '6h', fallthrough: true }));
app.get('/cache/mock/:n.svg', (req, res) => {
  res.type('image/svg+xml').send(mockSvg(Number(req.params.n) || 0));
});
app.get('/api/info', (_req, res) => {
  res.json({ publicUrl: publicUrl(), mock: MOCK });
});
const dist = path.join(ROOT, 'client/dist');
app.use(express.static(dist));
app.get(/^\/(host|board|join|play)?$/, (_req, res) => res.sendFile(path.join(dist, 'index.html')));

// Заглушка раздаёт демо-посты по порядку входа: старый кэш после перезапуска дал бы пересечения.
if (MOCK) rmSync(path.join(DATA, 'cache-mock'), { recursive: true, force: true });

const scraper = new ScrapeService(
  MOCK ? new MockSource(1500, path.join(DATA, 'cache', 'demo.json')) : new PythonSource(path.join(ROOT, 'scraper')),
  path.join(DATA, MOCK ? 'cache-mock' : 'cache'),
  !MOCK,
);

const manager = new RoomManager(
  {
    toBoard: (code, v) => io.to(`${code}:board`).emit('view', v),
    toHost: (code, v) => io.to(`${code}:host`).emit('view', v),
    toPlayer: (code, id, v) => io.to(`${code}:p:${id}`).emit('view', v),
    kick: (code, id) => {
      io.to(`${code}:p:${id}`).emit('kicked');
      io.in(`${code}:p:${id}`).socketsLeave(`${code}:p:${id}`);
    },
  },
  scraper,
  path.join(DATA, MOCK ? 'rooms-mock' : 'rooms'),
  MOCK,
);

function lanAddress(): string {
  for (const list of Object.values(networkInterfaces()))
    for (const a of list ?? []) if (a.family === 'IPv4' && !a.internal) return a.address;
  return 'localhost';
}

function publicUrl(): string {
  return process.env.PUBLIC_URL ?? `http://${lanAddress()}:${process.env.CLIENT_PORT ?? PORT}`;
}

function handle<T>(cb: Ack<T> | undefined, fn: () => T): void {
  try {
    cb?.({ ok: true, data: fn() });
  } catch (e) {
    const msg = e instanceof GameError ? e.message : 'Ошибка сервера';
    if (!(e instanceof GameError)) console.error(e);
    cb?.({ ok: false, error: msg });
  }
}

type S = Socket<ClientToServer, ServerToClient>;

io.on('connection', (socket: S) => {
  let player: { code: string; id: string } | null = null;

  const bindPlayer = (code: string, id: string) => {
    if (player) void socket.leave(`${player.code}:p:${player.id}`);
    player = { code, id };
    void socket.join(`${code}:p:${id}`);
    const rt = manager.get(code);
    rt.mutate((room, now) => setConnected(room, id, true, now));
  };

  socket.on('clock:ping', (cb) => cb(Date.now()));

  socket.on('host:create', (cb) =>
    handle(cb, () => {
      const rt = manager.create();
      void socket.join(`${rt.room.code}:host`);
      rt.broadcast();
      return { code: rt.room.code, hostToken: rt.room.hostToken };
    }),
  );

  socket.on('host:attach', ({ code, hostToken }, cb) =>
    handle(cb, () => {
      const rt = manager.get(code);
      if (rt.room.hostToken !== hostToken) throw new GameError('Нет доступа ведущего');
      void socket.join(`${rt.room.code}:host`);
      rt.broadcast();
      return null;
    }),
  );

  socket.on('host:action', ({ code, hostToken, action }, cb) =>
    handle(cb, () => {
      const rt = manager.get(code);
      if (rt.room.hostToken !== hostToken) throw new GameError('Нет доступа ведущего');
      rt.hostAction(action);
      return null;
    }),
  );

  socket.on('board:attach', ({ code }, cb) =>
    handle(cb, () => {
      const rt = manager.get(code);
      void socket.join(`${rt.room.code}:board`);
      rt.broadcast();
      return null;
    }),
  );

  socket.on('board:playing', ({ code, index }) => {
    try {
      const rt = manager.get(code);
      if (rt.room.round?.index !== index) return;
      rt.mutate((room, now) => openVote(room, now));
    } catch {
      /* комнаты нет */
    }
  });

  socket.on('player:join', ({ code, name, nick }, cb) =>
    handle(cb, () => {
      const rt = manager.get(code);
      const p = rt.join(name, nick);
      bindPlayer(rt.room.code, p.id);
      return { playerId: p.id, token: p.token };
    }),
  );

  socket.on('player:rejoin', ({ code, token }, cb) =>
    handle(cb, () => {
      const rt = manager.get(code);
      const p = rt.room.players.find((x) => x.token === token);
      if (!p) throw new GameError('Игрок не найден');
      bindPlayer(rt.room.code, p.id);
      return { playerId: p.id };
    }),
  );

  socket.on('player:vote', ({ code, token, targetId, clientAt }, cb) =>
    handle(cb, () => {
      const rt = manager.get(code);
      const p = rt.room.players.find((x) => x.token === token);
      if (!p) throw new GameError('Игрок не найден');
      rt.mutate((room, now) => vote(room, p.id, targetId, Number(clientAt) || now, now));
      return null;
    }),
  );

  socket.on('disconnect', () => {
    if (!player) return;
    const { code, id } = player;
    // Другая вкладка того же игрока ещё на связи: он не отвалился.
    const still = io.sockets.adapter.rooms.get(`${code}:p:${id}`)?.size ?? 0;
    if (still > 0) return;
    try {
      manager.get(code).mutate((room, now) => setConnected(room, id, false, now));
    } catch {
      /* комнаты уже нет */
    }
  });
});

await manager.load();
http.listen(PORT, '0.0.0.0', () => {
  const url = publicUrl();
  console.log(`\n  ${'Чей репост?'} — сервер на порту ${PORT}${MOCK ? ' (скрапер-заглушка)' : ''}`);
  console.log(`  Ведущий: ${url}/host\n  Гости заходят по QR на доске или здесь:`);
  qrcode.generate(`${url}/join`, { small: true });
});
