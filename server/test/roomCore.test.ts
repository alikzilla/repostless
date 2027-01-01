import { describe, expect, it } from 'vitest';
import type { HostView, PlayerView, Post } from '@repostless/shared';
import { cleanOutcome } from '../src/collected.js';
import * as E from '../src/engine.js';
import { RoomCore, scrapeInfo, type Connection, type ConnectionData, type RoomPorts } from '../src/room/RoomCore.js';

/** Комната в памяти: соединения — массивы сообщений, время двигаем руками. */
function world() {
  let now = 1_000;
  let n = 0;
  let alarm: number | null = null;
  const conns: (Connection & { inbox: { e?: string; d?: unknown; a?: number; r?: unknown }[]; open: boolean })[] = [];
  const collected: Parameters<RoomPorts['collected']>[] = [];
  const played: string[] = [];
  const core = new RoomCore({
    connections: () => conns.filter((c) => c.open),
    save: () => {},
    setAlarm: (at) => (alarm = at),
    collected: (...args) => collected.push(args),
    played: (postIds) => played.push(...postIds),
    now: () => now,
    random: () => 0.5,
    randomToken: () => `t${++n}`,
  });
  core.create('ABCD', 'host');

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
      /** Событие без ответа (как `clock:probe`). */
      tell(e: string, d: unknown) {
        core.handle(conn, JSON.stringify({ e, d }));
      },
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
    collected,
    played,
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
  it('пульт знает, когда видео доиграет у последнего зрителя', () => {
    const w = world();
    const host = w.connect();
    host.ask('host:attach', { code: 'ABCD', hostToken: 'host' });
    const a = w.connect();
    const b = w.connect();
    a.ask('player:join', { code: 'ABCD', name: 'Аня', nick: 'anya' });
    b.ask('player:join', { code: 'ABCD', name: 'Боря', nick: 'borya' });
    w.core.room!.players.forEach((s, i) =>
      w.core.scrapeDone(s.id, s.nick, { status: 'ok', posts: w.posts(`p${i}`) }),
    );
    host.ask('host:action', { code: 'ABCD', hostToken: 'host', action: { type: 'start' } });
    const ends = () => host.view<HostView>().round!.videoEndsAt;
    const postId = host.view<HostView>().round!.post.id;
    expect(ends()).toBeNull();

    a.tell('board:videoLeft', { code: 'ABCD', postId, leftMs: 30_000 });
    expect(ends()).toBe(31_000);
    w.advance(2_000);
    b.tell('board:videoLeft', { code: 'ABCD', postId, leftMs: 30_000 });
    expect(ends()).toBe(33_000);

    // Чужой пост, мусор и посторонние оценку не меняют.
    b.tell('board:videoLeft', { code: 'ABCD', postId: 'другой', leftMs: 90_000 });
    b.tell('board:videoLeft', { code: 'ABCD', postId, leftMs: 'x' });
    b.tell('board:videoLeft', { code: 'ABCD', postId, leftMs: -5 });
    w.connect().tell('board:videoLeft', { code: 'ABCD', postId, leftMs: 90_000 });
    expect(ends()).toBe(33_000);

    // После раскрытия оценка остаётся, отвалившегося не ждём, новый раунд начинается с чистого листа.
    host.ask('host:action', { code: 'ABCD', hostToken: 'host', action: { type: 'next' } });
    expect(ends()).toBe(33_000);
    b.drop();
    expect(ends()).toBe(31_000);
    host.ask('host:action', { code: 'ABCD', hostToken: 'host', action: { type: 'next' } });
    expect(ends()).toBeNull();
  });

  it('вход, поиск постов, голос и раскрытие между двумя телефонами', () => {
    const w = world();
    const host = w.connect();
    expect(host.ask('host:attach', { code: 'abcd', hostToken: 'host' }).ok).toBe(true);
    const a = w.connect();
    const b = w.connect();
    const ja = a.ask('player:join', { code: 'ABCD', name: 'Аня', nick: '@anya' });
    const jb = b.ask('player:join', { code: 'ABCD', name: 'Боря', nick: 'borya' });
    expect(ja.ok && jb.ok).toBe(true);
    const [sa, sb] = w.core.room!.players;
    expect([sa!.nick, sb!.nick]).toEqual(['anya', 'borya']);
    w.core.scrapeStarted(sa!.id, 'anya');
    w.core.scrapeDone(sa!.id, 'anya', { status: 'ok', posts: w.posts('a') });
    w.core.scrapeDone(sb!.id, 'borya', { status: 'ok', posts: w.posts('b') });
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
    // Старый клиент шлёт `clientAt` без `reactionMs`: голос принимается по времени прихода.
    expect(voter.ask('player:vote', { code: 'ABCD', token: voterToken, targetId: ownerId.playerId, clientAt: 4_100 }).ok).toBe(true);
    expect(owner.ask('player:vote', { code: 'ABCD', token: ownerToken, targetId: voterId.playerId, clientAt: 4_100 }).ok).toBe(true);
    expect(voter.view<PlayerView>().round!.result!.correct).toBe(true);
  });

  it('показанные посты уходят в общую память по одному разу, а чужие сыгранные не берутся', () => {
    const w = world();
    const a = w.core.join('Аня', 'anya');
    const b = w.core.join('Боря', 'borya');
    w.core.scrapeDone(a.id, 'anya', { status: 'ok', posts: [...w.posts('a'), ...w.posts('c')] }, { recent: ['a1', 'a2', 'a3'], before: [] });
    w.core.scrapeDone(b.id, 'borya', { status: 'ok', posts: w.posts('b') }, { recent: [], before: [] });
    w.core.hostAction({ type: 'start' });
    expect(w.played).toHaveLength(1);
    while (w.core.room!.phase !== 'podium') w.core.hostAction({ type: 'next' });
    expect([...w.played].sort()).toEqual(['b1', 'b2', 'b3', 'c1', 'c2', 'c3']);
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

describe('честное нажатие', () => {
  /** Комната на троих, партия начата, голосование открыто. */
  function opened() {
    const w = world();
    const host = w.connect();
    host.ask('host:attach', { code: 'ABCD', hostToken: 'host' });
    const names = ['anya', 'borya', 'vika'];
    const phones = names.map((nick) => {
      const c = w.connect();
      const j = c.ask('player:join', { code: 'ABCD', name: nick, nick }).data as { playerId: string; token: string };
      return { c, ...j, nick };
    });
    for (const p of phones) w.core.scrapeDone(p.playerId, p.nick, { status: 'ok', posts: w.posts(p.nick) });
    host.ask('host:action', { code: 'ABCD', hostToken: 'host', action: { type: 'start' } });
    w.advance(3_100);
    const room = w.core.room!;
    const ownerId = E.currentItem(room)!.ownerIds[0]!;
    const owner = phones.find((p) => p.playerId === ownerId)!;
    const voters = phones.filter((p) => p.playerId !== ownerId);
    return { w, room, owner, voters };
  }

  /** Замерить пинг соединения: ping → probe через `ms`. */
  function measure(w: ReturnType<typeof world>, phone: ReturnType<ReturnType<typeof world>['connect']>, ms: number) {
    const r = phone.ask('clock:ping', {}) as unknown as { t: number; probe: string };
    w.advance(ms);
    phone.tell('clock:probe', { probe: r.probe });
    return r;
  }

  it('clock:ping отвечает временем и меткой замера, clock:probe пишет пинг', () => {
    const w = world();
    const c = w.connect();
    const r = measure(w, c, 120);
    expect(typeof r.t).toBe('number');
    expect(typeof r.probe).toBe('string');
    expect(c.conn.getData().rtts).toEqual([120]);
  });

  it('реакция с телефона, сверенная с пингом', () => {
    const { w, room, owner, voters } = opened();
    const [x, y] = voters as [(typeof voters)[0], (typeof voters)[0]];
    measure(w, x.c, 120);
    measure(w, y.c, 120);
    const openedAt = room.round!.voteOpenAt!;
    // Два замера заняли 240 мс; голоса приходят через 3000 мс после открытия.
    w.advance(3000 - 240);
    expect(x.c.ask('player:vote', { code: 'ABCD', token: x.token, targetId: owner.playerId, reactionMs: 1000 }).ok).toBe(true);
    expect(y.c.ask('player:vote', { code: 'ABCD', token: y.token, targetId: owner.playerId, reactionMs: 2900 }).ok).toBe(true);
    expect(room.round!.votes[x.playerId]!.at).toBe(openedAt + 2780);
    expect(room.round!.votes[y.playerId]!.at).toBe(openedAt + 2900);
    owner.c.ask('player:vote', { code: 'ABCD', token: owner.token, targetId: x.playerId, reactionMs: 500 });
    const timerMs = room.settings.timerSec * 1000;
    expect(room.round!.gains[x.playerId]).toBe(E.scoreFor(openedAt + 2780, openedAt, timerMs));
  });

  it('голос, когда кнопки не горели, отклоняется', () => {
    const { owner, voters } = opened();
    const x = voters[0]!;
    expect(x.c.ask('player:vote', { code: 'ABCD', token: x.token, targetId: owner.playerId, reactionMs: null })).toEqual({
      ok: false,
      error: 'Голосование ещё не открыто',
    });
  });
});

describe('карточка «Это вы?»', () => {
  function lobby() {
    const w = world();
    const host = w.connect();
    host.ask('host:attach', { code: 'ABCD', hostToken: 'host' });
    const a = w.connect();
    const ja = a.ask('player:join', { code: 'ABCD', name: 'Аня', nick: 'anya' }).data as { playerId: string; token: string };
    return { w, host, a, ja };
  }
  const profile = { nickname: 'Аня', avatar: 'https://cdn/anya.jpg' };

  it('«Да, это я» подтверждает и показывает аватар ведущему', () => {
    const { host, a, ja } = lobby();
    expect(host.view<HostView>().players[0]).toMatchObject({ confirmed: false });
    expect(a.ask('player:confirm', { code: 'ABCD', token: ja.token, profile }).ok).toBe(true);
    expect(a.view<PlayerView>().me).toMatchObject({ profile, confirmed: true });
    expect(host.view<HostView>().players[0]).toMatchObject({ avatar: profile.avatar, confirmed: true });
  });

  it('TikTok не ответил: подтвердить можно и без профиля', () => {
    const { a, ja } = lobby();
    expect(a.ask('player:confirm', { code: 'ABCD', token: ja.token }).ok).toBe(true);
    expect(a.view<PlayerView>().me).toMatchObject({ profile: null, confirmed: true });
  });

  it('смена ника: сбор заново, профиль и подтверждение сброшены', () => {
    const { a, ja } = lobby();
    a.ask('player:confirm', { code: 'ABCD', token: ja.token, profile });
    expect(a.ask('player:changeNick', { code: 'ABCD', token: ja.token, nick: '@Boris' }).ok).toBe(true);
    const me = a.view<PlayerView>().me;
    expect(me).toMatchObject({ nick: 'boris', profile: null, confirmed: false });
    expect(me.scrape.status).toBe('queued');
  });

  it('поздний итог старого ника не применяется', () => {
    const { w, a, ja } = lobby();
    a.ask('player:changeNick', { code: 'ABCD', token: ja.token, nick: 'boris' });
    w.core.scrapeDone(ja.playerId, 'anya', { status: 'ok', posts: [], profile });
    expect(a.view<PlayerView>().me.profile).toBeNull();
  });

  it('итог поиска тоже приносит профиль, «нет такого ника» его стирает', () => {
    const { w, a, ja } = lobby();
    w.core.scrapeDone(ja.playerId, 'anya', { status: 'ok', posts: w.posts('a'), profile });
    expect(a.view<PlayerView>().me.profile).toEqual(profile);
    a.ask('player:changeNick', { code: 'ABCD', token: ja.token, nick: 'nobody' });
    w.core.scrapeDone(ja.playerId, 'nobody', { status: 'not_found', posts: [] });
    expect(a.view<PlayerView>().me.profile).toBeNull();
  });

  it('вход с запомненным подтверждённым профилем сразу подтверждён', () => {
    const w = world();
    const b = w.connect();
    b.ask('player:join', { code: 'ABCD', name: 'Боря', nick: 'borya', confirmed: true });
    expect(b.view<PlayerView>().me.confirmed).toBe(true);
  });

  it('пустой ник и смена после старта — ошибки', () => {
    const { w, host, a, ja } = lobby();
    expect(a.ask('player:changeNick', { code: 'ABCD', token: ja.token, nick: '  ' }).error).toBe('Введите TikTok-ник');
    const b = w.connect();
    const jb = b.ask('player:join', { code: 'ABCD', name: 'Боря', nick: 'borya' }).data as { playerId: string };
    w.core.scrapeDone(ja.playerId, 'anya', { status: 'ok', posts: w.posts('a') });
    w.core.scrapeDone(jb.playerId, 'borya', { status: 'ok', posts: w.posts('b') });
    // Неподтверждённые игроки старт не блокируют.
    expect(host.view<HostView>().canStart).toBe(true);
    host.ask('host:action', { code: 'ABCD', hostToken: 'host', action: { type: 'start' } });
    expect(a.ask('player:changeNick', { code: 'ABCD', token: ja.token, nick: 'x' }).error).toBe('Ник меняется только в лобби');
  });

  it('аватар уходит другим игрокам только в итогах', () => {
    const { w, host, a, ja } = lobby();
    const b = w.connect();
    const jb = b.ask('player:join', { code: 'ABCD', name: 'Боря', nick: 'borya' }).data as { playerId: string };
    a.ask('player:confirm', { code: 'ABCD', token: ja.token, profile });
    expect(JSON.stringify(b.view<PlayerView>())).not.toContain(profile.avatar);
    w.core.scrapeDone(ja.playerId, 'anya', { status: 'ok', posts: w.posts('a') });
    w.core.scrapeDone(jb.playerId, 'borya', { status: 'ok', posts: w.posts('b') });
    host.ask('host:action', { code: 'ABCD', hostToken: 'host', action: { type: 'start' } });
    expect(JSON.stringify(b.view<PlayerView>())).not.toContain(profile.avatar);
    while (w.core.room!.phase !== 'podium') w.core.hostAction({ type: 'next' });
    expect(b.view<PlayerView>().standings.find((s) => s.id === ja.playerId)!.avatar).toBe(profile.avatar);
  });
});

describe('итог поиска на карточке', () => {
  it('репостам нужен вход в TikTok — карточка это знает', () => {
    const info = scrapeInfo({ status: 'login', posts: [], sources: { reposts: 'login', likes: 'private' } }, []);
    expect(info.repostsNeedLogin).toBe(true);
    expect(info.repostsHidden).toBe(true);
  });
  it('репосты просто закрыты — вход не поможет', () => {
    const info = scrapeInfo({ status: 'private', posts: [], sources: { reposts: 'private', likes: 'private' } }, []);
    expect(info.repostsNeedLogin).toBeUndefined();
  });
});

describe('посты от расширения ведущего', () => {
  const post = (id: string, extra = {}) => ({ id, type: 'video', kind: 'repost', images: [], ...extra });

  it('комната принимает их только с ключом ведущего и показывает ход', () => {
    const w = world();
    const host = w.connect();
    host.ask('host:attach', { code: 'ABCD', hostToken: 'host' });
    const guest = w.connect();
    const { playerId } = guest.ask('player:join', { code: 'ABCD', name: 'Аня', nick: 'anya' }).data as { playerId: string };
    const action = { type: 'collected', playerId, nick: 'anya', outcome: { status: 'ok', posts: [post('70000001')] } };
    expect(guest.ask('host:action', { code: 'ABCD', hostToken: 'x', action }).ok).toBe(false);
    host.ask('host:action', { code: 'ABCD', hostToken: 'host', action: { type: 'collecting', playerId, nick: 'anya' } });
    expect(host.view<HostView>().players[0]!.scrape.status).toBe('running');
    host.ask('host:action', { code: 'ABCD', hostToken: 'host', action });
    expect(w.collected).toHaveLength(1);
    const [id, nick, outcome] = w.collected[0]!;
    w.core.scrapeDone(id, nick, outcome);
    expect(host.view<HostView>().players[0]!.scrape).toMatchObject({ status: 'ok', reposts: 1 });
  });

  it('ход сбора виден всем, не больше заданного и только пока сбор идёт', () => {
    const w = world();
    const host = w.connect();
    host.ask('host:attach', { code: 'ABCD', hostToken: 'host' });
    const phone = w.connect();
    const { playerId } = phone.ask('player:join', { code: 'ABCD', name: 'Аня', nick: 'anya' }).data as { playerId: string };
    const act = (action: unknown) => host.ask('host:action', { code: 'ABCD', hostToken: 'host', action }).ok;
    expect(act({ type: 'settings', settings: { collect: { reposts: 15, likes: 0 } } })).toBe(true);
    const report = (reposts: unknown, likes: unknown, nick = 'anya') => act({ type: 'progress', playerId, nick, reposts, likes });

    report(3, 0);
    expect(phone.view<PlayerView>().me.scrape).toEqual({ status: 'queued', count: 0 });
    act({ type: 'collecting', playerId, nick: 'anya' });
    // Настройку сменили посреди сбора: у этого игрока цель прежняя.
    act({ type: 'settings', settings: { collect: { reposts: 30, likes: 10 } } });
    report(7, 4);
    const at7 = { status: 'running', count: 7, reposts: 7, likes: 0, want: { reposts: 15, likes: 0 } };
    expect(phone.view<PlayerView>().me.scrape).toEqual(at7);
    expect(host.view<HostView>().players[0]!.scrape).toEqual(at7);
    const sent = phone.conn.inbox.length;
    report(7, 0);
    report(9, 0, 'другой');
    expect(phone.conn.inbox.length).toBe(sent);
    report('x', -1);
    expect(phone.view<PlayerView>().me.scrape.count).toBe(0);
    report(99, 0);
    expect(phone.view<PlayerView>().me.scrape.reposts).toBe(15);

    w.core.scrapeDone(playerId, 'anya', { status: 'ok', posts: w.posts('a') });
    report(5, 0);
    expect(phone.view<PlayerView>().me.scrape).toEqual({ status: 'ok', count: 3, reposts: 3, likes: 0 });
  });

  it('чужие ссылки, пути и лишние поля отсекаются', () => {
    const out = cleanOutcome({
      status: 'ok',
      sources: { reposts: 'ok', likes: 'что-то' },
      profile: { nickname: 'Аня', avatar: 'javascript:alert(1)' },
      posts: [
        post('70000001', { cover: 'http://x', authorAvatar: 'https://cdn/a.jpg', extra: 1, stats: { likes: 5, shares: 'много' } }),
        post('70000001'),
        post('../../1'),
        post('70000002', { type: 'photo', images: ['https://evil/1.jpg', 'media/../x'] }),
        post('70000003', { type: 'photo', images: ['media/ABCD/70000003/1'], audio: 'media/ABCD/70000003/audio' }),
        null,
      ],
    });
    expect(out.posts.map((p) => p.id)).toEqual(['70000001', '70000003']);
    expect(out.posts[0]).toMatchObject({ cover: '', authorAvatar: 'https://cdn/a.jpg', stats: { likes: 5, shares: 0 } });
    expect(out.posts[0]).not.toHaveProperty('extra');
    expect(out.posts[1]!.audio).toBe('media/ABCD/70000003/audio');
    expect(out.sources).toEqual({ reposts: 'ok', likes: 'error' });
    expect(out.profile).toEqual({ nickname: 'Аня', avatar: '' });
    expect(cleanOutcome(null)).toEqual({ status: 'error', posts: [] });
    expect(cleanOutcome({ status: 'ok', posts: [] }).status).toBe('empty');
  });
});
