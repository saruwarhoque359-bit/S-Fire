import {
  Camera,
  CameraOff,
  Crosshair,
  Flag,
  LogOut,
  MapPin,
  RefreshCw,
  RotateCcw,
  RotateCw,
  Settings,
  Shield,
  Skull,
  Users,
  Volume2,
  VolumeX,
  Wifi,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  type HitEventPayload,
  type KillFeedItem,
  type PlayerState,
  type RoomState,
  TARGET_COLOR_MAP,
  type TargetColorId,
} from '../../shared/gameTypes';
import { soundEngine, triggerHaptic } from '../lib/audio';
import { detectColorTargetInCenter } from '../lib/hitDetection';
import { computeDistanceMeters, formatDistanceLabel, getSignalQuality } from '../lib/proximity';

const FALLBACK_BG = '/src/assets/images/tactical_arena_backdrop_1797847208879.jpg';
const MAG_SIZE = 30;
const RESERVE_START = 90;
const RELOAD_MS = 1250;
const FIRE_COOLDOWN_MS = 220;

type DetectionMode = 'hybrid' | 'color' | 'lock';

interface FloatingDamage {
  id: string;
  amount: number;
  isCrit: boolean;
  label?: string;
}

interface SoloDrone {
  id: string;
  name: string;
  color: TargetColorId;
  x: number; // % of viewport width (15..85)
  y: number; // % of viewport height (22..72)
  vx: number;
  vy: number;
  hp: number;
  maxHp: number;
  armor: number;
  maxArmor: number;
  nextAttackAt: number;
}

interface GameplayHUDProps {
  room: RoomState | null;
  playerId: string;
  playerNickname: string;
  isSolo: boolean;
  muted: boolean;
  latencyMs: number | null;
  sensitivity: number;
  lastHitEvent: HitEventPayload | null;
  spectating: boolean;
  onToggleMute: () => void;
  onSensitivityChange: (value: number) => void;
  onFireShot: () => void;
  onReload: () => void;
  onHitTarget: (targetId: string, isCrit: boolean, method: 'color' | 'lock') => void;
  onResetHp: () => void;
  onEndMatch: () => void;
  onShareLocation: () => void;
  onSoloFinish?: (stats: { kills: number; damageDealt: number; shotsFired: number; hitsLanded: number }) => void;
  onLeave: () => void;
}

