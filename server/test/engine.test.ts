import { describe, expect, it } from 'vitest';
import { ownersPhrase, type Post } from '@repostless/shared';
import * as E from '../src/engine.js';
import { boardView, hostView, playerView } from '../src/projections.js';

function post(id: string): Post {
  return {
    id, type: 'video', images: [], audio: null, authorUniqueId: 'a', authorNickname: 'A', authorAvatar: '',
    desc: '', musicTitle: '', cover: '', createTime: 0, stats: { likes: 0, comments: 0, saves: 0, shares: 0 },
  };
}

function player(id: string, postIds: string[]): E.Player {
  return {
    id, token: `t-${id}`, name: id.toUpperCase(), nick: id, connected: true, score: 0,
    scrape: { status: 'ok', count: postIds.length }, posts: postIds.map(post), includeFew: true, joinedAt: 0, profile: null, confirmed: true,
  };
}

function seq(...values: number[]): E.Rng {
  let i = 0;
  return () => values[i++ % values.length]!;
}

function room(players: E.Player[]): E.Room {
  const r = E.createRoom('ABCD', 'host', 0);
  r.players = players;
  return r;
}

describe('пул', () => {
  it('пост, который есть у двух игроков, уходит из их своих постов в общий раунд', () => {
    const { take, shared } = E.planPool([player('a', ['x', 'a1', 'a2', 'a3']), player('b', ['x', 'b1', 'b2', 'b3'])], 6);
    expect(take.get('a')!.map((p) => p.id)).toEqual(['a1', 'a2', 'a3']);
    expect(take.get('b')!.map((p) => p.id)).toEqual(['b1', 'b2', 'b3']);
    expect(shared.map((it) => [it.post.id, it.ownerIds])).toEqual([['x', ['a', 'b']]]);
  });

  it('общих раундов не больше половины k', () => {
    const a = player('a', ['s1', 's2', 's3', 's4', 'a1', 'a2', 'a3', 'a4']);
    const b = player('b', ['s1', 's2', 's3', 's4', 'b1', 'b2', 'b3', 'b4']);
    const { k, shared } = E.planPool([a, b], 4);
    expect(k).toBe(4);
    expect(shared).toHaveLength(2);
  });

  it('у игрока все посты общие: свои раунды пусты, но общие идут в игру', () => {
    const r = room([player('a', ['x', 'y', 'z', 'a1', 'a2', 'a3']), player('b', ['x', 'y', 'z'])]);
    r.settings.perPlayer = 6;
    expect(E.startCheck(r)).toBeNull();
    E.startGame(r, 0, seq(0.3));
    expect(r.pool.filter((it) => it.ownerIds.length === 2).length).toBeGreaterThan(0);
  });

  it('k = минимум среди тех, у кого не меньше трёх, и не больше настройки', () => {
    const players = [player('a', ['1', '2', '3', '4', '5']), player('b', ['6', '7', '8', '9']), player('c', ['10'])];
    const { k, take } = E.planPool(players, 6);
    expect(k).toBe(4);
    expect(take.get('a')).toHaveLength(4);
    expect(take.get('c')).toHaveLength(1);
    expect(E.planPool(players, 3).take.get('a')).toHaveLength(3);
  });

  it('игрок с 1–2 постами исключается, если ведущий так решил', () => {
    const c = player('c', ['10', '11']);
    c.includeFew = false;
    const { take } = E.planPool([player('a', ['1', '2', '3']), c], 6);
    expect(take.has('c')).toBe(false);
  });

  it('один владелец не идёт два раза подряд, когда это возможно', () => {
    for (let s = 0; s < 50; s++) {
      let x = s + 1;
      const rng = () => ((x = (x * 16807) % 2147483647) / 2147483647);
      const items = [
        ...['1', '2', '3', '4'].map((id) => ({ post: post(id), ownerIds: ['a'], kinds: {} })),
        ...['5', '6', '7'].map((id) => ({ post: post(id), ownerIds: ['b'], kinds: {} })),
        ...['8', '9'].map((id) => ({ post: post(id), ownerIds: ['c'], kinds: {} })),
      ];
      const out = E.shufflePool(items, rng);
      expect(out).toHaveLength(9);
      for (let i = 1; i < out.length; i++) expect(out[i]!.ownerIds).not.toEqual(out[i - 1]!.ownerIds);
    }
  });
});

