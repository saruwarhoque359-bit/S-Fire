import crypto from 'crypto';
import express from 'express';
import http from 'http';
import path from 'path';
import { fileURLToPath } from 'url';
import { WebSocket, WebSocketServer } from 'ws';
import {
  type ClientMessage,
  type KillFeedItem,
  type PlayerState,
  type RoomState,
  type ServerMessage,
  TARGET_COLORS,
  type TargetColorId,
} from './shared/gameTypes.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 3000);
const MAX_PLAYERS_PER_ROOM = 16;
const DEFAULT_MATCH_DURATION_SEC = 300; // 5 minutes
const MIN_SHOT_INTERVAL_MS = 220;
const MIN_VICTIM_HIT_COOLDOWN_MS = 320;
const BASE_DAMAGE = 25;
const CRIT_DAMAGE = 40;
const MAX_HP = 100;
const MAX_ARMOR = 50;
const MAX_AMMO = 30;
const ROOM_TTL_MS = 60 * 60 * 1000; // 1 hour idle cleanup

const VALID_COLOR_IDS = new Set<TargetColorId>(TARGET_COLORS.map((c) => c.id));

interface InternalPlayer extends PlayerState {
  token: string;
  lastShotAt: number;
  socket: WebSocket | null;
}

interface InternalRoom {
  code: string;
  phase: RoomState['phase'];
  hostId: string;
  targetPlayers: number;
  expectedNames: string[];
  players: Map<string, InternalPlayer>;
  startedAt: number | null;
  matchDurationSec: number;
  endedAt: number | null;
  winnerId: string | null;
  winnerName: string | null;
  killFeed: KillFeedItem[];
  lastActivityAt: number;
  timerHandle: NodeJS.Timeout | null;
}

interface SocketSession {
  roomCode: string | null;
  playerId: string | null;
}

const rooms = new Map<string, InternalRoom>();
const socketSessions = new WeakMap<WebSocket, SocketSession>();

function sanitizeNickname(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  const cleaned = raw.replace(/\s+/g, ' ').trim().slice(0, 18);
  return cleaned;
}

function sanitizeRoomCode(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const digits = raw.replace(/\D/g, '');
  return /^\d{4}$/.test(digits) ? digits : null;
}

function sanitizeTargetPlayers(raw: unknown, fallback = 4): number {
  const num = Number(raw);
  if (!Number.isFinite(num)) return fallback;
  return Math.max(2, Math.min(MAX_PLAYERS_PER_ROOM, Math.round(num)));
}

function sanitizeExpectedNames(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const result: string[] = [];
  for (const entry of raw) {
    const clean = sanitizeNickname(entry);
    if (!clean) continue;
    const key = clean.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(clean);
    if (result.length >= MAX_PLAYERS_PER_ROOM) break;
  }
  return result;
}

function pickAvailableColor(room: InternalRoom, preferred?: TargetColorId): TargetColorId {
  if (preferred && VALID_COLOR_IDS.has(preferred)) {
    return preferred;
  }
  const used = new Set<TargetColorId>();
  for (const p of room.players.values()) {
    used.add(p.targetColor);
  }
  const free = TARGET_COLORS.find((c) => !used.has(c.id));
  return free ? free.id : TARGET_COLORS[room.players.size % TARGET_COLORS.length].id;
}

function generateRoomCode(): string {
  for (let i = 0; i < 50; i++) {
    const code = String(crypto.randomInt(1000, 10000));
    if (!rooms.has(code)) return code;
  }
  return String(Date.now()).slice(-4);
}

function toPublicPlayer(p: InternalPlayer): PlayerState {
  return {
    id: p.id,
    nickname: p.nickname,
    hp: p.hp,
    maxHp: p.maxHp,
    armor: p.armor,
    maxArmor: p.maxArmor,
    ammo: p.ammo,
    maxAmmo: p.maxAmmo,
    kills: p.kills,
    hitsLanded: p.hitsLanded,
    shotsFired: p.shotsFired,
    damageDealt: p.damageDealt,
    isReady: p.isReady,
    isHost: p.isHost,
    alive: p.alive,
    connected: p.connected,
    eliminatedBy: p.eliminatedBy,
    eliminatedById: p.eliminatedById,
    targetColor: p.targetColor,
    latencyMs: p.latencyMs,
    lastHitAt: p.lastHitAt,
    coords: p.coords,
  };
}