function formatTimer(totalSec: number): string {
  const clamped = Math.max(0, Math.floor(totalSec));
  const mins = Math.floor(clamped / 60);
  const secs = clamped % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

function createInitialDrones(): SoloDrone[] {
  const now = Date.now();
  return [
    {
      id: 'drone-1',
      name: 'Alpha Bot',
      color: 'orange',
      x: 32,
      y: 44,
      vx: 7.5,
      vy: 2.8,
      hp: 100,
      maxHp: 100,
      armor: 50,
      maxArmor: 50,
      nextAttackAt: now + 9500,
    },
    {
      id: 'drone-2',
      name: 'Viper Bot',
      color: 'cyan',
      x: 68,
      y: 38,
      vx: -6.2,
      vy: 3.4,
      hp: 100,
      maxHp: 100,
      armor: 50,
      maxArmor: 50,
      nextAttackAt: now + 13500,
    },
    {
      id: 'drone-3',
      name: 'Echo Bot',
      color: 'lime',
      x: 50,
      y: 56,
      vx: 4.8,
      vy: -3.2,
      hp: 100,
      maxHp: 100,
      armor: 50,
      maxArmor: 50,
      nextAttackAt: now + 17000,
    },
  ];
}

export function GameplayHUD({
  room,
  playerId,
  playerNickname,
  isSolo,
  muted,
  latencyMs,
  sensitivity,
  lastHitEvent,
  spectating,
  onToggleMute,
  onSensitivityChange,
  onFireShot,
  onReload,
  onHitTarget,
  onResetHp,
  onEndMatch,
  onShareLocation,
  onSoloFinish,
  onLeave,
}: GameplayHUDProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const sampleCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const lastProcessedHitIdRef = useRef<string | null>(null);
  const fireIntervalRef = useRef<number | null>(null);
  const lastFireTimeRef = useRef<number>(0);

  // Camera state
  const [facingMode, setFacingMode] = useState<'environment' | 'user'>('environment');
  const [cameraState, setCameraState] = useState<'starting' | 'active' | 'denied'>('starting');

  // Weapon state
  const [ammo, setAmmo] = useState(MAG_SIZE);
  const [reserve, setReserve] = useState(RESERVE_START);
  const [reloading, setReloading] = useState(false);
  const [reloadProgress, setReloadProgress] = useState(0);

  // Combat feedback state
  const [muzzleKey, setMuzzleKey] = useState(0);
  const [recoilKey, setRecoilKey] = useState(0);
  const [hitmarkerKey, setHitmarkerKey] = useState(0);
  const [hitmarkerCrit, setHitmarkerCrit] = useState(false);
  const [crosshairRed, setCrosshairRed] = useState(false);
  const [damageFlashKey, setDamageFlashKey] = useState(0);
  const [damageAlertText, setDamageAlertText] = useState<string | null>(null);
  const [floatingDamages, setFloatingDamages] = useState<FloatingDamage[]>([]);

  // UI overlays
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [rosterOpen, setRosterOpen] = useState(false);
  const [detectionMode, setDetectionMode] = useState<DetectionMode>('hybrid');
  const [manualLockId, setManualLockId] = useState<string | null>(null);
  const [colorDetectedId, setColorDetectedId] = useState<string | null>(null);
  const [colorConfidence, setColorConfidence] = useState(0);
  const [detectedCenterHex, setDetectedCenterHex] = useState('#11151B');

  // Match timer
  const [remainingSec, setRemainingSec] = useState<number>(isSolo ? 180 : room?.matchDurationSec ?? 300);

  // Solo mode state
  const [soloHp, setSoloHp] = useState(100);
  const [soloArmor, setSoloArmor] = useState(50);
  const [soloKills, setSoloKills] = useState(0);
  const [soloDamage, setSoloDamage] = useState(0);
  const [soloShots, setSoloShots] = useState(0);
  const [soloHits, setSoloHits] = useState(0);
  const [soloFeed, setSoloFeed] = useState<KillFeedItem[]>([
    { id: 'solo-start', type: 'system', text: 'Solo Range active — aim at moving drones', timestamp: Date.now() },
  ]);
  const [drones, setDrones] = useState<SoloDrone[]>(() => createInitialDrones());
  const dronesRef = useRef<SoloDrone[]>(drones);
  dronesRef.current = drones;

  const me = useMemo<PlayerState | null>(() => {
    if (isSolo) {
      return {
        id: 'solo-player',
        nickname: playerNickname,
        hp: soloHp,
        maxHp: 100,
        armor: soloArmor,
        maxArmor: 50,
        ammo,
        maxAmmo: MAG_SIZE,
        kills: soloKills,
        hitsLanded: soloHits,
        shotsFired: soloShots,
        damageDealt: soloDamage,
        isReady: true,
        isHost: true,
        alive: soloHp > 0,
        connected: true,
        eliminatedBy: null,
        eliminatedById: null,
        targetColor: 'orange',
        latencyMs: null,
        lastHitAt: 0,
        coords: null,
      };
    }
    return room?.players.find((p) => p.id === playerId) ?? null;
  }, [isSolo, playerNickname, soloHp, soloArmor, ammo, soloKills, soloHits, soloShots, soloDamage, room, playerId]);

  // Keep local ammo synced if host triggers Reset HP or server resets magazine
  useEffect(() => {
    if (isSolo || !me || reloading) return;
    if (me.ammo === me.maxAmmo && ammo < MAG_SIZE) {
      setAmmo(me.ammo);
    }
  }, [isSolo, me, reloading, ammo]);

  const opponents = useMemo<PlayerState[]>(() => {
    if (isSolo) return [];
    if (!room) return [];
    return room.players.filter((p) => p.id !== playerId && p.alive);
  }, [isSolo, room, playerId]);

  const aliveCount = useMemo(() => {
    if (isSolo) return drones.length + (soloHp > 0 ? 1 : 0);
    if (!room) return 0;
    return room.players.filter((p) => p.alive).length;
  }, [isSolo, drones.length, soloHp, room]);

  // Clear invalid manual lock if target eliminated
  useEffect(() => {
    if (manualLockId && !opponents.some((o) => o.id === manualLockId)) {
      setManualLockId(null);
    }
  }, [manualLockId, opponents]);

  // Start live rear camera feed
  const startCamera = useCallback(async (facing: 'environment' | 'user') => {
    setCameraState('starting');
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }

    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      setCameraState('denied');
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: { ideal: facing },
          width: { ideal: 1280 },
          height: { ideal: 720 },
        },
        audio: false,
      });
      streamRef.current = stream;
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play().catch(() => {});
      }
      setCameraState('active');
    } catch {
      setCameraState('denied');
    }
  }, []);

  const stopCameraTracks = useCallback(() => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
  }, []);

  useEffect(() => {
    // Release rear camera stream immediately when spectating to save mobile battery & heat
    if (spectating) {
      stopCameraTracks();
      setCameraState('starting');
      return;
    }
    void startCamera(facingMode);
    return () => {
      stopCameraTracks();
    };
  }, [facingMode, spectating, startCamera, stopCameraTracks]);

  // Match timer countdown
  useEffect(() => {
    const tick = () => {
      if (isSolo) {
        setRemainingSec((prev) => {
          if (prev <= 1) return 0;
          return prev - 1;
        });
      } else if (room?.startedAt) {
        const elapsed = (Date.now() - room.startedAt) / 1000;
        setRemainingSec(Math.max(0, room.matchDurationSec - elapsed));
      }
    };
    tick();
    const id = window.setInterval(tick, 500);
    return () => window.clearInterval(id);
  }, [isSolo, room?.startedAt, room?.matchDurationSec]);

  // Solo mode finish on timer 0 or player HP 0
  useEffect(() => {
    if (!isSolo) return;
    if (remainingSec <= 0 || soloHp <= 0) {
      onSoloFinish?.({
        kills: soloKills,
        damageDealt: soloDamage,
        shotsFired: soloShots,
        hitsLanded: soloHits,
      });
    }
  }, [isSolo, remainingSec, soloHp, soloKills, soloDamage, soloShots, soloHits, onSoloFinish]);

  // Lightweight center-screen color detection loop (runs every 140ms for zero lag)
  useEffect(() => {
    if (isSolo || detectionMode === 'lock' || cameraState !== 'active' || spectating) {
      setColorDetectedId(null);
      setColorConfidence(0);
      return;
    }
    if (!sampleCanvasRef.current) {
      sampleCanvasRef.current = document.createElement('canvas');
    }

    const interval = window.setInterval(() => {
      if (!sampleCanvasRef.current) return;
      const res = detectColorTargetInCenter(
        videoRef.current,
        sampleCanvasRef.current,
        opponents,
        sensitivity
      );
      setColorDetectedId(res.matchedPlayer?.id ?? null);
      setColorConfidence(res.confidence);
      setDetectedCenterHex(res.avgHex);
    }, 140);

    return () => window.clearInterval(interval);
  }, [isSolo, detectionMode, cameraState, spectating, opponents, sensitivity]);

  // Solo drone movement & simulated incoming fire
  useEffect(() => {
    if (!isSolo || settingsOpen) return;
    let last = performance.now();
    let rafId = 0;

    const loop = (now: number) => {
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      const clock = Date.now();

      setDrones((prev) =>
        prev.map((d) => {
          let nx = d.x + d.vx * dt;
          let ny = d.y + d.vy * dt;
          let nvx = d.vx;
          let nvy = d.vy;
          if (nx < 16 || nx > 84) {
            nvx = -nvx;
            nx = Math.max(16, Math.min(84, nx));
          }
          if (ny < 23 || ny > 69) {
            nvy = -nvy;
            ny = Math.max(23, Math.min(69, ny));
          }

          let nextAttackAt = d.nextAttackAt;
          if (clock >= nextAttackAt) {
            nextAttackAt = clock + 9000 + Math.random() * 6000;
            // Incoming fire so player can test vibration + red vignette + audio!
            window.setTimeout(() => {
              const incomingDmg = 15;
              setSoloArmor((arm) => {
                const absorbed = Math.min(arm, incomingDmg);
                const hpLoss = incomingDmg - absorbed;
                if (hpLoss > 0) {
                  setSoloHp((h) => Math.max(0, h - hpLoss));
                }
                return arm - absorbed;
              });
              setDamageFlashKey((k) => k + 1);
              setDamageAlertText(`-${incomingDmg} from ${d.name}`);
              soundEngine.playDamageAlert();
              triggerHaptic([70, 35, 110]);
            }, 0);
          }

          return { ...d, x: nx, y: ny, vx: nvx, vy: nvy, nextAttackAt };
        })
      );

      rafId = window.requestAnimationFrame(loop);
    };

    rafId = window.requestAnimationFrame(loop);
    return () => window.cancelAnimationFrame(rafId);
  }, [isSolo, settingsOpen]);

  // Clear damage alert banner after 1.6s
  useEffect(() => {
    if (!damageAlertText) return;
    const t = window.setTimeout(() => setDamageAlertText(null), 1600);
    return () => window.clearTimeout(t);
  }, [damageAlertText]);

  // Spawn floating damage helper
  const pushFloatingDamage = useCallback((amount: number, isCrit: boolean, label?: string) => {
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    setFloatingDamages((prev) => [...prev.slice(-4), { id, amount, isCrit, label }]);
    window.setTimeout(() => {
      setFloatingDamages((prev) => prev.filter((item) => item.id !== id));
    }, 780);
  }, []);

  // Process incoming multiplayer hit events
  useEffect(() => {
    if (!lastHitEvent || lastHitEvent.eventId === lastProcessedHitIdRef.current) return;
    lastProcessedHitIdRef.current = lastHitEvent.eventId;

    if (lastHitEvent.attackerId === playerId) {
      setHitmarkerKey((k) => k + 1);
      setHitmarkerCrit(lastHitEvent.isCrit);
      setCrosshairRed(true);
      window.setTimeout(() => setCrosshairRed(false), 180);
      pushFloatingDamage(
        lastHitEvent.damage,
        lastHitEvent.isCrit,
        lastHitEvent.eliminated ? 'ELIMINATED' : undefined
      );
      if (lastHitEvent.eliminated) {
        soundEngine.playElimination();
        triggerHaptic([35, 25, 65]);
      } else {
        soundEngine.playHitmarker(lastHitEvent.isCrit);
        triggerHaptic(22);
      }
    }

    if (lastHitEvent.victimId === playerId) {
      setDamageFlashKey((k) => k + 1);
      setDamageAlertText(
        lastHitEvent.eliminated
          ? `Eliminated by ${lastHitEvent.attackerName}`
          : `-${lastHitEvent.damage} from ${lastHitEvent.attackerName}`
      );
      soundEngine.playDamageAlert();
      triggerHaptic(lastHitEvent.eliminated ? [180, 50, 220] : [90, 40, 90]);
    }
  }, [lastHitEvent, playerId, pushFloatingDamage]);

  const ammoRef = useRef(ammo);
  const reserveRef = useRef(reserve);
  ammoRef.current = ammo;
  reserveRef.current = reserve;
  const reloadIntervalRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (reloadIntervalRef.current) window.clearInterval(reloadIntervalRef.current);
    };
  }, []);

  // Reload logic
  const triggerReload = useCallback(() => {
    if (reloading || ammoRef.current >= MAG_SIZE) return;
    if (!isSolo && reserveRef.current <= 0) return;

    setReloading(true);
    setReloadProgress(0);
    soundEngine.playReload();

    const start = performance.now();
    if (reloadIntervalRef.current) window.clearInterval(reloadIntervalRef.current);
    reloadIntervalRef.current = window.setInterval(() => {
      const pct = Math.min(1, (performance.now() - start) / RELOAD_MS);
      setReloadProgress(pct);
      if (pct >= 1) {
        if (reloadIntervalRef.current) {
          window.clearInterval(reloadIntervalRef.current);
          reloadIntervalRef.current = null;
        }
        setReloading(false);
        setReloadProgress(0);
        if (isSolo) {
          setAmmo(MAG_SIZE);
          setReserve(RESERVE_START);
        } else {
          const curAmmo = ammoRef.current;
          const curRes = reserveRef.current;
          const taken = Math.min(MAG_SIZE - curAmmo, curRes);
          setAmmo(curAmmo + taken);
          setReserve(curRes - taken);
          onReload();
        }
      }
    }, 50);
  }, [reloading, isSolo, onReload]);

  // Find which solo drone sits closest to center crosshair (50%, 50%)
  const targetedSoloDrone = useMemo(() => {
    if (!isSolo) return null;
    let best: { drone: SoloDrone; dist: number } | null = null;
    for (const d of drones) {
      const dist = Math.hypot(d.x - 50, d.y - 50);
      if (dist <= 13 && (!best || dist < best.dist)) {
        best = { drone: d, dist };
      }
    }
    return best;
  }, [isSolo, drones]);

  // Active multiplayer locked target
  const activeLockedOpponent = useMemo(() => {
    if (isSolo) return null;
    if (detectionMode === 'color') {
      return opponents.find((o) => o.id === colorDetectedId) ?? null;
    }
    if (detectionMode === 'lock') {
      return opponents.find((o) => o.id === manualLockId) ?? null;
    }
    // Hybrid: color match wins automatically, fallback to manual lock
    return (
      opponents.find((o) => o.id === colorDetectedId) ??
      opponents.find((o) => o.id === manualLockId) ??
      null
    );
  }, [isSolo, detectionMode, opponents, colorDetectedId, manualLockId]);

  const applySoloHit = useCallback(
    (droneId: string, isCrit: boolean) => {
      const target = dronesRef.current.find((d) => d.id === droneId);
      if (!target) return;
      const dmg = isCrit ? 40 : 25;
      const absorbed = Math.min(target.armor, dmg);
      const nextArmor = target.armor - absorbed;
      const hpLoss = dmg - absorbed;
      const nextHp = Math.max(0, target.hp - hpLoss);
      const eliminated = nextHp <= 0;

      setSoloHits((h) => h + 1);
      setSoloDamage((d) => d + dmg);
      setHitmarkerKey((k) => k + 1);
      setHitmarkerCrit(isCrit);
      setCrosshairRed(true);
      window.setTimeout(() => setCrosshairRed(false), 180);
      pushFloatingDamage(dmg, isCrit, eliminated ? 'ELIMINATED' : undefined);

      if (eliminated) {
        setSoloKills((k) => k + 1);
        soundEngine.playElimination();
        triggerHaptic([35, 25, 65]);
        setSoloFeed((prev) => [
          ...prev.slice(-3),
          {
            id: `solo-elim-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
            type: 'elimination',
            text: `${playerNickname} eliminated ${target.name}`,
            timestamp: Date.now(),
            isCrit,
          },
        ]);
        // Respawn drone in a new spot
        setDrones((prev) =>
          prev.map((d) =>
            d.id === droneId
              ? {
                  ...d,
                  hp: 100,
                  armor: 50,
                  x: 20 + Math.random() * 60,
                  y: 26 + Math.random() * 38,
                  vx: (Math.random() > 0.5 ? 1 : -1) * (5 + Math.random() * 4),
                  vy: (Math.random() > 0.5 ? 1 : -1) * (2.2 + Math.random() * 2.6),
                  nextAttackAt: Date.now() + 9000 + Math.random() * 6000,
                }
              : d
          )
        );
      } else {
        soundEngine.playHitmarker(isCrit);
        triggerHaptic(22);
        setDrones((prev) =>
          prev.map((d) => (d.id === droneId ? { ...d, hp: nextHp, armor: nextArmor } : d))
        );
      }
    },
    [playerNickname, pushFloatingDamage]
  );

  // Fire weapon
  const handleFire = useCallback(() => {
    if (spectating || !me?.alive || reloading) return;
    const now = performance.now();
    if (now - lastFireTimeRef.current < FIRE_COOLDOWN_MS) return;

    soundEngine.unlock();

    if (ammo <= 0) {
      soundEngine.playDryFire();
      triggerReload();
      return;
    }

    lastFireTimeRef.current = now;
    setAmmo((prev) => Math.max(0, prev - 1));
    setMuzzleKey((k) => k + 1);
    setRecoilKey((k) => k + 1);
    soundEngine.playGunshot();
    triggerHaptic(18);

    if (isSolo) {
      setSoloShots((s) => s + 1);
      if (targetedSoloDrone) {
        const isCrit = targetedSoloDrone.dist <= 5.5;
        applySoloHit(targetedSoloDrone.drone.id, isCrit);
      } else {
        setCrosshairRed(true);
        window.setTimeout(() => setCrosshairRed(false), 110);
      }
      return;
    }

    onFireShot();
    if (activeLockedOpponent) {
      const viaColor = activeLockedOpponent.id === colorDetectedId && detectionMode !== 'lock';
      const isCrit = viaColor && colorConfidence >= 0.48;
      onHitTarget(activeLockedOpponent.id, isCrit, viaColor ? 'color' : 'lock');
    } else {
      setCrosshairRed(true);
      window.setTimeout(() => setCrosshairRed(false), 110);
    }
  }, [
    spectating,
    me?.alive,
    reloading,
    ammo,
    isSolo,
    targetedSoloDrone,
    applySoloHit,
    activeLockedOpponent,
    colorDetectedId,
    detectionMode,
    colorConfidence,
    onFireShot,
    onHitTarget,
    triggerReload,
  ]);

  // Press-and-hold rapid fire helpers
  const startHoldFire = useCallback(() => {
    handleFire();
    if (fireIntervalRef.current) window.clearInterval(fireIntervalRef.current);
    fireIntervalRef.current = window.setInterval(() => {
      handleFire();
    }, FIRE_COOLDOWN_MS + 10);
  }, [handleFire]);

  const stopHoldFire = useCallback(() => {
    if (fireIntervalRef.current) {
      window.clearInterval(fireIntervalRef.current);
      fireIntervalRef.current = null;
    }
  }, []);

  useEffect(() => {
    return () => stopHoldFire();
  }, [stopHoldFire]);

  // Keyboard shortcuts for desktop testing (Space = Fire, R = Reload)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      if (e.code === 'Space' && !e.repeat) {
        e.preventDefault();
        handleFire();
      } else if (e.key === 'r' || e.key === 'R') {
        triggerReload();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handleFire, triggerReload]);

  // Active kill feed banners
  const feedItems = useMemo(() => {
    const source = isSolo ? soloFeed : room?.killFeed ?? [];
    return source.slice(-2);
  }, [isSolo, soloFeed, room?.killFeed]);

  const hpPct = me ? Math.max(0, Math.min(100, (me.hp / me.maxHp) * 100)) : 0;
  const armorPct = me ? Math.max(0, Math.min(100, (me.armor / me.maxArmor) * 100)) : 0;
  const hpBarColor = hpPct > 60 ? 'bg-emerald-400' : hpPct > 30 ? 'bg-amber-400' : 'bg-red-500';
  const reticleHot = crosshairRed || Boolean(activeLockedOpponent) || Boolean(targetedSoloDrone);

  return (
    <div className="fixed inset-0 h-dvh w-screen overflow-hidden bg-[#090B0E] text-white select-none">
      {/* Live Camera Feed (or tactical fallback if unavailable/denied) */}
      <video
        ref={videoRef}
        autoPlay
        playsInline
        muted
        className={`absolute inset-0 h-full w-full object-cover transition-opacity duration-300 ${
          cameraState === 'active' ? 'opacity-100' : 'opacity-0'
        } ${facingMode === 'user' ? 'scale-x-[-1]' : ''}`}
      />

      {cameraState !== 'active' && (
        <div className="absolute inset-0">
          <img
            src={FALLBACK_BG}
            alt="Tactical training arena backdrop"
            referrerPolicy="no-referrer"
            className="h-full w-full object-cover opacity-75"
          />
          <div className="absolute inset-0 bg-[#090B0E]/45" />
          {cameraState === 'denied' && (
            <div className="absolute top-20 left-1/2 -translate-x-1/2 z-20 px-3 py-1.5 rounded-lg bg-[#090B0E]/80 backdrop-blur-sm border border-white/15 flex items-center gap-2 text-xs text-slate-200 whitespace-nowrap">
              <CameraOff className="w-3.5 h-3.5 text-amber-400 shrink-0" />
              <span>Camera blocked — using training view</span>
              <button
                type="button"
                onClick={() => void startCamera(facingMode)}
                className="text-amber-400 font-semibold hover:underline cursor-pointer"
              >
                Retry
              </button>
            </div>
          )}
        </div>
      )}

      {/* Subtle corner contrast scrim for outdoor HUD readability */}
      <div className="pointer-events-none absolute inset-0 bg-gradient-to-b from-black/55 via-transparent to-black/65" />

      {/* Red Damage Vignette Flash */}
      {damageFlashKey > 0 && (
        <div
          key={`damage-flash-${damageFlashKey}`}
          className="pointer-events-none fixed inset-0 z-30 animate-damage-vignette"
          style={{
            boxShadow: 'inset 0 0 110px 36px rgba(239, 68, 68, 0.85)',
            background:
              'radial-gradient(circle, transparent 42%, rgba(239, 68, 68, 0.48) 100%)',
          }}
        />
      )}

      {/* Solo Test Mode AR Target Drones */}
      {isSolo &&
        drones.map((drone) => {
          const isLocked = targetedSoloDrone?.drone.id === drone.id;
          const color = TARGET_COLOR_MAP[drone.color];
          const dHpPct = (drone.hp / drone.maxHp) * 100;
          const dArmorPct = (drone.armor / drone.maxArmor) * 100;
          return (
            <button
              key={drone.id}
              type="button"
              onClick={() => {
                soundEngine.unlock();
                if (!reloading && ammo > 0) {
                  setAmmo((a) => Math.max(0, a - 1));
                  setSoloShots((s) => s + 1);
                  setMuzzleKey((k) => k + 1);
                  soundEngine.playGunshot();
                  applySoloHit(drone.id, false);
                }
              }}
              aria-label={`Target ${drone.name}`}
              style={{ left: `${drone.x}%`, top: `${drone.y}%` }}
              className="fixed -translate-x-1/2 -translate-y-1/2 z-10 flex flex-col items-center gap-1 cursor-crosshair focus:outline-none"
            >
              <div className="flex flex-col items-center gap-0.5 w-16">
                <span className="text-[10px] font-bold tracking-wide text-white drop-shadow-[0_1px_2px_rgba(0,0,0,0.9)] whitespace-nowrap">
                  {drone.name}
                </span>
                <div className="w-full h-1 bg-black/70 rounded-full overflow-hidden">
                  <div className="h-full bg-sky-400" style={{ width: `${dArmorPct}%` }} />
                </div>
                <div className="w-full h-1.5 bg-black/70 rounded-full overflow-hidden">
                  <div className="h-full bg-red-500" style={{ width: `${dHpPct}%` }} />
                </div>
              </div>
              <div
                className={`w-16 h-16 sm:w-20 sm:h-20 rounded-full border-2 flex items-center justify-center transition-transform ${
                  isLocked ? 'scale-110' : 'scale-100'
                }`}
                style={{
                  borderColor: isLocked ? '#EF4444' : color.hex,
                  backgroundColor: `${color.hex}33`,
                }}
              >
                <div
                  className="w-8 h-8 rounded-full border-2 flex items-center justify-center"
                  style={{ borderColor: isLocked ? '#EF4444' : '#FFFFFF' }}
                >
                  <div
                    className="w-2.5 h-2.5 rounded-full"
                    style={{ backgroundColor: isLocked ? '#EF4444' : color.hex }}
                  />
                </div>
              </div>
            </button>
          );
        })}

      {/* Center Tactical Crosshair & Hitmarker */}
      {!spectating && (
        <div className="pointer-events-none fixed left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 z-20">
          <div key={`reticle-${recoilKey}`} className={recoilKey > 0 ? 'animate-reticle-kick' : ''}>
            <div className="relative w-16 h-16">
              {/* Outer brackets */}
              <span
                className={`absolute left-1/2 top-0 -translate-x-1/2 w-[2px] h-4 transition-colors ${
                  reticleHot ? 'bg-red-500' : 'bg-white/90'
                }`}
              />
              <span
                className={`absolute left-1/2 bottom-0 -translate-x-1/2 w-[2px] h-4 transition-colors ${
                  reticleHot ? 'bg-red-500' : 'bg-white/90'
                }`}
              />
              <span
                className={`absolute top-1/2 left-0 -translate-y-1/2 h-[2px] w-4 transition-colors ${
                  reticleHot ? 'bg-red-500' : 'bg-white/90'
                }`}
              />
              <span
                className={`absolute top-1/2 right-0 -translate-y-1/2 h-[2px] w-4 transition-colors ${
                  reticleHot ? 'bg-red-500' : 'bg-white/90'
                }`}
              />
              {/* Precision ring */}
              <span
                className={`absolute inset-3 rounded-full border transition-colors ${
                  reticleHot ? 'border-red-500/90' : 'border-white/35'
                }`}
              />
              {/* Center dot */}
              <span
                className={`absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 w-1.5 h-1.5 rounded-full transition-colors ${
                  reticleHot ? 'bg-red-500' : 'bg-amber-400'
                }`}
              />
            </div>
          </div>

          {/* Hitmarker X Burst */}
          {hitmarkerKey > 0 && (
            <div
              key={`hitmarker-${hitmarkerKey}`}
              className="fixed left-1/2 top-1/2 w-10 h-10 animate-hitmarker"
            >
              <span
                className={`absolute left-1/2 top-1/2 w-6 h-[2.5px] -translate-x-1/2 -translate-y-1/2 rotate-45 ${
                  hitmarkerCrit ? 'bg-amber-400' : 'bg-red-500'
                }`}
              />
              <span
                className={`absolute left-1/2 top-1/2 w-6 h-[2.5px] -translate-x-1/2 -translate-y-1/2 -rotate-45 ${
                  hitmarkerCrit ? 'bg-amber-400' : 'bg-red-500'
                }`}
              />
            </div>
          )}

          {/* Floating Damage Numbers */}
          {floatingDamages.map((fd) => (
            <div
              key={fd.id}
              className="fixed left-1/2 -top-8 animate-float-damage whitespace-nowrap text-center"
              style={{ fontFamily: 'var(--font-display)' }}
            >
              <span
                className={`block text-3xl font-extrabold drop-shadow-[0_2px_4px_rgba(0,0,0,0.9)] ${
                  fd.isCrit ? 'text-amber-400' : 'text-red-400'
                }`}
              >
                -{fd.amount}
              </span>
              {fd.label && (
                <span className="block text-[11px] font-bold tracking-wider text-white drop-shadow">
                  {fd.label}
                </span>
              )}
            </div>
          ))}

          {/* Lock-On Indicator Text */}
          {(activeLockedOpponent || targetedSoloDrone) && (
            <div className="fixed left-1/2 top-12 -translate-x-1/2 whitespace-nowrap px-2.5 py-0.5 rounded bg-black/75 border border-red-500/60 text-xs font-semibold text-red-300 flex items-center gap-1.5">
              <span
                className="w-2 h-2 rounded-full"
                style={{
                  backgroundColor:
                    TARGET_COLOR_MAP[
                      isSolo
                        ? targetedSoloDrone!.drone.color
                        : activeLockedOpponent!.targetColor
                    ].hex,
                }}
              />
              <span>
                {isSolo ? targetedSoloDrone!.drone.name : activeLockedOpponent!.nickname}
              </span>
            </div>
          )}
        </div>
      )}

      {/* TOP HUD */}
      <div className="fixed top-0 left-0 right-0 z-20 px-3 sm:px-5 safe-top flex items-start justify-between gap-2 pointer-events-none">
        {/* Top-Left: ALIVE + KILLS */}
        <div className="flex flex-col gap-1.5 pointer-events-auto">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => !isSolo && setRosterOpen((v) => !v)}
              className="min-h-[44px] px-3 rounded-xl bg-black/60 backdrop-blur-md border border-white/12 flex items-center gap-2 text-sm tabular-nums cursor-pointer"
            >
              <Users className="w-4 h-4 text-emerald-400 shrink-0" />
              <span
                className="font-bold tracking-wide"
                style={{ fontFamily: 'var(--font-display)' }}
              >
                ALIVE: {aliveCount}
              </span>
            </button>
            <div className="min-h-[44px] px-3 rounded-xl bg-black/60 backdrop-blur-md border border-white/12 flex items-center gap-1.5 text-sm tabular-nums">
              <Skull className="w-4 h-4 text-amber-400 shrink-0" />
              <span
                className="font-bold tracking-wide"
                style={{ fontFamily: 'var(--font-display)' }}
              >
                {me?.kills ?? 0}
              </span>
            </div>
            {!isSolo && (
              <div
                className={`hidden sm:flex min-h-[44px] px-2.5 rounded-xl bg-black/60 backdrop-blur-md border border-white/12 items-center gap-1.5 text-xs font-semibold tabular-nums ${
                  getSignalQuality(true, latencyMs).colorClass
                }`}
              >
                <Wifi className="w-3.5 h-3.5 shrink-0" />
                <span>
                  {latencyMs !== null ? `${latencyMs}ms` : getSignalQuality(true, latencyMs).label}
                </span>
              </div>
            )}
          </div>

          {/* Expandable Room Roster / Signal Panel */}
          {rosterOpen && room && (
            <div className="w-[min(86vw,19rem)] rounded-xl bg-[#090B0E]/94 backdrop-blur-md border border-white/14 p-3 space-y-2.5">
              <div className="flex items-center justify-between text-xs border-b border-white/10 pb-2">
                <span className="font-semibold text-white">Room {room.code} · Signal</span>
                <button
                  type="button"
                  onClick={onShareLocation}
                  className="inline-flex items-center gap-1 text-[11px] text-sky-300 hover:text-sky-200 font-medium cursor-pointer"
                >
                  <MapPin className="w-3 h-3" />
                  <span>GPS</span>
                </button>
              </div>
              <div className="space-y-1.5 max-h-52 overflow-y-auto pr-0.5">
                {room.players.map((p) => {
                  const sig = getSignalQuality(p.connected, p.latencyMs);
                  const dist =
                    p.id !== playerId && me ? formatDistanceLabel(computeDistanceMeters(me.coords, p.coords)) : null;
                  return (
                    <div
                      key={p.id}
                      className={`flex items-center justify-between gap-2 text-xs ${
                        p.alive ? 'text-white' : 'text-slate-500'
                      }`}
                    >
                      <span className="flex items-center gap-2 min-w-0">
                        <span
                          className="w-2.5 h-2.5 rounded-full shrink-0"
                          style={{ backgroundColor: TARGET_COLOR_MAP[p.targetColor].hex }}
                        />
                        <span className={`truncate ${!p.alive ? 'line-through' : ''}`}>
                          {p.nickname}
                        </span>
                        {dist && <span className="text-[10px] text-sky-300 shrink-0">{dist}</span>}
                      </span>
                      <span className="flex items-center gap-2 tabular-nums shrink-0 text-[11px]">
                        <span className={sig.colorClass}>{sig.label}</span>
                        <span className="text-slate-300">
                          {p.alive ? `${p.hp}HP · ${p.ammo}` : 'OUT'}
                        </span>
                      </span>
                    </div>
                  );
                })}
              </div>
              <p className="text-[10px] text-slate-400 leading-snug pt-1 border-t border-white/10">
                Browser cameras &amp; Wi-Fi can&apos;t read exact 3D facing direction. Use color
                tags, screen badges, or lock-on chips to confirm nearby targets.
              </p>
            </div>
          )}
        </div>

        {/* Top-Right: Match Timer + Settings */}
        <div className="flex items-center gap-2 pointer-events-auto">
          <div
            className={`min-h-[44px] px-3 rounded-xl bg-black/60 backdrop-blur-md border border-white/12 flex items-center text-lg font-bold tabular-nums ${
              remainingSec <= 30 ? 'text-red-400' : 'text-white'
            }`}
            style={{ fontFamily: 'var(--font-mono)' }}
          >
            {formatTimer(remainingSec)}
          </div>
          <button
            type="button"
            onClick={() => setSettingsOpen(true)}
            aria-label="Open match settings"
            className="min-h-[44px] min-w-[44px] rounded-xl bg-black/60 backdrop-blur-md border border-white/12 flex items-center justify-center text-slate-100 hover:bg-black/75 transition-colors cursor-pointer"
          >
            <Settings className="w-5 h-5" />
          </button>
        </div>
      </div>

      {/* Top-Center Live Kill Feed */}
      <div className="pointer-events-none fixed top-16 left-1/2 -translate-x-1/2 z-20 flex flex-col items-center gap-1.5 w-[min(92vw,24rem)]">
        {feedItems.map((item) => (
          <div
            key={item.id}
            className={`animate-feed-enter px-3 py-1 rounded-lg backdrop-blur-md text-xs font-semibold truncate max-w-full ${
              item.type === 'elimination'
                ? 'bg-red-950/80 border border-red-500/40 text-red-100'
                : item.type === 'hit'
                  ? 'bg-black/70 border border-amber-500/35 text-amber-100'
                  : 'bg-black/65 border border-white/12 text-slate-200'
            }`}
          >
            {item.text}
          </div>
        ))}

        {damageAlertText && (
          <div className="animate-feed-enter px-3.5 py-1.5 rounded-lg bg-red-600/90 text-white text-xs font-bold shadow-lg">
            {damageAlertText}
          </div>
        )}

        {spectating && (
          <div className="px-3 py-1 rounded-lg bg-black/75 border border-amber-400/40 text-amber-300 text-xs font-semibold">
            Spectating match
          </div>
        )}
      </div>

      {/* BOTTOM HUD */}
      <div className="fixed bottom-0 left-0 right-0 z-20 px-3 sm:px-5 safe-bottom flex items-end justify-between gap-3 pointer-events-none">
        {/* Bottom-Left: HP + Shield + Quick Target Lock */}
        <div className="flex flex-col gap-2 w-[min(56vw,17rem)] pointer-events-auto">
          {/* Quick Lock-On Opponent Selector (Multiplayer) */}
          {!isSolo && !spectating && opponents.length > 0 && detectionMode !== 'color' && (
            <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5 max-w-full">
              {opponents.map((opp) => {
                const locked = manualLockId === opp.id;
                const color = TARGET_COLOR_MAP[opp.targetColor];
                return (
                  <button
                    key={opp.id}
                    type="button"
                    onClick={() => setManualLockId(locked ? null : opp.id)}
                    className={`min-h-[36px] px-2.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 shrink-0 whitespace-nowrap border transition-colors cursor-pointer ${
                      locked
                        ? 'bg-red-600/90 border-red-400 text-white'
                        : 'bg-black/65 border-white/15 text-slate-200 hover:bg-black/80'
                    }`}
                  >
                    <span
                      className="w-2 h-2 rounded-full shrink-0"
                      style={{ backgroundColor: color.hex }}
                    />
                    <span className="max-w-[72px] truncate">{opp.nickname}</span>
                  </button>
                );
              })}
            </div>
          )}

          {/* Shield & HP Bars */}
          <div className="rounded-xl bg-black/62 backdrop-blur-md border border-white/12 p-3 space-y-2">
            {/* Armor / Shield */}
            <div className="space-y-1">
              <div className="flex items-center justify-between text-[11px] font-semibold tabular-nums">
                <span className="flex items-center gap-1 text-sky-300">
                  <Shield className="w-3 h-3" />
                  <span>Shield</span>
                </span>
                <span className="text-sky-200">
                  {me?.armor ?? 0} / {me?.maxArmor ?? 50}
                </span>
              </div>
              <div className="h-1.5 w-full rounded-full bg-white/15 overflow-hidden">
                <div
                  className="h-full bg-sky-400 transition-all duration-150"
                  style={{ width: `${armorPct}%` }}
                />
              </div>
            </div>

            {/* HP */}
            <div className="space-y-1">
              <div className="flex items-center justify-between text-xs font-bold tabular-nums">
                <span className="text-slate-200">HP</span>
                <span
                  className="text-base leading-none text-white"
                  style={{ fontFamily: 'var(--font-display)' }}
                >
                  {me?.hp ?? 0} / {me?.maxHp ?? 100}
                </span>
              </div>
              <div className="h-2.5 w-full rounded-full bg-white/15 overflow-hidden">
                <div
                  className={`h-full transition-all duration-150 ${hpBarColor}`}
                  style={{ width: `${hpPct}%` }}
                />
              </div>
            </div>
          </div>
        </div>

        {/* Bottom-Right: Ammo, Reload, FIRE Button */}
        {!spectating ? (
          <div className="flex items-end gap-2.5 sm:gap-3 pointer-events-auto">
            {/* Ammo + Reload column */}
            <div className="flex flex-col items-end gap-2">
              <button
                type="button"
                onClick={triggerReload}
                disabled={reloading || ammo === MAG_SIZE}
                aria-label="Reload weapon"
                className="min-h-[48px] min-w-[48px] px-3 rounded-xl bg-black/65 hover:bg-black/80 disabled:opacity-50 border border-white/15 flex items-center justify-center gap-1.5 text-xs font-semibold text-white transition-colors cursor-pointer"
              >
                <RotateCw className={`w-4 h-4 ${reloading ? 'animate-spin text-amber-400' : ''}`} />
                <span className="hidden sm:inline">{reloading ? 'Reloading' : 'Reload'}</span>
              </button>

              <div className="rounded-xl bg-black/62 backdrop-blur-md border border-white/12 px-3 py-2 text-right min-w-[88px]">
                <div
                  className="text-2xl leading-none font-bold tabular-nums text-white"
                  style={{ fontFamily: 'var(--font-mono)' }}
                >
                  <span className={ammo <= 5 ? 'text-red-400' : 'text-amber-400'}>{ammo}</span>
                  <span className="text-xs text-slate-400 font-medium"> / {reserve}</span>
                </div>
                {reloading && (
                  <div className="mt-1.5 h-1 w-full rounded-full bg-white/15 overflow-hidden">
                    <div
                      className="h-full bg-amber-400"
                      style={{ width: `${reloadProgress * 100}%` }}
                    />
                  </div>
                )}
              </div>
            </div>

            {/* Large Responsive FIRE Button with Muzzle Flash */}
            <div className="relative">
              {muzzleKey > 0 && (
                <div
                  key={`muzzle-${muzzleKey}`}
                  className="pointer-events-none absolute -inset-4 rounded-full animate-muzzle"
                  style={{
                    background:
                      'radial-gradient(circle, rgba(254,240,138,0.95) 0%, rgba(245,158,11,0.75) 38%, rgba(239,68,68,0) 72%)',
                  }}
                />
              )}
              <button
                type="button"
                onPointerDown={(e) => {
                  e.preventDefault();
                  startHoldFire();
                }}
                onPointerUp={stopHoldFire}
                onPointerLeave={stopHoldFire}
                onPointerCancel={stopHoldFire}
                aria-label="Fire weapon"
                className="relative w-24 h-24 sm:w-28 sm:h-28 rounded-full bg-amber-500 hover:bg-amber-400 active:bg-red-500 border-4 border-[#090B0E]/80 shadow-2xl shadow-amber-500/30 flex items-center justify-center text-[#090B0E] font-extrabold cursor-pointer touch-none"
              >
                <span
                  key={`fire-recoil-${recoilKey}`}
                  className={`flex flex-col items-center justify-center gap-0.5 ${
                    recoilKey > 0 ? 'animate-recoil' : ''
                  }`}
                >
                  <Crosshair className="w-8 h-8 stroke-[2.5]" />
                  <span
                    className="text-lg tracking-wider leading-none"
                    style={{ fontFamily: 'var(--font-display)' }}
                  >
                    FIRE
                  </span>
                </span>
              </button>
            </div>
          </div>
        ) : (
          <button
            type="button"
            onClick={onLeave}
            className="pointer-events-auto min-h-[48px] px-5 rounded-xl bg-black/75 border border-white/15 text-sm font-semibold text-white hover:bg-black/90 transition-colors cursor-pointer"
          >
            Leave Match
          </button>
        )}
      </div>

      {/* Settings Drawer / Modal */}
      {settingsOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/70 backdrop-blur-sm">
          <div className="w-full max-w-sm rounded-2xl bg-[#11151B] border border-white/12 p-5 space-y-5">
            <div className="flex items-center justify-between">
              <h2
                className="text-2xl font-bold text-white"
                style={{ fontFamily: 'var(--font-display)' }}
              >
                Match settings
              </h2>
              <button
                type="button"
                onClick={() => setSettingsOpen(false)}
                aria-label="Close settings"
                className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-lg hover:bg-white/8 text-slate-300 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Sound & Camera Quick Row */}
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={onToggleMute}
                className="h-12 rounded-xl bg-[#090B0E] border border-white/10 text-sm font-medium flex items-center justify-center gap-2 cursor-pointer"
              >
                {muted ? <VolumeX className="w-4 h-4 text-red-400" /> : <Volume2 className="w-4 h-4 text-emerald-400" />}
                <span>{muted ? 'Muted' : 'Sound on'}</span>
              </button>
              <button
                type="button"
                onClick={() => setFacingMode((f) => (f === 'environment' ? 'user' : 'environment'))}
                className="h-12 rounded-xl bg-[#090B0E] border border-white/10 text-sm font-medium flex items-center justify-center gap-2 cursor-pointer"
              >
                <Camera className="w-4 h-4 text-amber-400" />
                <span>{facingMode === 'environment' ? 'Rear cam' : 'Front cam'}</span>
              </button>
            </div>

            {/* Detection Mode */}
            {!isSolo && (
              <div className="space-y-2">
                <p className="text-xs font-medium text-slate-400">Hit detection mode</p>
                <div className="grid grid-cols-3 gap-1 p-1 rounded-xl bg-[#090B0E]">
                  {(['hybrid', 'color', 'lock'] as DetectionMode[]).map((mode) => (
                    <button
                      key={mode}
                      type="button"
                      onClick={() => setDetectionMode(mode)}
                      className={`h-10 rounded-lg text-xs font-semibold capitalize cursor-pointer ${
                        detectionMode === mode
                          ? 'bg-[#1D2430] text-amber-400'
                          : 'text-slate-400 hover:text-white'
                      }`}
                    >
                      {mode}
                    </button>
                  ))}
                </div>
                <p className="text-[11px] text-slate-400 leading-relaxed">
                  Hybrid checks center-screen shirt color first, and falls back to any opponent you
                  tap to lock on.
                </p>
              </div>
            )}

            {/* Color Sensitivity Slider */}
            {!isSolo && detectionMode !== 'lock' && (
              <div className="space-y-2">
                <div className="flex items-center justify-between text-xs">
                  <span className="text-slate-400">Color sensitivity</span>
                  <span className="text-white tabular-nums flex items-center gap-1.5">
                    <span
                      className="w-3 h-3 rounded-full border border-white/25"
                      style={{ backgroundColor: detectedCenterHex }}
                      aria-hidden="true"
                    />
                    {Math.round(sensitivity * 100)}%
                  </span>
                </div>
                <input
                  type="range"
                  min={0.6}
                  max={1.6}
                  step={0.05}
                  value={sensitivity}
                  onChange={(e) => onSensitivityChange(Number(e.target.value))}
                  className="tactical-range w-full"
                />
              </div>
            )}

            {/* Host Controls Panel (Host Only in Multiplayer) */}
            {!isSolo && room && room.hostId === playerId && (
              <div className="space-y-2 pt-2 border-t border-white/10">
                <p className="text-xs font-medium text-amber-400">Host controls</p>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setSettingsOpen(false);
                      onResetHp();
                    }}
                    className="h-11 rounded-xl bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/35 text-emerald-300 text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    <span>Reset HP</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setSettingsOpen(false);
                      onEndMatch();
                    }}
                    className="h-11 rounded-xl bg-amber-500/15 hover:bg-amber-500/25 border border-amber-400/35 text-amber-300 text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    <Flag className="w-3.5 h-3.5" />
                    <span>End Match</span>
                  </button>
                </div>
              </div>
            )}

            {cameraState === 'denied' && !spectating && (
              <button
                type="button"
                onClick={() => {
                  setSettingsOpen(false);
                  void startCamera(facingMode);
                }}
                className="w-full h-11 rounded-xl bg-amber-500/20 border border-amber-400/40 text-amber-300 text-sm font-semibold flex items-center justify-center gap-2 cursor-pointer"
              >
                <RefreshCw className="w-4 h-4" />
                <span>Retry Camera</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => {
                stopCameraTracks();
                setSettingsOpen(false);
                onLeave();
              }}
              className="w-full h-12 rounded-xl bg-red-500/15 hover:bg-red-500/25 border border-red-500/35 text-red-300 text-sm font-bold flex items-center justify-center gap-2 transition-colors cursor-pointer"
            >
              <LogOut className="w-4 h-4" />
              <span>{isSolo ? 'Exit Solo Range' : 'Leave Match'}</span>
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