describe('раунд и очки', () => {
  function started() {
    const r = room([player('a', ['a1', 'a2', 'a3']), player('b', ['b1', 'b2', 'b3']), player('c', ['c1', 'c2', 'c3'])]);
    E.startGame(r, 1000, seq(0.1, 0.5, 0.9));
    return r;
  }

  it('голосование открывается по сигналу доски или через 3 секунды', () => {
    const r = started();
    expect(r.round!.voteOpenAt).toBeNull();
    E.tick(r, 1000 + E.OPEN_FALLBACK_MS);
    expect(r.round!.voteOpenAt).toBe(4000);
    expect(r.round!.deadline).toBe(4000 + 20_000);
  });

  it('за себя нельзя, голос не меняется', () => {
    const r = started();
    E.openVote(r, 2000);
    const owner = E.currentItem(r)!.ownerIds[0]!;
    const other = r.players.find((p) => p.id !== owner)!;
    expect(() => E.vote(r, other.id, other.id, 2000, 2000)).toThrow();
    E.vote(r, other.id, owner, 2000, 2000);
    expect(() => E.vote(r, other.id, owner, 2100, 2100)).toThrow();
  });

  it('быстрый верный ответ ~1000, владелец +250 за каждого обманутого', () => {
    const r = started();
    E.openVote(r, 2000);
    const owner = E.currentItem(r)!.ownerIds[0]!;
    const [x, y] = r.players.filter((p) => p.id !== owner);
    E.vote(r, x!.id, owner, 2000, 2000); // мгновенно и верно
    E.vote(r, y!.id, x!.id, 12_000, 12_000); // мимо
    E.vote(r, owner, x!.id, 3000, 3000); // владелец «для вида»
    expect(r.phase).toBe('reveal');
    expect(r.round!.gains[x!.id]).toBe(1000);
    expect(r.round!.gains[y!.id]).toBeUndefined();
    expect(r.round!.gains[owner]).toBe(250);
  });

  it('пауза не съедает очки: начало голосования сдвигается вместе с дедлайном', () => {
    const r = started();
    E.openVote(r, 2000);
    E.togglePause(r, 4000);
    E.togglePause(r, 14_000);
    expect(r.round!.voteOpenAt).toBe(12_000);
    expect(r.round!.deadline).toBe(2000 + 20_000 + 10_000);
    const owner = E.currentItem(r)!.ownerIds[0]!;
    const [x] = r.players.filter((p) => p.id !== owner);
    E.vote(r, x!.id, owner, r.round!.voteOpenAt! + 2000, 16_000);
    E.reveal(r, 16_000);
    expect(r.round!.gains[x!.id]).toBe(E.scoreFor(4000, 2000, 20_000));
  });

  it('очки: от 1000 до 500 по оставшемуся времени', () => {
    expect(E.scoreFor(0, 0, 20_000)).toBe(1000);
    expect(E.scoreFor(10_000, 0, 20_000)).toBe(750);
    expect(E.scoreFor(25_000, 0, 20_000)).toBe(500);
  });

  it('метка клиента обрезается окном голосования', () => {
    const r = started();
    E.openVote(r, 2000);
    const owner = E.currentItem(r)!.ownerIds[0]!;
    const x = r.players.find((p) => p.id !== owner)!;
    E.vote(r, x.id, owner, 0, 5000); // клиент «нажал» до открытия
    expect(r.round!.votes[x.id]!.at).toBe(2000);
  });

  it('по таймеру — раскрытие; не ответивший не считается обманутым', () => {
    const r = started();
    E.openVote(r, 2000);
    E.tick(r, 22_000);
    expect(r.phase).toBe('reveal');
    expect(r.round!.gains).toEqual({});
  });

  it('пауза замораживает таймер', () => {
    const r = started();
    E.openVote(r, 2000);
    E.togglePause(r, 12_000);
    E.tick(r, 50_000);
    expect(r.phase).toBe('round');
    E.togglePause(r, 50_000);
    expect(r.round!.deadline).toBe(60_000);
  });

  it('пропуск убирает пост без очков; после последнего — подиум', () => {
    const r = started();
    const total = r.pool.length;
    E.skip(r, 2000);
    expect(r.pool).toHaveLength(total - 1);
    for (let i = 0; i < 20 && r.phase !== 'podium'; i++) {
      E.reveal(r, 3000);
      E.next(r, 3000);
    }
    expect(r.phase).toBe('podium');
  });

  it('места: при равенстве очков место общее', () => {
    const m = E.places([{ id: 'a', score: 10 }, { id: 'b', score: 10 }, { id: 'c', score: 5 }]);
    expect([m.get('a'), m.get('b'), m.get('c')]).toEqual([1, 1, 3]);
  });
});

