import { describe, expect, it } from 'vitest';
import type { HostView, PlayerView, Post } from '@rg/shared';
import { RoomCore, type Connection, type ConnectionData, type ScrapeRequest } from '../src/room/RoomCore.js';

/** Комната в памяти: соединения — массивы сообщений, время двигаем руками. */
function world() {
  let now = 1_000;
  let n = 0;
  let alarm: number | null = null;
  const conns: (Connection & { inbox: { e?: string; d?: unknown; a?: number; r?: unknown }[]; open: boolean })[] = [];
  const scrapes: ScrapeRequest[] = [];
  const core = new RoomCore({
    connections: () => conns.filter((c) => c.open),
    save: () => {},
    setAlarm: (at) => (alarm = at),
    scrape: (req) => scrapes.push(req),
    now: () => now,
    random: () => 0.5,
    randomToken: () => `t${++n}`,
  });
  core.create('ABCD', 'host', { online: true, mock: true });

  function connect() {
    let data: ConnectionData = { role: null, playerId: null };
    const conn = {
      inbox: [] as { e?: string; d?: unknown; a?: number; r?: unknown }[],
      open: true,
      send(m: string) {
        conn.inbox.push(JSON.parse(m));
      },
      close() {
        conn.open = false;
      },
      getData: () => data,
      setData: (d: ConnectionData) => (data = d),
    };
    conns.push(conn);
    let id = 0;
    return {
      conn,
      ask(e: string, d: unknown) {
        const i = ++id;
        core.handle(conn, JSON.stringify({ e, d, i }));
        return conn.inbox.filter((m) => m.a === i).at(-1)!.r as { ok: boolean; data?: unknown; error?: string };
      },
      view<T>() {
        return conn.inbox.filter((m) => m.e === 'view').at(-1)?.d as T;
      },
      drop() {
        conn.open = false;
        core.disconnected(conn);
      },
    };
  }

  const posts = (prefix: string): Post[] =>
    ['1', '2', '3'].map((i) => ({
      id: `${prefix}${i}`,
      type: 'video',
      images: [],
      audio: null,
      authorUniqueId: 'x',
      authorNickname: 'X',
      authorAvatar: '',
      desc: '',
      musicTitle: '',
      cover: '',
      createTime: 0,
      stats: { likes: 0, comments: 0, saves: 0, shares: 0 },
    }));

  return {
    core,
    connect,
    scrapes,
    posts,
    advance: (ms: number) => {
      now += ms;
      if (alarm !== null && alarm <= now) core.fireAlarm();
    },
    get alarm() {
      return alarm;
    },
  };
}