function toPublicRoom(room: InternalRoom): RoomState {
  return {
    code: room.code,
    phase: room.phase,
    hostId: room.hostId,
    targetPlayers: room.targetPlayers,
    expectedNames: room.expectedNames,
    players: Array.from(room.players.values()).map(toPublicPlayer),
    startedAt: room.startedAt,
    matchDurationSec: room.matchDurationSec,
    endedAt: room.endedAt,
    winnerId: room.winnerId,
    winnerName: room.winnerName,
    killFeed: room.killFeed.slice(-16),
  };
}

function sendJson(ws: WebSocket | null, message: ServerMessage): void {
  if (!ws || ws.readyState !== WebSocket.OPEN) return;
  ws.send(JSON.stringify(message));
}

function broadcastRoom(room: InternalRoom, message: ServerMessage): void {
  const payload = JSON.stringify(message);
  for (const player of room.players.values()) {
    if (player.socket && player.socket.readyState === WebSocket.OPEN) {
      player.socket.send(payload);
    }
  }
}

function pushFeed(room: InternalRoom, item: Omit<KillFeedItem, 'id' | 'timestamp'>): void {
  room.killFeed.push({
    ...item,
    id: crypto.randomUUID(),
    timestamp: Date.now(),
  });
  if (room.killFeed.length > 24) {
    room.killFeed.splice(0, room.killFeed.length - 24);
  }
}

function clearRoomTimer(room: InternalRoom): void {
  if (room.timerHandle) {
    clearTimeout(room.timerHandle);
    room.timerHandle = null;
  }
}

function finishMatch(room: InternalRoom, reason: 'last_standing' | 'time_up' | 'host_ended'): void {
  if (room.phase === 'finished') return;
  clearRoomTimer(room);
  room.phase = 'finished';
  room.endedAt = Date.now();
  room.lastActivityAt = Date.now();

  const allPlayers = Array.from(room.players.values());
  const alive = allPlayers.filter((p) => p.alive);

  let winner: InternalPlayer | null = null;
  if (alive.length === 1 && reason === 'last_standing') {
    winner = alive[0];
  } else {
    const candidates = alive.length > 0 ? alive : allPlayers;
    candidates.sort((a, b) => {
      if (b.kills !== a.kills) return b.kills - a.kills;
      if (b.damageDealt !== a.damageDealt) return b.damageDealt - a.damageDealt;
      return b.hp + b.armor - (a.hp + a.armor);
    });
    winner = candidates[0] ?? null;
  }

  room.winnerId = winner ? winner.id : null;
  room.winnerName = winner ? winner.nickname : null;

  pushFeed(room, {
    type: 'system',
    text:
      reason === 'time_up'
        ? `Time up! ${winner?.nickname ?? 'No one'} wins the match.`
        : reason === 'host_ended'
          ? `Host ended match. ${winner?.nickname ?? 'No one'} wins.`
          : `${winner?.nickname ?? 'Last player'} wins the match!`,
  });

  broadcastRoom(room, { type: 'match:finished', room: toPublicRoom(room) });
}

function checkWinCondition(room: InternalRoom): void {
  if (room.phase !== 'playing') return;
  const players = Array.from(room.players.values());
  if (players.length < 2) return;
  const alive = players.filter((p) => p.alive);
  if (alive.length <= 1) {
    finishMatch(room, 'last_standing');
  }
}

function removePlayerFromRoom(room: InternalRoom, playerId: string, broadcast = true): void {
  const player = room.players.get(playerId);
  if (!player) return;

  room.players.delete(playerId);
  room.lastActivityAt = Date.now();

  if (room.players.size === 0) {
    clearRoomTimer(room);
    rooms.delete(room.code);
    return;
  }

  if (room.hostId === playerId) {
    const nextHost =
      Array.from(room.players.values()).find((p) => p.connected) ??
      Array.from(room.players.values())[0];
    room.hostId = nextHost.id;
    for (const p of room.players.values()) {
      p.isHost = p.id === room.hostId;
    }
    pushFeed(room, {
      type: 'system',
      text: `${nextHost.nickname} is now the host.`,
    });
  }

  pushFeed(room, {
    type: 'system',
    text: `${player.nickname} left the room.`,
  });

  if (broadcast) {
    if (room.phase === 'playing') {
      checkWinCondition(room);
    }
    if (room.phase !== 'finished') {
      broadcastRoom(room, { type: 'room:state', room: toPublicRoom(room) });
    }
  }
}