describe('секретность', () => {
  it('до раскрытия владелец не попадает ни в доску, ни к ведущему, ни к другим игрокам', () => {
    const r = room([player('a', ['a1', 'a2', 'a3']), player('b', ['b1', 'b2', 'b3']), player('c', ['c1', 'c2', 'c3'])]);
    E.startGame(r, 0, seq(0.3, 0.7));
    E.openVote(r, 100);
    const owner = E.currentItem(r)!.ownerIds[0]!;
    for (const v of [boardView(r), hostView(r)]) {
      const json = JSON.stringify(v);
      expect(json).not.toContain('ownerId');
      expect(json).not.toContain('"owners"');
      expect(v.round!.reveal).toBeNull();
    }
    const views = r.players.map((p) => playerView(r, p.id)!);
    for (const v of views) {
      expect(JSON.stringify(v)).not.toContain('ownerId');
      expect(JSON.stringify(v)).not.toContain('"owners"');
      expect(v.round!.mine).toBe(v.me.id === owner);
    }
    // Пул по игрокам на клиент не уходит никогда.
    expect(JSON.stringify(boardView(r))).not.toContain('"posts"');
    // Экран владельца устроен так же, как у остальных.
    const mineView = views.find((v) => v.me.id === owner)!;
    const otherView = views.find((v) => v.me.id !== owner)!;
    expect(Object.keys(mineView.round!).sort()).toEqual(Object.keys(otherView.round!).sort());
    expect(mineView.others).toHaveLength(otherView.others.length);
  });

  it('голос владельца для вида учитывается в счётчике, как обычный', () => {
    const r = room([player('a', ['a1', 'a2', 'a3']), player('b', ['b1', 'b2', 'b3']), player('c', ['c1', 'c2', 'c3'])]);
    E.startGame(r, 0, seq(0.3));
    E.openVote(r, 100);
    const owner = E.currentItem(r)!.ownerIds[0]!;
    const x = r.players.find((p) => p.id !== owner)!;
    expect(boardView(r).round!.eligible).toBe(3);
    E.vote(r, owner, x.id, 200, 200);
    expect(boardView(r).round!.voted).toBe(1);
    expect(r.phase).toBe('round');
  });

  it('после раскрытия владелец виден всем', () => {
    const r = room([player('a', ['a1', 'a2', 'a3']), player('b', ['b1', 'b2', 'b3'])]);
    E.startGame(r, 0, seq(0.3));
    E.reveal(r, 100);
    const owner = E.currentItem(r)!.ownerIds[0]!;
    expect(boardView(r).round!.reveal!.owners.map((o) => o.id)).toEqual([owner]);
  });
});

