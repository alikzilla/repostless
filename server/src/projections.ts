// Проекции по ролям. Главное правило: владелец текущего поста не попадает
// ни в одну проекцию до раскрытия, кроме флага `mine` у самого владельца.

import type { BoardRound, BoardView, HostView, PlayerView, PublicPlayer } from '@rg/shared';
import { currentItem, eligibleVoters, kindOf, places, planPool, poolOptions, startCheck, type Room } from './engine.js';

function publicPlayers(room: Room): PublicPlayer[] {
  return room.players.map((p) => ({
    id: p.id,
    name: p.name,
    nick: p.nick,
    connected: p.connected,
    score: p.score,
    scrape: { ...p.scrape },
    includeFew: p.includeFew,
  }));
}

function boardRound(room: Room): BoardRound | null {
  const r = room.round;
  const item = currentItem(room);
  if (!r || !item) return null;
  const owner = item.ownerId;
  // Счётчик голосов: без имён; голос владельца для вида считается как обычный,
  // иначе «4 из 5» при пяти подключённых выдало бы, что пятый — владелец.
  const ownerConnected = room.players.some((p) => p.id === owner && p.connected);
  const eligible = eligibleVoters(room).length + (ownerConnected ? 1 : 0);
  const voted = Object.keys(r.votes).filter(
    (id) => id === owner ? ownerConnected : room.players.some((p) => p.id === id && p.connected),
  ).length;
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
    reveal: r.revealed
      ? {
          ownerId: owner,
          votes: Object.entries(r.votes)
            .filter(([voterId]) => voterId !== owner)
            .map(([voterId, v]) => ({ voterId, targetId: v.targetId })),
          gains: { ...r.gains },
          fooled: Object.entries(r.votes).filter(([id, v]) => id !== owner && v.targetId !== owner).length,
          voters: Object.keys(r.votes).filter((id) => id !== owner).length,
        }
      : null,
  };
}

function poolPreview(room: Room): number {
  if (room.phase !== 'lobby') return room.pool.length;
  let n = 0;
  for (const posts of planPool(room.players, room.settings.perPlayer, poolOptions(room)).take.values()) n += posts.length;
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

export function hostView(room: Room, mock = false): HostView {
  const why = room.phase === 'lobby' ? startCheck(room) : null;
  const { role: _role, ...rest } = boardView(room);
  return { ...rest, role: 'host', canStart: room.phase === 'lobby' && why === null, startHint: why, mock };
}

export function playerView(room: Room, playerId: string): PlayerView | null {
  const me = room.players.find((p) => p.id === playerId);
  if (!me) return null;
  const place = places(room.players);
  const r = room.round;
  const item = currentItem(room);
  let round: PlayerView['round'] = null;
  if (r && item) {
    const mine = item.ownerId === me.id;
    const myVote = r.votes[me.id]?.targetId ?? null;
    const voters = Object.keys(r.votes).filter((id) => id !== item.ownerId);
    round = {
      index: r.index,
      total: room.pool.length,
      voteOpen: r.voteOpenAt !== null && !r.revealed,
      deadline: r.deadline,
      pausedRemaining: r.pausedRemaining,
      timerMs: room.settings.timerSec * 1000,
      mine,
      kind: kindOf(item.post),
      myVote,
      result: r.revealed
        ? {
            ownerId: item.ownerId,
            correct: !mine && myVote === item.ownerId,
            gain: r.gains[me.id] ?? 0,
            fooled: voters.filter((id) => r.votes[id]!.targetId !== item.ownerId).length,
            voters: voters.length,
          }
        : null,
    };
  }
  return {
    role: 'player',
    code: room.code,
    phase: room.phase,
    me: { id: me.id, name: me.name, nick: me.nick, score: me.score, place: place.get(me.id) ?? 1, scrape: { ...me.scrape } },
    others: room.players.filter((p) => p.id !== me.id).map((p) => ({ id: p.id, name: p.name })),
    round,
    standings: room.players
      .map((p) => ({ id: p.id, name: p.name, score: p.score, place: place.get(p.id) ?? 1 }))
      .sort((a, b) => a.place - b.place),
  };
}