function handleMessage(ws: WebSocket, msg: ClientMessage): void {
  const session = socketSessions.get(ws) ?? { roomCode: null, playerId: null };

  switch (msg.type) {
    case 'ping': {
      if (
        session.roomCode &&
        session.playerId &&
        typeof msg.lastLatencyMs === 'number' &&
        Number.isFinite(msg.lastLatencyMs) &&
        msg.lastLatencyMs >= 0 &&
        msg.lastLatencyMs < 10000
      ) {
        const room = rooms.get(session.roomCode);
        const player = room?.players.get(session.playerId);
        if (room && player) {
          const rounded = Math.round(msg.lastLatencyMs);
          if (player.latencyMs === null || Math.abs(player.latencyMs - rounded) >= 12) {
            player.latencyMs = rounded;
            broadcastRoom(room, { type: 'room:state', room: toPublicRoom(room) });
          }
        }
      }
      sendJson(ws, { type: 'pong', clientSentAt: msg.clientSentAt, serverTime: Date.now() });
      return;
    }

    case 'room:create': {
      const nickname = sanitizeNickname(msg.nickname);
      if (!nickname) {
        sendJson(ws, { type: 'error', message: 'Enter a nickname first.' });
        return;
      }

      if (session.roomCode && session.playerId) {
        const prevRoom = rooms.get(session.roomCode);
        if (prevRoom) removePlayerFromRoom(prevRoom, session.playerId);
      }

      const code = generateRoomCode();
      const playerId = crypto.randomUUID();
      const playerToken = crypto.randomBytes(16).toString('hex');

      const targetPlayers = sanitizeTargetPlayers(msg.targetPlayers, 4);
      const expectedNames = sanitizeExpectedNames(msg.expectedNames).filter(
        (n) => n.toLowerCase() !== nickname.toLowerCase()
      );

      const room: InternalRoom = {
        code,
        phase: 'lobby',
        hostId: playerId,
        targetPlayers,
        expectedNames,
        players: new Map(),
        startedAt: null,
        matchDurationSec: DEFAULT_MATCH_DURATION_SEC,
        endedAt: null,
        winnerId: null,
        winnerName: null,
        killFeed: [],
        lastActivityAt: Date.now(),
        timerHandle: null,
      };

      const targetColor = pickAvailableColor(room, msg.targetColor);
      const player: InternalPlayer = {
        id: playerId,
        token: playerToken,
        nickname,
        hp: MAX_HP,
        maxHp: MAX_HP,
        armor: MAX_ARMOR,
        maxArmor: MAX_ARMOR,
        ammo: MAX_AMMO,
        maxAmmo: MAX_AMMO,
        kills: 0,
        hitsLanded: 0,
        shotsFired: 0,
        damageDealt: 0,
        isReady: true,
        isHost: true,
        alive: true,
        connected: true,
        eliminatedBy: null,
        eliminatedById: null,
        targetColor,
        latencyMs: null,
        lastHitAt: 0,
        coords: null,
        lastShotAt: 0,
        socket: ws,
      };

      room.players.set(playerId, player);
      pushFeed(room, { type: 'system', text: `${nickname} created room ${code}.` });
      rooms.set(code, room);

      session.roomCode = code;
      session.playerId = playerId;
      socketSessions.set(ws, session);

      sendJson(ws, {
        type: 'session:joined',
        playerId,
        playerToken,
        room: toPublicRoom(room),
      });
      return;
    }

    case 'room:join': {
      const code = sanitizeRoomCode(msg.roomCode);
      const nickname = sanitizeNickname(msg.nickname);
      if (!code) {
        sendJson(ws, { type: 'error', message: 'Enter a valid 4-digit room code.' });
        return;
      }
      if (!nickname) {
        sendJson(ws, { type: 'error', message: 'Enter a nickname first.' });
        return;
      }

      const room = rooms.get(code);
      if (!room) {
        sendJson(ws, { type: 'error', message: `Room ${code} not found.` });
        return;
      }

      room.lastActivityAt = Date.now();

      // Reconnection path verified by server-issued token
      if (msg.playerId && msg.playerToken) {
        const existing = room.players.get(msg.playerId);
        if (existing && existing.token === msg.playerToken) {
          existing.socket = ws;
          existing.connected = true;
          existing.nickname = nickname;
          session.roomCode = code;
          session.playerId = existing.id;
          socketSessions.set(ws, session);

          sendJson(ws, {
            type: 'session:joined',
            playerId: existing.id,
            playerToken: existing.token,
            room: toPublicRoom(room),
          });
          broadcastRoom(room, { type: 'room:state', room: toPublicRoom(room) });
          return;
        }
      }

      if (room.players.size >= room.targetPlayers) {
        sendJson(ws, {
          type: 'error',
          message: `This room is full (${room.players.size} / ${room.targetPlayers}). Ask the host to raise Target Players.`,
        });
        return;
      }

      if (room.players.size >= MAX_PLAYERS_PER_ROOM) {
        sendJson(ws, { type: 'error', message: `This room is full (max ${MAX_PLAYERS_PER_ROOM} players).` });
        return;
      }

      if (room.phase === 'playing') {
        sendJson(ws, { type: 'error', message: 'Match already in progress. Join after it ends.' });
        return;
      }

      if (session.roomCode && session.playerId) {
        const prevRoom = rooms.get(session.roomCode);
        if (prevRoom && prevRoom.code !== code) {
          removePlayerFromRoom(prevRoom, session.playerId);
        }
      }

      const playerId = crypto.randomUUID();
      const playerToken = crypto.randomBytes(16).toString('hex');
      const targetColor = pickAvailableColor(room, msg.targetColor);

      const player: InternalPlayer = {
        id: playerId,
        token: playerToken,
        nickname,
        hp: MAX_HP,
        maxHp: MAX_HP,
        armor: MAX_ARMOR,
        maxArmor: MAX_ARMOR,
        ammo: MAX_AMMO,
        maxAmmo: MAX_AMMO,
        kills: 0,
        hitsLanded: 0,
        shotsFired: 0,
        damageDealt: 0,
        isReady: false,
        isHost: false,
        alive: true,
        connected: true,
        eliminatedBy: null,
        eliminatedById: null,
        targetColor,
        latencyMs: null,
        lastHitAt: 0,
        coords: null,
        lastShotAt: 0,
        socket: ws,
      };

      room.players.set(playerId, player);
      pushFeed(room, { type: 'system', text: `${nickname} joined the lobby.` });

      session.roomCode = code;
      session.playerId = playerId;
      socketSessions.set(ws, session);

      sendJson(ws, {
        type: 'session:joined',
        playerId,
        playerToken,
        room: toPublicRoom(room),
      });
      broadcastRoom(room, { type: 'room:state', room: toPublicRoom(room) });
      return;
    }

    case 'room:config': {
      if (!session.roomCode || !session.playerId) return;
      if (msg.roomCode !== session.roomCode) {
        sendJson(ws, { type: 'error', message: 'Cross-room action blocked.' });
        return;
      }
      const room = rooms.get(session.roomCode);
      if (!room) return;
      if (room.hostId !== session.playerId) {
        sendJson(ws, { type: 'error', message: 'Only the host can update room capacity.' });
        return;
      }
      if (typeof msg.targetPlayers !== 'undefined') {
        const nextCap = sanitizeTargetPlayers(msg.targetPlayers, room.targetPlayers);
        room.targetPlayers = Math.max(room.players.size, nextCap);
      }
      if (typeof msg.expectedNames !== 'undefined') {
        room.expectedNames = sanitizeExpectedNames(msg.expectedNames);
      }
      room.lastActivityAt = Date.now();
      broadcastRoom(room, { type: 'room:state', room: toPublicRoom(room) });
      return;
    }

    case 'player:ready': {
      if (!session.roomCode || !session.playerId) return;
      const room = rooms.get(session.roomCode);
      const player = room?.players.get(session.playerId);
      if (!room || !player || room.phase !== 'lobby') return;

      player.isReady = Boolean(msg.isReady);
      room.lastActivityAt = Date.now();
      broadcastRoom(room, { type: 'room:state', room: toPublicRoom(room) });
      return;
    }

    case 'player:color': {
      if (!session.roomCode || !session.playerId) return;
      const room = rooms.get(session.roomCode);
      const player = room?.players.get(session.playerId);
      if (!room || !player || !VALID_COLOR_IDS.has(msg.targetColor)) return;

      player.targetColor = msg.targetColor;
      room.lastActivityAt = Date.now();
      broadcastRoom(room, { type: 'room:state', room: toPublicRoom(room) });
      return;
    }

    case 'player:location': {
      if (!session.roomCode || !session.playerId) return;
      const room = rooms.get(session.roomCode);
      const player = room?.players.get(session.playerId);
      if (!room || !player) return;
      const { lat, lng, accuracyM } = msg;
      if (
        typeof lat !== 'number' ||
        typeof lng !== 'number' ||
        !Number.isFinite(lat) ||
        !Number.isFinite(lng) ||
        lat < -90 ||
        lat > 90 ||
        lng < -180 ||
        lng > 180
      ) {
        return;
      }
      player.coords = {
        lat,
        lng,
        accuracyM: Number.isFinite(accuracyM) && accuracyM >= 0 ? Math.round(accuracyM) : 0,
        updatedAt: Date.now(),
      };
      room.lastActivityAt = Date.now();
      broadcastRoom(room, { type: 'room:state', room: toPublicRoom(room) });
      return;
    }

    case 'match:start': {
      if (!session.roomCode || !session.playerId) return;
      if (msg.roomCode && msg.roomCode !== session.roomCode) {
        sendJson(ws, { type: 'error', message: 'Cross-room action blocked.' });
        return;
      }
      const room = rooms.get(session.roomCode);
      if (!room) return;
      if (room.hostId !== session.playerId) {
        sendJson(ws, { type: 'error', message: 'Only the host can start the match.' });
        return;
      }
      if (room.players.size < 2) {
        sendJson(ws, {
          type: 'error',
          message: 'Need at least 2 players to start. Use Solo Test Mode to practice alone.',
        });
        return;
      }

      const requestedDuration = Number(msg.durationSec);
      room.matchDurationSec =
        Number.isFinite(requestedDuration) && requestedDuration >= 60 && requestedDuration <= 1800
          ? Math.round(requestedDuration)
          : DEFAULT_MATCH_DURATION_SEC;

      clearRoomTimer(room);
      room.phase = 'playing';
      room.startedAt = Date.now();
      room.endedAt = null;
      room.winnerId = null;
      room.winnerName = null;
      room.killFeed = [];
      room.lastActivityAt = Date.now();

      for (const p of room.players.values()) {
        p.hp = MAX_HP;
        p.maxHp = MAX_HP;
        p.armor = MAX_ARMOR;
        p.maxArmor = MAX_ARMOR;
        p.ammo = MAX_AMMO;
        p.maxAmmo = MAX_AMMO;
        p.kills = 0;
        p.hitsLanded = 0;
        p.shotsFired = 0;
        p.damageDealt = 0;
        p.alive = true;
        p.eliminatedBy = null;
        p.eliminatedById = null;
        p.lastShotAt = 0;
        p.lastHitAt = 0;
      }

      pushFeed(room, {
        type: 'system',
        text: `Match started! ${room.players.size} players deployed.`,
      });

      room.timerHandle = setTimeout(() => {
        finishMatch(room, 'time_up');
      }, room.matchDurationSec * 1000);

      broadcastRoom(room, { type: 'room:state', room: toPublicRoom(room) });
      return;
    }

    case 'host:reset_hp': {
      if (!session.roomCode || !session.playerId) return;
      if (msg.roomCode !== session.roomCode) {
        sendJson(ws, { type: 'error', message: 'Cross-room action blocked.' });
        return;
      }
      const room = rooms.get(session.roomCode);
      if (!room) return;
      if (room.hostId !== session.playerId) {
        sendJson(ws, { type: 'error', message: 'Only the host can reset player HP.' });
        return;
      }
      for (const p of room.players.values()) {
        p.hp = MAX_HP;
        p.armor = MAX_ARMOR;
        p.ammo = MAX_AMMO;
        p.alive = true;
        p.eliminatedBy = null;
        p.eliminatedById = null;
        p.lastHitAt = 0;
      }
      room.lastActivityAt = Date.now();
      pushFeed(room, {
        type: 'system',
        text: 'Host reset all players to 100 HP & 50 Shield.',
      });
      broadcastRoom(room, { type: 'room:state', room: toPublicRoom(room) });
      return;
    }

    case 'host:end_match': {
      if (!session.roomCode || !session.playerId) return;
      if (msg.roomCode !== session.roomCode) {
        sendJson(ws, { type: 'error', message: 'Cross-room action blocked.' });
        return;
      }
      const room = rooms.get(session.roomCode);
      if (!room || room.phase !== 'playing') return;
      if (room.hostId !== session.playerId) {
        sendJson(ws, { type: 'error', message: 'Only the host can end the match.' });
        return;
      }
      finishMatch(room, 'host_ended');
      return;
    }

    case 'match:rematch': {
      if (!session.roomCode || !session.playerId) return;
      if (msg.roomCode && msg.roomCode !== session.roomCode) return;
      const room = rooms.get(session.roomCode);
      if (!room) return;
      if (room.phase !== 'finished') return;

      clearRoomTimer(room);
      room.phase = 'lobby';
      room.startedAt = null;
      room.endedAt = null;
      room.winnerId = null;
      room.winnerName = null;
      room.killFeed = [];
      room.lastActivityAt = Date.now();

      for (const p of room.players.values()) {
        p.hp = MAX_HP;
        p.armor = MAX_ARMOR;
        p.ammo = MAX_AMMO;
        p.kills = 0;
        p.hitsLanded = 0;
        p.shotsFired = 0;
        p.damageDealt = 0;
        p.alive = true;
        p.isReady = p.isHost;
        p.eliminatedBy = null;
        p.eliminatedById = null;
        p.lastHitAt = 0;
      }

      pushFeed(room, { type: 'system', text: 'Returned to lobby for rematch.' });
      broadcastRoom(room, { type: 'room:state', room: toPublicRoom(room) });
      return;
    }

    case 'combat:shot': {
      if (!session.roomCode || !session.playerId) return;
      if (msg.roomCode && msg.roomCode !== session.roomCode) return;
      const room = rooms.get(session.roomCode);
      const attacker = room?.players.get(session.playerId);
      if (!room || !attacker || room.phase !== 'playing' || !attacker.alive) return;
      attacker.shotsFired += 1;
      attacker.ammo = Math.max(0, attacker.ammo - 1);
      room.lastActivityAt = Date.now();
      broadcastRoom(room, { type: 'room:state', room: toPublicRoom(room) });
      return;
    }

    case 'combat:reload': {
      if (!session.roomCode || !session.playerId) return;
      if (msg.roomCode && msg.roomCode !== session.roomCode) return;
      const room = rooms.get(session.roomCode);
      const player = room?.players.get(session.playerId);
      if (!room || !player || room.phase !== 'playing' || !player.alive) return;
      player.ammo = MAX_AMMO;
      room.lastActivityAt = Date.now();
      broadcastRoom(room, { type: 'room:state', room: toPublicRoom(room) });
      return;
    }

    case 'combat:hit': {
      if (!session.roomCode || !session.playerId) return;
      // Strict cross-room damage guard
      if (msg.roomCode !== session.roomCode) {
        sendJson(ws, { type: 'error', message: 'Cross-room hit rejected.' });
        return;
      }
      const room = rooms.get(session.roomCode);
      if (!room || room.phase !== 'playing') return;

      const attacker = room.players.get(session.playerId);
      const victim = room.players.get(msg.targetId);
      if (!attacker || !victim) return;
      if (!attacker.alive || !victim.alive) return;
      if (attacker.id === victim.id) return;

      const now = Date.now();
      // Anti-spam cooldown guards (per shooter AND per target)
      if (now - attacker.lastShotAt < MIN_SHOT_INTERVAL_MS) return;
      if (now - victim.lastHitAt < MIN_VICTIM_HIT_COOLDOWN_MS) return;
      attacker.lastShotAt = now;
      victim.lastHitAt = now;
      room.lastActivityAt = now;

      // Server-authoritative damage calculation (never trusts client damage values)
      const isCrit = Boolean(msg.isCrit);
      const method = msg.method === 'color' ? 'color' : 'lock';
      const damage = isCrit ? CRIT_DAMAGE : BASE_DAMAGE;

      const armorAbsorbed = Math.min(victim.armor, damage);
      victim.armor = Math.max(0, victim.armor - armorAbsorbed);
      const hpLost = Math.max(0, damage - armorAbsorbed);
      victim.hp = Math.max(0, victim.hp - hpLost);

      attacker.hitsLanded += 1;
      attacker.damageDealt += damage;

      let eliminated = false;
      if (victim.hp <= 0) {
        eliminated = true;
        victim.alive = false;
        victim.eliminatedBy = attacker.nickname;
        victim.eliminatedById = attacker.id;
        attacker.kills += 1;
        pushFeed(room, {
          type: 'elimination',
          text: `${attacker.nickname} eliminated ${victim.nickname}`,
          attackerName: attacker.nickname,
          victimName: victim.nickname,
          isCrit,
        });
      } else {
        pushFeed(room, {
          type: 'hit',
          text: `${attacker.nickname} hit ${victim.nickname} (-${damage})`,
          attackerName: attacker.nickname,
          victimName: victim.nickname,
          isCrit,
        });
      }

      broadcastRoom(room, {
        type: 'combat:hit_event',
        payload: {
          eventId: crypto.randomUUID(),
          attackerId: attacker.id,
          attackerName: attacker.nickname,
          victimId: victim.id,
          victimName: victim.nickname,
          damage,
          armorAbsorbed,
          hpLost,
          victimHp: victim.hp,
          victimArmor: victim.armor,
          isCrit,
          eliminated,
          method,
          timestamp: now,
        },
      });

      broadcastRoom(room, { type: 'room:state', room: toPublicRoom(room) });
      checkWinCondition(room);
      return;
    }

    case 'player:leave': {
      if (session.roomCode && session.playerId) {
        const room = rooms.get(session.roomCode);
        if (room) removePlayerFromRoom(room, session.playerId);
      }
      session.roomCode = null;
      session.playerId = null;
      socketSessions.set(ws, session);
      return;
    }
  }
}