describe('лайки и режимы', () => {
  const liked = (id: string): Post => ({ ...post(id), kind: 'like' });
  function mixed(id: string, reposts: string[], likes: string[]): E.Player {
    const p = player(id, reposts);
    p.posts = [...reposts.map(post), ...likes.map(liked)];
    return p;
  }

  it('режим выбирает репосты, лайки или всё вместе; без kind — это репост', () => {
    const players = [mixed('a', ['a1', 'a2', 'a3'], ['al1', 'al2', 'al3']), mixed('b', ['b1', 'b2', 'b3'], ['bl1', 'bl2', 'bl3'])];
    const ids = (source: 'reposts' | 'likes' | 'both', k = 6) =>
      E.planPool(players, k, { source }).take.get('a')!.map((p) => p.id);
    expect(ids('reposts')).toEqual(['a1', 'a2', 'a3']);
    expect(ids('likes')).toEqual(['al1', 'al2', 'al3']);
    expect(ids('both')).toEqual(['a1', 'al1', 'a2', 'al2', 'a3', 'al3']);
    // Всё вместе при k=4: и репосты, и лайки, а не одни репосты.
    expect(ids('both', 4)).toEqual(['a1', 'al1', 'a2', 'al2']);
  });

  it('видео, которое лайкнул один, а репостнул другой: общий раунд в режиме «всё вместе»', () => {
    const players = [mixed('a', ['x', 'a1', 'a2', 'a3'], []), mixed('b', ['b1', 'b2', 'b3'], ['x'])];
    const { take, shared } = E.planPool(players, 6, { source: 'both' });
    expect(take.get('a')!.map((p) => p.id)).not.toContain('x');
    expect(take.get('b')!.map((p) => p.id)).not.toContain('x');
    expect(shared).toHaveLength(1);
    expect(shared[0]!.kinds).toEqual({ a: 'repost', b: 'like' });
    // В «Репостах» чужой лайк не в счёт: видео остаётся своим репостом у a.
    const reposts = E.planPool(players, 6, { source: 'reposts' });
    expect(reposts.take.get('a')!.map((p) => p.id)).toContain('x');
    expect(reposts.shared).toHaveLength(0);
  });

  it('игрок видит, репост это или лайк', () => {
    const r = room([mixed('a', [], ['al1', 'al2', 'al3']), mixed('b', [], ['bl1', 'bl2', 'bl3'])]);
    r.settings.source = 'likes';
    E.startGame(r, 0, seq(0.1, 0.7, 0.3));
    expect(playerView(r, 'a')!.round!.kind).toBe('like');
  });

  it('пустой режим: понятная подсказка', () => {
    const r = room([player('a', ['1', '2', '3']), player('b', ['4', '5', '6'])]);
    r.settings.source = 'likes';
    expect(E.startCheck(r)).toBe('Ни у кого нет лайков');
  });
});

