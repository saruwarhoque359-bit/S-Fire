export type MatchPhase = 'lobby' | 'playing' | 'finished';

export type TargetColorId =
  | 'orange'
  | 'cyan'
  | 'lime'
  | 'yellow'
  | 'magenta'
  | 'red'
  | 'blue'
  | 'emerald';

export interface TargetColorSpec {
  id: TargetColorId;
  label: string;
  hex: string;
  /** Hue center in degrees (0-360) for camera HSV target signature matching */
  hue: number;
  /** Maximum hue tolerance (+/- degrees) at default sensitivity */
  hueTolerance: number;
  minSat: number;
  minVal: number;
}

export const TARGET_COLORS: TargetColorSpec[] = [
  { id: 'orange', label: 'Orange', hex: '#F97316', hue: 24, hueTolerance: 16, minSat: 0.42, minVal: 0.25 },
  { id: 'cyan', label: 'Cyan', hex: '#06B6D4', hue: 190, hueTolerance: 22, minSat: 0.35, minVal: 0.22 },
  { id: 'lime', label: 'Lime', hex: '#84CC16', hue: 88, hueTolerance: 24, minSat: 0.32, minVal: 0.22 },
  { id: 'yellow', label: 'Yellow', hex: '#EAB308', hue: 50, hueTolerance: 15, minSat: 0.4, minVal: 0.3 },
  { id: 'magenta', label: 'Magenta', hex: '#EC4899', hue: 325, hueTolerance: 22, minSat: 0.35, minVal: 0.24 },
  { id: 'red', label: 'Red', hex: '#EF4444', hue: 0, hueTolerance: 14, minSat: 0.45, minVal: 0.25 },
  { id: 'blue', label: 'Blue', hex: '#3B82F6', hue: 220, hueTolerance: 22, minSat: 0.38, minVal: 0.22 },
  { id: 'emerald', label: 'Green', hex: '#10B981', hue: 155, hueTolerance: 22, minSat: 0.34, minVal: 0.2 },
];

export const TARGET_COLOR_MAP: Record<TargetColorId, TargetColorSpec> = TARGET_COLORS.reduce(
  (acc, item) => {
    acc[item.id] = item;
    return acc;
  },
  {} as Record<TargetColorId, TargetColorSpec>
);

export type DetectionMethod = 'color' | 'lock' | 'solo_drone';

export interface PlayerCoords {
  lat: number;
  lng: number;
  accuracyM: number;
  updatedAt: number;
}

export interface PlayerState {
  id: string;
  nickname: string;
  hp: number;
  maxHp: number;
  armor: number;
  maxArmor: number;
  ammo: number;
  maxAmmo: number;
  kills: number;
  hitsLanded: number;
  shotsFired: number;
  damageDealt: number;
  isReady: boolean;
  isHost: boolean;
  alive: boolean;
  connected: boolean;
  eliminatedBy: string | null;
  eliminatedById: string | null;
  targetColor: TargetColorId;
  latencyMs: number | null;
  lastHitAt: number;
  coords: PlayerCoords | null;
}

export interface KillFeedItem {
  id: string;
  type: 'hit' | 'elimination' | 'system';
  text: string;
  attackerName?: string;
  victimName?: string;
  timestamp: number;
  isCrit?: boolean;
}

export interface RoomState {
  code: string;
  phase: MatchPhase;
  hostId: string;
  targetPlayers: number;
  expectedNames: string[];
  players: PlayerState[];
  startedAt: number | null;
  matchDurationSec: number;
  endedAt: number | null;
  winnerId: string | null;
  winnerName: string | null;
  killFeed: KillFeedItem[];
}

export interface HitEventPayload {
  eventId: string;
  attackerId: string;
  attackerName: string;
  victimId: string;
  victimName: string;
  damage: number;
  armorAbsorbed: number;
  hpLost: number;
  victimHp: number;
  victimArmor: number;
  isCrit: boolean;
  eliminated: boolean;
  method: DetectionMethod;
  timestamp: number;
}

// --- Client -> Server Messages ---
export type ClientMessage =
  | {
      type: 'room:create';
      nickname: string;
      targetColor?: TargetColorId;
      targetPlayers?: number;
      expectedNames?: string[];
    }
  | {
      type: 'room:join';
      roomCode: string;
      nickname: string;
      targetColor?: TargetColorId;
      playerId?: string;
      playerToken?: string;
    }
  | {
      type: 'room:config';
      roomCode: string;
      targetPlayers?: number;
      expectedNames?: string[];
    }
  | { type: 'player:ready'; isReady: boolean }
  | { type: 'player:color'; targetColor: TargetColorId }
  | { type: 'player:location'; lat: number; lng: number; accuracyM: number }
  | { type: 'match:start'; roomCode?: string; durationSec?: number }
  | { type: 'host:reset_hp'; roomCode: string }
  | { type: 'host:end_match'; roomCode: string }
  | { type: 'match:rematch'; roomCode?: string }
  | { type: 'combat:shot'; roomCode?: string }
  | { type: 'combat:reload'; roomCode?: string }
  | {
      type: 'combat:hit';
      roomCode: string;
      targetId: string;
      isCrit?: boolean;
      method: 'color' | 'lock';
    }
  | { type: 'player:leave' }
  | { type: 'ping'; clientSentAt?: number; lastLatencyMs?: number | null };

// --- Server -> Client Messages ---
export type ServerMessage =
  | {
      type: 'session:joined';
      playerId: string;
      playerToken: string;
      room: RoomState;
    }
  | { type: 'room:state'; room: RoomState }
  | { type: 'combat:hit_event'; payload: HitEventPayload }
  | { type: 'match:finished'; room: RoomState }
  | { type: 'error'; message: string; code?: string }
  | { type: 'pong'; clientSentAt?: number; serverTime: number };
