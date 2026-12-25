// Проекции по ролям. Главное правило: владелец текущего поста не попадает
// ни в одну проекцию до раскрытия, кроме флага `mine` у самого владельца.

import type { AgentInfo, BoardRound, BoardView, HostView, PlayerView, PostOwner, PublicPlayer } from '@rg/shared';
import { currentItem, eligibleVoters, kindOf, places, planPool, poolOptions, startCheck, videoEndsAt, type PoolItem, type Room } from './engine.js';

function publicPlayers(room: Room): PublicPlayer[] {
  return room.players.map((p) => ({
    id: p.id,
    name: p.name,
    nick: p.nick,
    connected: p.connected,
    score: p.score,
    scrape: { ...p.scrape },
    includeFew: p.includeFew,
    avatar: p.profile?.avatar || null,
    confirmed: p.confirmed,
  }));
}

function ownersOf(room: Room, item: PoolItem): PostOwner[] {
  return item.ownerIds.map((id) => ({
    id,
    name: room.players.find((p) => p.id === id)?.name ?? '?',
    kind: item.kinds[id] ?? kindOf(item.post),
  }));
}

function boardRound(room: Room): BoardRound | null {
  const r = room.round;
  const item = currentItem(room);
  if (!r || !item) return null;
  const owners = item.ownerIds;
  // Счётчик голосов: без имён; голоса владельцев для вида считаются как обычные,
  // иначе «4 из 5» при пяти подключённых выдало бы, что пятый — владелец.
  const connectedOwners = room.players.filter((p) => owners.includes(p.id) && p.connected).length;
  const eligible = eligibleVoters(room).length + connectedOwners;
  const voted = Object.keys(r.votes).filter((id) => room.players.some((p) => p.id === id && p.connected)).length;
  return {
    index: r.index,
    total: room.pool.length,
    post: item.post,
    voteOpen: r.voteOpenAt !== null,
    deadline: r.deadline,
    pausedRemaining: r.pausedRemaining,
    timerMs: room.settings.timerSec * 1000,
    voted,
    eligible,
    videoEndsAt: videoEndsAt(room),
    reveal: r.revealed
      ? {
          owners: ownersOf(room, item),
          votes: Object.entries(r.votes)
            .filter(([voterId]) => !owners.includes(voterId))
            .map(([voterId, v]) => ({ voterId, targetId: v.targetId })),
          gains: { ...r.gains },
          fooled: Object.entries(r.votes).filter(([id, v]) => !owners.includes(id) && !owners.includes(v.targetId)).length,
          voters: Object.keys(r.votes).filter((id) => !owners.includes(id)).length,
        }
      : null,
  };
}

function poolPreview(room: Room): number {
  if (room.phase !== 'lobby') return room.pool.length;
  const { take, shared } = planPool(room.players, room.settings.perPlayer, poolOptions(room));
  let n = shared.length;
  for (const posts of take.values()) n += posts.length;
  return n;
}

export function boardView(room: Room): BoardView {
  return {
    role: 'board',
    code: room.code,
    phase: room.phase,
    players: publicPlayers(room),
    settings: { ...room.settings },
    round: boardRound(room),
    poolPreview: poolPreview(room),
    gameNo: room.gameNo,
    usedCount: room.used.length,
  };
}

export function hostView(room: Room, agent: AgentInfo = { online: false, mock: false }): HostView {
  const why = room.phase === 'lobby' ? startCheck(room) : null;
  const { role: _role, ...rest } = boardView(room);
  return {
    ...rest,
    role: 'host',
    canStart: room.phase === 'lobby' && why === null,
    startHint: why,
    mock: agent.mock,
    agentOnline: agent.online,
  };
}

export function playerView(room: Room, playerId: string): PlayerView | null {
  const me = room.players.find((p) => p.id === playerId);
  if (!me) return null;
  const place = places(room.players);
  const r = room.round;
  const item = currentItem(room);
  let round: PlayerView['round'] = null;
  if (r && item) {
    const owners = item.ownerIds;
    const mine = owners.includes(me.id);
    const myVote = r.votes[me.id]?.targetId ?? null;
    const voters = Object.keys(r.votes).filter((id) => !owners.includes(id));
    round = {
      index: r.index,
      total: room.pool.length,
      voteOpen: r.voteOpenAt !== null && !r.revealed,
      deadline: r.deadline,
      pausedRemaining: r.pausedRemaining,
      timerMs: room.settings.timerSec * 1000,
      mine,
      kind: mine ? (item.kinds[me.id] ?? kindOf(item.post)) : kindOf(item.post),
      // Пост не выдаёт владельца: доска показывает его всем. На телефон — только в онлайне.
      post: room.settings.watch === 'phones' ? item.post : null,
      myVote,
      result: r.revealed
        ? {
            owners: ownersOf(room, item),
            correct: !mine && myVote !== null && owners.includes(myVote),
            gain: r.gains[me.id] ?? 0,
            fooled: voters.filter((id) => !owners.includes(r.votes[id]!.targetId)).length,
            voters: voters.length,
          }
        : null,
    };
  }
  return {
    role: 'player',
    code: room.code,
    phase: room.phase,
    me: {
      id: me.id,
      name: me.name,
      nick: me.nick,
      score: me.score,
      place: place.get(me.id) ?? 1,
      scrape: { ...me.scrape },
      profile: me.profile ? { ...me.profile } : null,
      confirmed: me.confirmed,
    },
    others: room.players.filter((p) => p.id !== me.id).map((p) => ({ id: p.id, name: p.name })),
    round,
    standings: room.players
      .map((p) => ({ id: p.id, name: p.name, score: p.score, place: place.get(p.id) ?? 1 }))
      .sort((a, b) => a.place - b.place),
  };
}