describe('общий пост', () => {
  /** Комната, где первым раундом идёт пост `x`, который есть у a и b. */
  function sharedRound() {
    const r = room([player('a', ['x', 'a1', 'a2', 'a3']), player('b', ['x', 'b1', 'b2', 'b3']), player('c', ['c1', 'c2', 'c3']), player('d', ['d1', 'd2', 'd3'])]);
    E.startGame(r, 0, seq(0.5));
    const i = r.pool.findIndex((it) => it.ownerIds.length > 1);
    const [it] = r.pool.splice(i, 1);
    r.pool.unshift(it!);
    r.round!.index = 0;
    E.openVote(r, 1000);
    return r;
  }

  it('верен голос за любого из владельцев, оба владельца получают за каждого обманутого', () => {
    const r = sharedRound();
    expect(E.currentItem(r)!.ownerIds).toEqual(['a', 'b']);
    E.vote(r, 'c', 'b', 1000, 1000); // верно: b тоже владелец
    E.vote(r, 'd', 'c', 1000, 1000); // мимо
    E.vote(r, 'a', 'c', 1000, 1000); // владельцы — для вида
    expect(r.phase).toBe('round');
    E.vote(r, 'b', 'a', 1000, 1000); // голос владельца за другого владельца тоже не считается
    expect(r.phase).toBe('reveal');
    expect(r.round!.gains).toEqual({ c: 1000, a: 250, b: 250 });
  });

  it('оба владельца видят «это твой», до раскрытия никто не знает, что владельцев двое', () => {
    const r = sharedRound();
    const views = r.players.map((p) => playerView(r, p.id)!);
    expect(views.map((v) => v.round!.mine)).toEqual([true, true, false, false]);
    for (const v of [boardView(r), hostView(r), ...views]) expect(JSON.stringify(v)).not.toContain('"owners"');
    expect(boardView(r).round!.eligible).toBe(4);
  });

  it('после раскрытия видны оба владельца и как каждый отметил пост', () => {
    const r = sharedRound();
    E.reveal(r, 5000);
    expect(boardView(r).round!.reveal!.owners).toEqual([
      { id: 'a', name: 'A', kind: 'repost' },
      { id: 'b', name: 'B', kind: 'repost' },
    ]);
    const c = playerView(r, 'c')!.round!.result!;
    expect(c.owners.map((o) => o.id)).toEqual(['a', 'b']);
  });

  it('подпись владельцев', () => {
    expect(ownersPhrase([{ name: 'Аня', kind: 'repost' }])).toBe('Аня репостнул(а)');
    expect(ownersPhrase([{ name: 'Аня', kind: 'repost' }, { name: 'Боря', kind: 'repost' }])).toBe('Аня и Боря репостнули');
    expect(ownersPhrase([{ name: 'Аня', kind: 'repost' }, { name: 'Боря', kind: 'like' }])).toBe('Аня репостнул(а), Боря лайкнул(а)');
  });
});

describe('где смотрят посты', () => {
  it('пост уходит на телефоны только в режиме «Каждый на телефоне»', () => {
    const r = room([player('a', ['a1', 'a2', 'a3']), player('b', ['b1', 'b2', 'b3'])]);
    E.startGame(r, 0, seq(0.5));
    expect(playerView(r, 'a')!.round!.post).toBeNull();
    r.settings.watch = 'phones';
    expect(playerView(r, 'a')!.round!.post!.id).toBe(E.currentItem(r)!.post.id);
  });

  it('сколько собирать: в пределах, числом, у старой комнаты по умолчанию', () => {
    const r = room([]);
    E.updateSettings(r, { collect: { reposts: 1, likes: 500 } });
    expect(r.settings.collect).toEqual({ reposts: 5, likes: 40 });
    E.updateSettings(r, { collect: { reposts: 15, likes: 0 } });
    expect(() => E.updateSettings(r, { collect: { reposts: 10 } as never })).toThrow();
    expect(r.settings.collect).toEqual({ reposts: 15, likes: 0 });
    delete (r.settings as Partial<typeof r.settings>).collect;
    expect(E.upgradeRoom(r).settings.collect).toEqual({ reposts: 20, likes: 20 });
  });

  it('режим меняется только в лобби', () => {
    const r = room([player('a', ['a1', 'a2', 'a3']), player('b', ['b1', 'b2', 'b3'])]);
    E.updateSettings(r, { watch: 'phones' });
    expect(r.settings.watch).toBe('phones');
    expect(() => E.updateSettings(r, { watch: 'tv' as 'board' })).toThrow();
  });
});