describe('комната по проводу', () => {
  it('вход, поиск постов, голос и раскрытие между двумя телефонами', () => {
    const w = world();
    const host = w.connect();
    expect(host.ask('host:attach', { code: 'abcd', hostToken: 'host' }).ok).toBe(true);
    const a = w.connect();
    const b = w.connect();
    const ja = a.ask('player:join', { code: 'ABCD', name: 'Аня', nick: '@anya' });
    const jb = b.ask('player:join', { code: 'ABCD', name: 'Боря', nick: 'borya' });
    expect(ja.ok && jb.ok).toBe(true);
    expect(w.scrapes.map((s) => s.nick)).toEqual(['anya', 'borya']);

    const [sa, sb] = w.scrapes;
    w.core.scrapeStarted(sa!.playerId, 'anya');
    w.core.scrapeDone(sa!.playerId, 'anya', { status: 'ok', posts: w.posts('a') }, { online: true, mock: false });
    w.core.scrapeDone(sb!.playerId, 'borya', { status: 'ok', posts: w.posts('b') }, { online: true, mock: false });
    expect(host.view<HostView>().canStart).toBe(true);

    expect(host.ask('host:action', { code: 'ABCD', hostToken: 'host', action: { type: 'start' } }).ok).toBe(true);
    // Голосование открывается само через 3 секунды без доски.
    w.advance(3_100);
    const va = a.view<PlayerView>();
    expect(va.round!.voteOpen).toBe(true);
    const tokenA = (ja.data as { token: string }).token;
    const tokenB = (jb.data as { token: string }).token;
    const mineA = va.round!.mine;
    // Не владелец голосует за владельца, владелец — для вида.
    const voter = mineA ? b : a;
    const owner = mineA ? a : b;
    const voterToken = mineA ? tokenB : tokenA;
    const ownerToken = mineA ? tokenA : tokenB;
    const ownerId = (mineA ? ja : jb).data as { playerId: string };
    const voterId = (mineA ? jb : ja).data as { playerId: string };
    expect(voter.ask('player:vote', { code: 'ABCD', token: voterToken, targetId: ownerId.playerId, clientAt: 4_100 }).ok).toBe(true);
    expect(owner.ask('player:vote', { code: 'ABCD', token: ownerToken, targetId: voterId.playerId, clientAt: 4_100 }).ok).toBe(true);
    expect(voter.view<PlayerView>().round!.result!.correct).toBe(true);
  });

  it('чужой токен ведущего не пускают, неизвестную комнату — тоже', () => {
    const w = world();
    const c = w.connect();
    expect(c.ask('host:attach', { code: 'ABCD', hostToken: 'nope' }).error).toBe('Нет доступа ведущего');
    expect(c.ask('board:attach', { code: 'ZZZZ' }).error).toBe('Комната не найдена');
  });

  it('отвалившийся игрок помечается не в сети, вернувшийся по токену — снова в сети', () => {
    const w = world();
    const host = w.connect();
    host.ask('host:attach', { code: 'ABCD', hostToken: 'host' });
    const a = w.connect();
    const j = a.ask('player:join', { code: 'ABCD', name: 'Аня', nick: 'anya' }).data as { token: string };
    expect(host.view<HostView>().players[0]!.connected).toBe(true);
    a.drop();
    expect(host.view<HostView>().players[0]!.connected).toBe(false);
    const again = w.connect();
    expect(again.ask('player:rejoin', { code: 'ABCD', token: j.token }).ok).toBe(true);
    expect(host.view<HostView>().players[0]!.connected).toBe(true);
  });

  it('боты в демо голосуют сами по будильнику', () => {
    const w = world();
    const host = w.connect();
    host.ask('host:attach', { code: 'ABCD', hostToken: 'host' });
    expect(host.ask('host:action', { code: 'ABCD', hostToken: 'host', action: { type: 'addBots' } }).ok).toBe(true);
    for (const [i, s] of w.scrapes.entries())
      w.core.scrapeDone(s.playerId, s.nick, { status: 'ok', posts: w.posts(`p${i}`) }, { online: true, mock: true });
    host.ask('host:action', { code: 'ABCD', hostToken: 'host', action: { type: 'start' } });
    w.advance(3_100); // голосование открылось
    for (let i = 0; i < 20; i++) w.advance(1_000);
    expect(host.view<HostView>().phase).toBe('reveal');
  });

  it('ноутбук отвалился: ведущий видит это сразу', () => {
    const w = world();
    const host = w.connect();
    host.ask('host:attach', { code: 'ABCD', hostToken: 'host' });
    expect(host.view<HostView>().agentOnline).toBe(true);
    w.core.agentChanged({ online: false, mock: false });
    expect(host.view<HostView>().agentOnline).toBe(false);
  });

  it('выгнанный игрок получает kicked и больше не видит комнату', () => {
    const w = world();
    const host = w.connect();
    host.ask('host:attach', { code: 'ABCD', hostToken: 'host' });
    const a = w.connect();
    const j = a.ask('player:join', { code: 'ABCD', name: 'Аня', nick: 'anya' }).data as { playerId: string };
    host.ask('host:action', { code: 'ABCD', hostToken: 'host', action: { type: 'kick', playerId: j.playerId } });
    expect(a.conn.inbox.some((m) => m.e === 'kicked')).toBe(true);
    expect(host.view<HostView>().players).toHaveLength(0);
  });
});
