import type { TargetColorId } from '../../shared/gameTypes';

const KEYS = {
  nickname: 'arstrike_nickname',
  muted: 'arstrike_muted',
  sensitivity: 'arstrike_sensitivity',
  color: 'arstrike_target_color',
  session: 'arstrike_active_session',
} as const;

export interface SavedSession {
  roomCode: string;
  playerId: string;
  playerToken: string;
  nickname: string;
}

export function loadNickname(): string {
  try {
    return window.localStorage.getItem(KEYS.nickname) ?? '';
  } catch {
    return '';
  }
}

export function saveNickname(nickname: string): void {
  try {
    window.localStorage.setItem(KEYS.nickname, nickname);
  } catch {
    // Ignore storage quota errors
  }
}

export function loadMuted(): boolean {
  try {
    return window.localStorage.getItem(KEYS.muted) === 'true';
  } catch {
    return false;
  }
}

export function saveMuted(muted: boolean): void {
  try {
    window.localStorage.setItem(KEYS.muted, muted ? 'true' : 'false');
  } catch {
    // Ignore
  }
}

export function loadSensitivity(): number {
  try {
    const val = Number(window.localStorage.getItem(KEYS.sensitivity));
    if (Number.isFinite(val) && val >= 0.6 && val <= 1.6) return val;
    return 1.05;
  } catch {
    return 1.05;
  }
}

export function saveSensitivity(value: number): void {
  try {
    window.localStorage.setItem(KEYS.sensitivity, String(value));
  } catch {
    // Ignore
  }
}

export function loadPreferredColor(): TargetColorId | undefined {
  try {
    const val = window.localStorage.getItem(KEYS.color);
    return val ? (val as TargetColorId) : undefined;
  } catch {
    return undefined;
  }
}

export function savePreferredColor(color: TargetColorId): void {
  try {
    window.localStorage.setItem(KEYS.color, color);
  } catch {
    // Ignore
  }
}

export function loadSession(): SavedSession | null {
  try {
    const raw = window.sessionStorage.getItem(KEYS.session);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as SavedSession;
    if (!parsed.roomCode || !parsed.playerId || !parsed.playerToken) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function saveSession(session: SavedSession | null): void {
  try {
    if (!session) {
      window.sessionStorage.removeItem(KEYS.session);
    } else {
      window.sessionStorage.setItem(KEYS.session, JSON.stringify(session));
    }
  } catch {
    // Ignore
  }
}
