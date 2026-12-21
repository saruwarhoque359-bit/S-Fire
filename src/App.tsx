import { useCallback, useEffect, useRef, useState } from 'react';
import type { HitEventPayload, RoomState, TargetColorId } from '../shared/gameTypes';
import { EliminatedOverlay, VictoryScreen } from './components/EndScreen';
import { EntryScreen } from './components/EntryScreen';
import { GameplayHUD } from './components/GameplayHUD';
import { LobbyScreen } from './components/LobbyScreen';
import { soundEngine } from './lib/audio';
import { type ConnectionStatus, gameSocket } from './lib/socketClient';
import {
  loadMuted,
  loadNickname,
  loadPreferredColor,
  loadSensitivity,
  loadSession,
  saveMuted,
  saveNickname,
  savePreferredColor,
  saveSensitivity,
  saveSession,
} from './lib/storage';

type ViewMode = 'entry' | 'lobby' | 'playing' | 'solo' | 'finished';

export default function App() {
  const [nickname, setNickname] = useState<string>(() => loadNickname());
  const [muted, setMuted] = useState<boolean>(() => {
    const m = loadMuted();
    soundEngine.setMuted(m);
    return m;
  });
  const [sensitivity, setSensitivity] = useState<number>(() => loadSensitivity());
  const [connectionStatus, setConnectionStatus] = useState<ConnectionStatus>('disconnected');
  const [latencyMs, setLatencyMs] = useState<number | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const [room, setRoom] = useState<RoomState | null>(null);
  const roomCodeRef = useRef<string>('');
  const [playerId, setPlayerId] = useState<string>('');
  const playerIdRef = useRef<string>('');
  const nicknameRef = useRef<string>(nickname);
  const [mode, setMode] = useState<ViewMode>('entry');
  const [spectating, setSpectating] = useState(false);
  const [lastHitEvent, setLastHitEvent] = useState<HitEventPayload | null>(null);

  // Solo result wrapper
  const [soloSummaryRoom, setSoloSummaryRoom] = useState<RoomState | null>(null);

  useEffect(() => {
    playerIdRef.current = playerId;
  }, [playerId]);

  useEffect(() => {
    nicknameRef.current = nickname;
  }, [nickname]);

  useEffect(() => {
    roomCodeRef.current = room?.code ?? '';
  }, [room?.code]);

  // Connect WebSocket on mount & subscribe to events
  useEffect(() => {
    const unsubStatus = gameSocket.onStatus((status) => {
      setConnectionStatus(status);
      if (status === 'connected') {
        const saved = loadSession();
        if (saved) {
          gameSocket.send({
            type: 'room:join',
            roomCode: saved.roomCode,
            nickname: saved.nickname,
            playerId: saved.playerId,
            playerToken: saved.playerToken,
          });
        }
      }
    });

    const unsubMsg = gameSocket.onMessage((msg) => {
      switch (msg.type) {
        case 'session:joined': {
          playerIdRef.current = msg.playerId;
          setPlayerId(msg.playerId);
          setRoom(msg.room);
          setErrorMessage(null);
          setSpectating(false);
          const myPlayer = msg.room.players.find((p) => p.id === msg.playerId);
          if (myPlayer) {
            setNickname(myPlayer.nickname);
            saveNickname(myPlayer.nickname);
          }
          saveSession({
            roomCode: msg.room.code,
            playerId: msg.playerId,
            playerToken: msg.playerToken,
            nickname: myPlayer?.nickname ?? nicknameRef.current,
          });
          setMode(msg.room.phase);
          break;
        }
        case 'room:state': {
          setRoom(msg.room);
          setMode((current) => {
            if (current === 'solo') return current;
            return msg.room.phase;
          });
          if (msg.room.phase === 'lobby') {
            setSpectating(false);
          }
          break;
        }
        case 'combat:hit_event': {
          setLastHitEvent(msg.payload);
          break;
        }
        case 'match:finished': {
          setRoom(msg.room);
          setMode('finished');
          setSpectating(false);
          if (msg.room.winnerId === playerIdRef.current) {
            soundEngine.playVictory();
          } else {
            soundEngine.playDefeat();
          }
          break;
        }
        case 'error': {
          setErrorMessage(msg.message);
          // Clear stale saved session if room no longer exists
          if (msg.message.includes('not found')) {
            saveSession(null);
          }
          break;
        }
      }
    });

    const unsubLatency = gameSocket.onLatency((ms) => {
      setLatencyMs(ms);
    });

    gameSocket.connect();

    return () => {
      unsubStatus();
      unsubMsg();
      unsubLatency();
    };
  }, []);

  // Re-play victory/defeat sound cleanly if playerId changed before finish
  const handleToggleMute = useCallback(() => {
    setMuted((prev) => {
      const next = !prev;
      soundEngine.setMuted(next);
      saveMuted(next);
      if (!next) soundEngine.unlock();
      return next;
    });
  }, []);

  const handleSensitivityChange = useCallback((value: number) => {
    setSensitivity(value);
    saveSensitivity(value);
  }, []);

  const handleCreateRoom = useCallback(
    (name: string, targetPlayers: number, expectedNames: string[]) => {
      soundEngine.unlock();
      setNickname(name);
      saveNickname(name);
      setErrorMessage(null);
      gameSocket.send({
        type: 'room:create',
        nickname: name,
        targetColor: loadPreferredColor(),
        targetPlayers,
        expectedNames,
      });
    },
    []
  );

  const handleUpdateConfig = useCallback(
    (targetPlayers?: number, expectedNames?: string[]) => {
      const roomCode = roomCodeRef.current;
      if (!roomCode) return;
      gameSocket.send({ type: 'room:config', roomCode, targetPlayers, expectedNames });
    },
    []
  );

  const handleJoinRoom = useCallback((roomCode: string, name: string) => {
    soundEngine.unlock();
    setNickname(name);
    saveNickname(name);
    setErrorMessage(null);
    gameSocket.send({
      type: 'room:join',
      roomCode,
      nickname: name,
      targetColor: loadPreferredColor(),
    });
  }, []);

  const handleStartSolo = useCallback((name?: string) => {
    soundEngine.unlock();
    const chosen = (name ?? nickname).trim() || 'Player';
    setNickname(chosen);
    saveNickname(chosen);
    setErrorMessage(null);
    setSoloSummaryRoom(null);
    setSpectating(false);
    setMode('solo');
  }, [nickname]);

  const handleToggleReady = useCallback(() => {
    soundEngine.unlock();
    if (!room) return;
    const me = room.players.find((p) => p.id === playerId);
    if (!me) return;
    gameSocket.send({ type: 'player:ready', isReady: !me.isReady });
  }, [room, playerId]);

  const handleSelectColor = useCallback((color: TargetColorId) => {
    savePreferredColor(color);
    gameSocket.send({ type: 'player:color', targetColor: color });
  }, []);

  const handleStartMatch = useCallback((durationSec: number) => {
    soundEngine.unlock();
    const roomCode = roomCodeRef.current;
    if (!roomCode) return;
    gameSocket.send({ type: 'match:start', roomCode, durationSec });
  }, []);

  const handleResetHp = useCallback(() => {
    const roomCode = roomCodeRef.current;
    if (!roomCode) return;
    gameSocket.send({ type: 'host:reset_hp', roomCode });
  }, []);

  const handleEndMatch = useCallback(() => {
    const roomCode = roomCodeRef.current;
    if (!roomCode) return;
    gameSocket.send({ type: 'host:end_match', roomCode });
  }, []);

  const handleShareLocation = useCallback(() => {
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      setErrorMessage('GPS location is not available in this browser.');
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setErrorMessage(null);
        gameSocket.send({
          type: 'player:location',
          lat: pos.coords.latitude,
          lng: pos.coords.longitude,
          accuracyM: pos.coords.accuracy,
        });
      },
      () => {
        setErrorMessage('Location permission denied — use color tags or lock-on chips instead.');
      },
      { enableHighAccuracy: true, timeout: 8000, maximumAge: 15000 }
    );
  }, []);

  const handleFireShot = useCallback(() => {
    const roomCode = roomCodeRef.current;
    if (!roomCode) return;
    gameSocket.send({ type: 'combat:shot', roomCode });
  }, []);

  const handleReload = useCallback(() => {
    const roomCode = roomCodeRef.current;
    if (!roomCode) return;
    gameSocket.send({ type: 'combat:reload', roomCode });
  }, []);

  const handleHitTarget = useCallback(
    (targetId: string, isCrit: boolean, method: 'color' | 'lock') => {
      const roomCode = roomCodeRef.current;
      if (!roomCode) return;
      gameSocket.send({ type: 'combat:hit', roomCode, targetId, isCrit, method });
    },
    []
  );

  const handleLeave = useCallback(() => {
    if (mode === 'solo' || soloSummaryRoom) {
      setSoloSummaryRoom(null);
      setMode(room ? room.phase : 'entry');
      return;
    }
    gameSocket.send({ type: 'player:leave' });
    saveSession(null);
    setRoom(null);
    setPlayerId('');
    setSpectating(false);
    setLastHitEvent(null);
    setErrorMessage(null);
    setMode('entry');
  }, [mode, soloSummaryRoom, room]);

  const handlePlayAgain = useCallback(() => {
    soundEngine.unlock();
    if (soloSummaryRoom) {
      setSoloSummaryRoom(null);
      setMode('solo');
      return;
    }
    const roomCode = roomCodeRef.current;
    gameSocket.send({ type: 'match:rematch', roomCode });
  }, [soloSummaryRoom]);

  const handleSoloFinish = useCallback(
    (stats: { kills: number; damageDealt: number; shotsFired: number; hitsLanded: number }) => {
      soundEngine.playVictory();
      const summary: RoomState = {
        code: 'SOLO',
        phase: 'finished',
        hostId: 'solo-player',
        targetPlayers: 1,
        expectedNames: [],
        players: [
          {
            id: 'solo-player',
            nickname: nickname || 'Player',
            hp: 100,
            maxHp: 100,
            armor: 50,
            maxArmor: 50,
            ammo: 30,
            maxAmmo: 30,
            kills: stats.kills,
            hitsLanded: stats.hitsLanded,
            shotsFired: stats.shotsFired,
            damageDealt: stats.damageDealt,
            isReady: true,
            isHost: true,
            alive: true,
            connected: true,
            eliminatedBy: null,
            eliminatedById: null,
            targetColor: loadPreferredColor() ?? 'orange',
            latencyMs: null,
            lastHitAt: 0,
            coords: null,
          },
        ],
        startedAt: null,
        matchDurationSec: 180,
        endedAt: Date.now(),
        winnerId: 'solo-player',
        winnerName: nickname || 'Player',
        killFeed: [],
      };
      setSoloSummaryRoom(summary);
      setMode('finished');
    },
    [nickname]
  );

  const me = room?.players.find((p) => p.id === playerId) ?? null;

  if (mode === 'solo') {
    return (
      <GameplayHUD
        room={null}
        playerId="solo-player"
        playerNickname={nickname || 'Player'}
        isSolo
        muted={muted}
        latencyMs={null}
        sensitivity={sensitivity}
        lastHitEvent={null}
        spectating={false}
        onToggleMute={handleToggleMute}
        onSensitivityChange={handleSensitivityChange}
        onFireShot={() => {}}
        onReload={() => {}}
        onHitTarget={() => {}}
        onResetHp={() => {}}
        onEndMatch={() => {}}
        onShareLocation={() => {}}
        onSoloFinish={handleSoloFinish}
        onLeave={handleLeave}
      />
    );
  }

  if (mode === 'finished' && (soloSummaryRoom || room)) {
    const activeRoom = soloSummaryRoom ?? room!;
    return (
      <VictoryScreen
        room={activeRoom}
        playerId={soloSummaryRoom ? 'solo-player' : playerId}
        isSolo={Boolean(soloSummaryRoom)}
        onPlayAgain={handlePlayAgain}
        onLeave={handleLeave}
      />
    );
  }

  if (mode === 'playing' && room) {
    return (
      <>
        <GameplayHUD
          room={room}
          playerId={playerId}
          playerNickname={nickname || 'Player'}
          isSolo={false}
          muted={muted}
          latencyMs={latencyMs}
          sensitivity={sensitivity}
          lastHitEvent={lastHitEvent}
          spectating={spectating}
          onToggleMute={handleToggleMute}
          onSensitivityChange={handleSensitivityChange}
          onFireShot={handleFireShot}
          onReload={handleReload}
          onHitTarget={handleHitTarget}
          onResetHp={handleResetHp}
          onEndMatch={handleEndMatch}
          onShareLocation={handleShareLocation}
          onLeave={handleLeave}
        />
        {me && !me.alive && !spectating && (
          <EliminatedOverlay
            me={me}
            onSpectate={() => setSpectating(true)}
            onLeave={handleLeave}
          />
        )}
      </>
    );
  }

  if (mode === 'lobby' && room) {
    return (
      <LobbyScreen
        room={room}
        playerId={playerId}
        muted={muted}
        latencyMs={latencyMs}
        errorMessage={errorMessage}
        onToggleMute={handleToggleMute}
        onToggleReady={handleToggleReady}
        onSelectColor={handleSelectColor}
        onUpdateConfig={handleUpdateConfig}
        onShareLocation={handleShareLocation}
        onStartMatch={handleStartMatch}
        onResetHp={handleResetHp}
        onStartSolo={() => handleStartSolo()}
        onLeave={handleLeave}
      />
    );
  }

  return (
    <EntryScreen
      initialNickname={nickname}
      connectionStatus={connectionStatus}
      muted={muted}
      errorMessage={errorMessage}
      onToggleMute={handleToggleMute}
      onCreateRoom={handleCreateRoom}
      onJoinRoom={handleJoinRoom}
      onStartSolo={handleStartSolo}
      onClearError={() => setErrorMessage(null)}
    />
  );
}