describe('ещё одна партия', () => {
  function played(): E.Room {
    const r = room([player('a', ['a1', 'a2', 'a3', 'a4', 'a5', 'a6']), player('b', ['b1', 'b2', 'b3', 'b4', 'b5', 'b6'])]);
    r.settings.perPlayer = 3;
    E.startGame(r, 0, seq(0.2, 0.8, 0.5));
    while (r.phase !== 'podium') {
      if (r.phase === 'round') E.reveal(r, 1000);
      E.next(r, 2000);
    }
    return r;
  }

  it('с подиума обратно в лобби: игроки на месте, очки обнулены, номер партии вырос', () => {
    const r = played();
    r.players[0]!.score = 1234;
    E.playAgain(r);
    expect(r.phase).toBe('lobby');
    expect(r.players).toHaveLength(2);
    expect(r.players.every((p) => p.score === 0)).toBe(true);
    expect(r.gameNo).toBe(2);
    expect(boardView(r).gameNo).toBe(2);
  });

  it('показанные посты в новой партии не повторяются', () => {
    const r = played();
    const first = new Set(r.used);
    expect(first.size).toBe(6);
    E.playAgain(r);
    E.startGame(r, 10_000, seq(0.4, 0.1, 0.9));
    const second = r.pool.map((it) => it.post.id);
    expect(second).toHaveLength(6);
    expect(second.some((id) => first.has(id))).toBe(false);
  });

  const ids = (prefix: string, n: number) => Array.from({ length: n }, (_, i) => `${prefix}${i}`);

  it('посты выбираются случайно из всех найденных, а не первые по списку', () => {
    let x = 7;
    const rng = () => ((x = (x * 16807) % 2147483647) / 2147483647);
    const seen = new Set<string>();
    for (let game = 0; game < 100; game++) {
      const r = room([player('a', ids('a', 30)), player('b', ids('b', 30))]);
      const pool = E.buildPool(r, rng).map((it) => it.post.id);
      expect(new Set(pool).size).toBe(12);
      for (const id of pool) seen.add(id);
    }
    expect(seen.size).toBe(60);
  });

  it('сыгранное за сутки в другой комнате не берём, сыгранное давно — только если новых не хватает', () => {
    const r = room([player('a', ids('a', 9)), player('b', ids('b', 9))]);
    r.settings.perPlayer = 4;
    r.playedRecently = ['a0', 'a1', 'b0', 'b1'];
    r.playedBefore = ['a2', 'a3', 'a4', 'a5', 'b2'];
    const pool = E.buildPool(r, seq(0.9, 0.1, 0.4, 0.7)).map((it) => it.post.id);
    expect(pool).toHaveLength(8);
    for (const id of r.playedRecently) expect(pool).not.toContain(id);
    // У Ани новых три (a6–a8), четвёртый добираем из старых; у Бори новых шесть.
    expect(pool).toEqual(expect.arrayContaining(['a6', 'a7', 'a8']));
    expect(pool).not.toContain('b2');
  });

  it('когда новых постов не осталось, ведущему говорят, что делать', () => {
    const r = room([player('a', ['a1', 'a2', 'a3']), player('b', ['b1', 'b2', 'b3'])]);
    E.startGame(r, 0, seq(0.5));
    while (r.phase !== 'podium') {
      if (r.phase === 'round') E.reveal(r, 1000);
      E.next(r, 2000);
    }
    E.playAgain(r);
    expect(E.startCheck(r)).toMatch(/уже были в прошлых партиях/);
  });

  it('новую партию нельзя начать посреди текущей', () => {
    const r = room([player('a', ['a1', 'a2', 'a3']), player('b', ['b1', 'b2', 'b3'])]);
    E.startGame(r, 0, seq(0.5));
    expect(() => E.playAgain(r)).toThrow();
  });

  it('старые сохранённые комнаты получают новые поля', () => {
    const r = room([]) as Partial<E.Room> as E.Room;
    delete (r as { used?: string[] }).used;
    delete (r as { gameNo?: number }).gameNo;
    delete (r.settings as { source?: string }).source;
    E.upgradeRoom(r);
    expect(r.used).toEqual([]);
    expect(r.gameNo).toBe(1);
    expect(r.settings.source).toBe('both');
    expect(r.settings.watch).toBe('board');
  });

  it('старый пул с одним владельцем читается как пул с ownerIds', () => {
    const r = room([]);
    r.pool = [{ post: post('p'), ownerId: 'a' } as unknown as E.PoolItem];
    E.upgradeRoom(r);
    expect(r.pool[0]).toEqual({ post: post('p'), ownerIds: ['a'], kinds: { a: 'repost' } });
  });
});