async function startServer(): Promise<void> {
  const app = express();
  app.use(express.json({ limit: '64kb' }));

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, rooms: rooms.size });
  });

  app.get('/api/rooms/:code', (req, res) => {
    const code = sanitizeRoomCode(req.params.code);
    if (!code) {
      res.status(400).json({ exists: false, message: 'Invalid room code' });
      return;
    }
    const room = rooms.get(code);
    if (!room) {
      res.status(404).json({ exists: false });
      return;
    }
    res.json({
      exists: true,
      code: room.code,
      phase: room.phase,
      playerCount: room.players.size,
      maxPlayers: MAX_PLAYERS_PER_ROOM,
    });
  });

  const server = http.createServer(app);
  const wss = new WebSocketServer({ server, path: '/ws', maxPayload: 16 * 1024 });

  wss.on('connection', (ws) => {
    socketSessions.set(ws, { roomCode: null, playerId: null });

    ws.on('message', (data) => {
      try {
        const text = typeof data === 'string' ? data : data.toString('utf8');
        const parsed = JSON.parse(text) as ClientMessage;
        if (!parsed || typeof parsed !== 'object' || typeof parsed.type !== 'string') {
          return;
        }
        handleMessage(ws, parsed);
      } catch {
        sendJson(ws, { type: 'error', message: 'Invalid message payload.' });
      }
    });

    ws.on('close', () => {
      const session = socketSessions.get(ws);
      if (!session?.roomCode || !session?.playerId) return;
      const room = rooms.get(session.roomCode);
      if (!room) return;
      const player = room.players.get(session.playerId);
      if (!player || player.socket !== ws) return;

      player.connected = false;
      player.socket = null;
      room.lastActivityAt = Date.now();
      broadcastRoom(room, { type: 'room:state', room: toPublicRoom(room) });
    });
  });

  // Periodic cleanup of stale idle rooms
  setInterval(() => {
    const now = Date.now();
    for (const [code, room] of rooms.entries()) {
      const anyConnected = Array.from(room.players.values()).some((p) => p.connected);
      if (!anyConnected && now - room.lastActivityAt > ROOM_TTL_MS) {
        clearRoomTimer(room);
        rooms.delete(code);
      }
    }
  }, 5 * 60 * 1000).unref();

  const isProd = process.env.NODE_ENV === 'production';
  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.use((req, res, next) => {
      if (req.path.startsWith('/api') || req.path.startsWith('/ws')) {
        next();
        return;
      }
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  server.listen(PORT, '0.0.0.0', () => {
    console.log(`AR Strike server running on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
