import {
  ArrowLeft,
  Check,
  Clock,
  Copy,
  MapPin,
  Minus,
  Play,
  Plus,
  RotateCcw,
  Share2,
  UserPlus,
  Volume2,
  VolumeX,
  Wifi,
} from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import {
  type RoomState,
  TARGET_COLORS,
  TARGET_COLOR_MAP,
  type TargetColorId,
} from '../../shared/gameTypes';
import { computeDistanceMeters, formatDistanceLabel, getSignalQuality } from '../lib/proximity';

const DURATION_OPTIONS = [
  { value: 180, label: '3 min' },
  { value: 300, label: '5 min' },
  { value: 480, label: '8 min' },
  { value: 600, label: '10 min' },
];

interface LobbyScreenProps {
  room: RoomState;
  playerId: string;
  muted: boolean;
  latencyMs: number | null;
  errorMessage: string | null;
  onToggleMute: () => void;
  onToggleReady: () => void;
  onSelectColor: (color: TargetColorId) => void;
  onUpdateConfig: (targetPlayers?: number, expectedNames?: string[]) => void;
  onShareLocation: () => void;
  onStartMatch: (durationSec: number) => void;
  onResetHp: () => void;
  onStartSolo: () => void;
  onLeave: () => void;
}

export function LobbyScreen({
  room,
  playerId,
  muted,
  latencyMs,
  errorMessage,
  onToggleMute,
  onToggleReady,
  onSelectColor,
  onUpdateConfig,
  onShareLocation,
  onStartMatch,
  onResetHp,
  onStartSolo,
  onLeave,
}: LobbyScreenProps) {
  const [copiedLabel, setCopiedLabel] = useState<string | null>(null);
  const [showTagCard, setShowTagCard] = useState(false);
  const [durationSec, setDurationSec] = useState(room.matchDurationSec || 300);
  const [expectedDraft, setExpectedDraft] = useState(() => room.expectedNames.join(', '));
  const [editingExpected, setEditingExpected] = useState(false);

  useEffect(() => {
    if (!editingExpected) {
      setExpectedDraft(room.expectedNames.join(', '));
    }
  }, [room.expectedNames, editingExpected]);

  const me = room.players.find((p) => p.id === playerId);
  const isHost = room.hostId === playerId;
  const readyCount = room.players.filter((p) => p.isReady || p.isHost).length;
  const canStart = isHost && room.players.length >= 2;
  const mySignal = getSignalQuality(true, latencyMs);

  const joinedCount = room.players.length;
  const targetPlayers = Math.max(joinedCount, room.targetPlayers || 4);
  const remainingSpots = Math.max(0, targetPlayers - joinedCount);

  // Build pending roster: unmatched expected names first, then generic empty slot cards
  const pendingItems = useMemo(() => {
    const joinedLower = new Set(room.players.map((p) => p.nickname.trim().toLowerCase()));
    const unmatchedExpected = (room.expectedNames || []).filter(
      (name) => !joinedLower.has(name.trim().toLowerCase())
    );

    const items: Array<{ key: string; title: string; subtitle: string; isNamed: boolean }> = [];
    for (let i = 0; i < unmatchedExpected.length; i++) {
      items.push({
        key: `expected-${unmatchedExpected[i].toLowerCase()}`,
        title: `${unmatchedExpected[i]} — Not Joined`,
        subtitle: 'Waiting for this player to enter the room code',
        isNamed: true,
      });
    }

    const totalPendingCards = Math.max(remainingSpots, unmatchedExpected.length);
    for (let idx = unmatchedExpected.length; idx < totalPendingCards; idx++) {
      const slotNumber = joinedCount + idx + 1;
      items.push({
        key: `open-slot-${slotNumber}`,
        title: `Slot ${slotNumber} — Waiting to join...`,
        subtitle: 'Open spot for a friend with the room code',
        isNamed: false,
      });
    }

    return items;
  }, [room.players, room.expectedNames, joinedCount, remainingSpots]);

  const buildInviteMessage = () => {
    const url = `${window.location.origin}${window.location.pathname}?room=${room.code}`;
    return {
      url,
      text: `Join my AR Strike match!\nRoom Code: ${room.code}\n${url}`,
    };
  };

  const copyInviteForWhatsApp = async () => {
    const { text } = buildInviteMessage();
    try {
      await navigator.clipboard.writeText(text);
      setCopiedLabel('Room code & link copied for WhatsApp.');
      window.setTimeout(() => setCopiedLabel(null), 2400);
    } catch {
      setCopiedLabel(`Share code ${room.code}`);
      window.setTimeout(() => setCopiedLabel(null), 2400);
    }
  };

  const shareInvite = async () => {
    const { url } = buildInviteMessage();
    if (navigator.share) {
      try {
        await navigator.share({
          title: 'Join my AR Strike match',
          text: `Join room ${room.code} on AR Strike!`,
          url,
        });
        return;
      } catch {
        // User cancelled or unsupported
      }
    }
    await copyInviteForWhatsApp();
  };

  const saveExpectedNames = (e: React.FormEvent) => {
    e.preventDefault();
    const parsed = expectedDraft
      .split(',')
      .map((s) => s.trim().slice(0, 18))
      .filter(Boolean);
    onUpdateConfig(undefined, parsed);
    setEditingExpected(false);
  };

  return (
    <div className="min-h-dvh bg-[#090B0E] text-[#F1F5F9] flex flex-col">
      {/* Top Bar */}
      <header className="sticky top-0 z-20 bg-[#090B0E]/90 backdrop-blur-md border-b border-white/8 safe-top">
        <div className="max-w-5xl mx-auto px-4 sm:px-6 h-14 flex items-center justify-between gap-3">
          <button
            type="button"
            onClick={onLeave}
            className="min-h-[44px] px-2 -ml-2 flex items-center gap-1.5 text-sm font-medium text-slate-300 hover:text-white transition-colors cursor-pointer whitespace-nowrap"
          >
            <ArrowLeft className="w-4 h-4" />
            <span>Leave</span>
          </button>

          <span className="flex items-center gap-2 text-xs font-medium text-slate-400 tabular-nums whitespace-nowrap">
            <span>
              Joined: {joinedCount} / {targetPlayers}
            </span>
            <span aria-hidden="true">·</span>
            <span className={`inline-flex items-center gap-1 ${mySignal.colorClass}`}>
              <Wifi className="w-3.5 h-3.5" />
              {latencyMs !== null ? `${latencyMs}ms` : mySignal.label}
            </span>
          </span>

          <button
            type="button"
            onClick={onToggleMute}
            aria-label={muted ? 'Unmute sound effects' : 'Mute sound effects'}
            className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-lg hover:bg-white/8 text-slate-300 transition-colors cursor-pointer"
          >
            {muted ? <VolumeX className="w-5 h-5" /> : <Volume2 className="w-5 h-5" />}
          </button>
        </div>
      </header>

      <main className="flex-1 max-w-5xl w-full mx-auto px-4 sm:px-6 py-6 pb-32 lg:pb-10">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
          {/* Left: Room code, share invite, target color */}
          <div className="lg:col-span-5 space-y-6">
            <div className="rounded-2xl bg-[#11151B] border border-white/10 p-5 sm:p-6 space-y-4">
              <div className="space-y-3">
                <div className="flex items-baseline justify-between gap-2">
                  <p className="text-xs font-medium text-slate-400">Room code</p>
                  <span className="text-xs text-slate-400 tabular-nums">
                    {readyCount}/{joinedCount} ready
                  </span>
                </div>

                <div className="flex items-center justify-between gap-4">
                  <span
                    className="text-5xl font-bold tracking-[0.22em] text-amber-400 tabular-nums"
                    style={{ fontFamily: 'var(--font-mono)' }}
                  >
                    {room.code}
                  </span>
                  <button
                    type="button"
                    onClick={shareInvite}
                    aria-label="Share room link"
                    className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl bg-white/6 hover:bg-white/12 text-slate-200 transition-colors cursor-pointer shrink-0"
                  >
                    <Share2 className="w-4 h-4" />
                  </button>
                </div>

                <button
                  type="button"
                  onClick={copyInviteForWhatsApp}
                  className="w-full h-12 rounded-xl bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/35 text-emerald-300 text-sm font-bold flex items-center justify-center gap-2 transition-colors cursor-pointer active:scale-[0.98]"
                >
                  {copiedLabel ? (
                    <>
                      <Check className="w-4 h-4" />
                      <span>Copied for WhatsApp!</span>
                    </>
                  ) : (
                    <>
                      <Copy className="w-4 h-4" />
                      <span>Copy Room Code &amp; Link</span>
                    </>
                  )}
                </button>
                {copiedLabel && (
                  <p className="text-xs text-emerald-400 text-center">{copiedLabel}</p>
                )}
              </div>

              {/* Room Capacity Controls (Host can adjust live) */}
              <div className="pt-4 border-t border-white/8 space-y-3">
                <div className="grid grid-cols-2 gap-3 tabular-nums">
                  <div className="rounded-xl bg-[#090B0E] px-3.5 py-2.5 border border-white/8">
                    <p className="text-[11px] text-slate-400">Joined</p>
                    <p
                      className="text-2xl font-bold text-white leading-tight"
                      style={{ fontFamily: 'var(--font-display)' }}
                    >
                      {joinedCount} / {targetPlayers}
                    </p>
                  </div>
                  <div className="rounded-xl bg-[#090B0E] px-3.5 py-2.5 border border-white/8">
                    <p className="text-[11px] text-slate-400">Remaining Spots</p>
                    <p
                      className={`text-2xl font-bold leading-tight ${
                        remainingSpots > 0 ? 'text-amber-400' : 'text-emerald-400'
                      }`}
                      style={{ fontFamily: 'var(--font-display)' }}
                    >
                      {remainingSpots}
                    </p>
                  </div>
                </div>

                {isHost && (
                  <div className="flex items-center justify-between gap-3 pt-1">
                    <span className="text-xs font-medium text-slate-400">Target players</span>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        aria-label="Decrease target players"
                        disabled={targetPlayers <= Math.max(2, joinedCount)}
                        onClick={() => onUpdateConfig(targetPlayers - 1, undefined)}
                        className="min-h-[38px] min-w-[38px] rounded-lg bg-[#090B0E] border border-white/12 flex items-center justify-center text-slate-200 disabled:opacity-40 cursor-pointer"
                      >
                        <Minus className="w-4 h-4" />
                      </button>
                      <span className="w-8 text-center text-sm font-bold text-white tabular-nums">
                        {targetPlayers}
                      </span>
                      <button
                        type="button"
                        aria-label="Increase target players"
                        disabled={targetPlayers >= 16}
                        onClick={() => onUpdateConfig(targetPlayers + 1, undefined)}
                        className="min-h-[38px] min-w-[38px] rounded-lg bg-[#090B0E] border border-white/12 flex items-center justify-center text-slate-200 disabled:opacity-40 cursor-pointer"
                      >
                        <Plus className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                )}
              </div>

              {isHost && (
                <div className="pt-4 border-t border-white/8 space-y-2">
                  <p className="text-xs font-medium text-slate-400">Match timer</p>
                  <div className="grid grid-cols-4 gap-1 p-1 rounded-xl bg-[#090B0E]">
                    {DURATION_OPTIONS.map((opt) => (
                      <button
                        key={opt.value}
                        type="button"
                        onClick={() => setDurationSec(opt.value)}
                        className={`h-10 rounded-lg text-xs font-semibold transition-colors cursor-pointer tabular-nums ${
                          durationSec === opt.value
                            ? 'bg-[#1D2430] text-amber-400'
                            : 'text-slate-400 hover:text-slate-200'
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>

            {/* Target Color Vest Selector */}
            {me && (
              <div className="rounded-2xl bg-[#11151B] border border-white/10 p-5 sm:p-6 space-y-3">
                <div className="flex items-baseline justify-between gap-2">
                  <h2 className="text-sm font-semibold text-white">Your target color</h2>
                  <span className="text-xs text-slate-400">
                    {TARGET_COLOR_MAP[me.targetColor].label}
                  </span>
                </div>
                <p className="text-xs text-slate-400 leading-relaxed">
                  Wear a shirt or hold a card matching this color so opponents&apos; cameras can
                  auto-detect you at center crosshair.
                </p>
                <div className="grid grid-cols-4 gap-2 pt-1">
                  {TARGET_COLORS.map((c) => {
                    const selected = me.targetColor === c.id;
                    return (
                      <button
                        key={c.id}
                        type="button"
                        onClick={() => onSelectColor(c.id)}
                        className={`h-12 rounded-xl flex items-center justify-center gap-2 text-xs font-medium transition-all cursor-pointer border ${
                          selected
                            ? 'border-white bg-white/10 text-white'
                            : 'border-white/8 bg-[#090B0E] text-slate-400 hover:text-slate-200'
                        }`}
                      >
                        <span
                          className="w-3.5 h-3.5 rounded-full shrink-0"
                          style={{ backgroundColor: c.hex }}
                          aria-hidden="true"
                        />
                        <span className="truncate">{c.label}</span>
                      </button>
                    );
                  })}
                </div>
                <div className="pt-2 flex items-center justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => setShowTagCard((v) => !v)}
                    className="text-xs font-semibold text-amber-400 hover:text-amber-300 cursor-pointer"
                  >
                    {showTagCard ? 'Hide Tag Badge' : 'Show Screen Tag Badge'}
                  </button>
                  <button
                    type="button"
                    onClick={onShareLocation}
                    className="inline-flex items-center gap-1 text-xs font-medium text-slate-300 hover:text-white cursor-pointer"
                  >
                    <MapPin className="w-3.5 h-3.5 text-sky-400" />
                    <span>{me.coords ? 'Update GPS range' : 'Share GPS range'}</span>
                  </button>
                </div>
                {showTagCard && (
                  <div
                    className="rounded-xl p-4 text-center border-2 border-white/80"
                    style={{ backgroundColor: TARGET_COLOR_MAP[me.targetColor].hex }}
                  >
                    <p
                      className="text-4xl font-extrabold tracking-[0.2em] text-[#090B0E]"
                      style={{ fontFamily: 'var(--font-mono)' }}
                    >
                      {room.code}
                    </p>
                    <p className="text-xs font-bold text-[#090B0E]/90 mt-1">
                      {me.nickname} · {TARGET_COLOR_MAP[me.targetColor].label.toUpperCase()}
                    </p>
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Right: Joined Players + Waiting / Not Joined Yet */}
          <div className="lg:col-span-7 space-y-6">
            {errorMessage && (
              <p
                role="alert"
                className="text-xs font-medium text-red-400 bg-red-500/10 border border-red-500/20 rounded-xl px-4 py-2.5"
              >
                {errorMessage}
              </p>
            )}

            {/* Joined Players */}
            <section className="space-y-3">
              <div className="flex items-baseline justify-between gap-2">
                <h2
                  className="text-2xl font-bold text-white"
                  style={{ fontFamily: 'var(--font-display)' }}
                >
                  Joined Players
                </h2>
                <span className="text-xs text-slate-400 tabular-nums">
                  {joinedCount} / {targetPlayers} joined
                </span>
              </div>

              <div className="rounded-2xl bg-[#11151B] border border-white/10 divide-y divide-white/8 overflow-hidden">
                {room.players.map((p) => {
                  const color = TARGET_COLOR_MAP[p.targetColor];
                  const isMe = p.id === playerId;
                  const sig = getSignalQuality(p.connected, p.latencyMs);
                  const distM = !isMe && me ? computeDistanceMeters(me.coords, p.coords) : null;
                  const distText = formatDistanceLabel(distM);
                  return (
                    <div
                      key={p.id}
                      className="flex items-center justify-between gap-3 px-4 sm:px-5 min-h-[68px]"
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <span
                          className="w-9 h-9 rounded-full shrink-0 flex items-center justify-center text-sm font-bold text-[#090B0E]"
                          style={{ backgroundColor: color.hex }}
                          aria-hidden="true"
                        >
                          {p.nickname.slice(0, 1).toUpperCase()}
                        </span>
                        <div className="min-w-0">
                          <div className="flex items-center gap-2">
                            <span className="text-sm font-semibold text-white truncate">
                              {p.nickname}
                            </span>
                            {isMe && <span className="text-xs text-slate-400">You</span>}
                          </div>
                          <div className="flex flex-wrap items-center gap-1.5 text-xs text-slate-400 tabular-nums">
                            <span className={p.isHost ? 'text-amber-400 font-medium' : 'text-slate-300'}>
                              {p.isHost ? 'Host' : 'Player'}
                            </span>
                            <span aria-hidden="true">·</span>
                            <span className={p.connected ? 'text-emerald-400' : 'text-red-400'}>
                              {p.connected ? 'Online' : 'Reconnecting'}
                            </span>
                            <span aria-hidden="true">·</span>
                            <span className={sig.colorClass}>
                              {sig.label}
                              {p.latencyMs !== null && p.connected ? ` ${p.latencyMs}ms` : ''}
                            </span>
                            {distText && (
                              <>
                                <span aria-hidden="true">·</span>
                                <span className="text-sky-300">{distText} GPS</span>
                              </>
                            )}
                          </div>
                        </div>
                      </div>

                      <div className="text-right shrink-0 tabular-nums">
                        <p className="text-xs font-bold text-white">{p.hp} HP</p>
                        <p
                          className={`text-[11px] font-medium ${
                            p.isReady || p.isHost ? 'text-emerald-400' : 'text-slate-500'
                          }`}
                        >
                          {p.isHost || p.isReady ? 'Ready' : 'Waiting'}
                        </p>
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>

            {/* Waiting / Not Joined Yet */}
            <section className="space-y-3">
              <div className="flex items-baseline justify-between gap-2">
                <h2
                  className="text-2xl font-bold text-white"
                  style={{ fontFamily: 'var(--font-display)' }}
                >
                  Waiting / Not Joined Yet
                </h2>
                <span className="text-xs text-amber-400 tabular-nums font-medium">
                  Remaining Spots: {remainingSpots}
                </span>
              </div>

              {isHost && (
                <div className="rounded-2xl bg-[#11151B] border border-white/10 p-4 space-y-2">
                  {editingExpected ? (
                    <form onSubmit={saveExpectedNames} className="space-y-2.5">
                      <label
                        htmlFor="lobby-expected-names"
                        className="block text-xs font-medium text-slate-300"
                      >
                        Expected names <span className="text-slate-500">(comma-separated)</span>
                      </label>
                      <div className="flex gap-2">
                        <input
                          id="lobby-expected-names"
                          type="text"
                          placeholder="e.g. Friend2, Friend3, Kabir"
                          value={expectedDraft}
                          onChange={(e) => setExpectedDraft(e.target.value)}
                          className="flex-1 h-11 rounded-xl bg-[#090B0E] border border-white/15 px-3.5 text-sm text-white placeholder:text-slate-500 focus:outline-none focus:border-amber-400"
                        />
                        <button
                          type="submit"
                          className="h-11 px-4 rounded-xl bg-amber-500 hover:bg-amber-400 text-[#090B0E] text-xs font-bold cursor-pointer shrink-0"
                        >
                          Save
                        </button>
                      </div>
                    </form>
                  ) : (
                    <div className="flex items-center justify-between gap-3">
                      <p className="text-xs text-slate-400 truncate">
                        {room.expectedNames.length > 0
                          ? `Expected: ${room.expectedNames.join(', ')}`
                          : 'Add expected friend names to track who has not joined yet.'}
                      </p>
                      <button
                        type="button"
                        onClick={() => setEditingExpected(true)}
                        className="text-xs font-semibold text-amber-400 hover:text-amber-300 shrink-0 cursor-pointer whitespace-nowrap"
                      >
                        {room.expectedNames.length > 0 ? 'Edit names' : 'Add names'}
                      </button>
                    </div>
                  )}
                </div>
              )}

              {pendingItems.length > 0 ? (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  {pendingItems.map((slot) => (
                    <div
                      key={slot.key}
                      className={`rounded-xl px-4 py-3.5 border border-dashed flex items-center gap-3 ${
                        slot.isNamed
                          ? 'bg-amber-500/6 border-amber-400/35'
                          : 'bg-[#11151B]/50 border-white/15'
                      }`}
                    >
                      <div
                        className={`w-9 h-9 rounded-full shrink-0 flex items-center justify-center ${
                          slot.isNamed
                            ? 'bg-amber-500/15 text-amber-400'
                            : 'bg-white/6 text-slate-400'
                        }`}
                      >
                        {slot.isNamed ? (
                          <Clock className="w-4 h-4" />
                        ) : (
                          <UserPlus className="w-4 h-4" />
                        )}
                      </div>
                      <div className="min-w-0">
                        <p
                          className={`text-sm font-semibold truncate ${
                            slot.isNamed ? 'text-amber-200' : 'text-slate-300'
                          }`}
                        >
                          {slot.title}
                        </p>
                        <p className="text-[11px] text-slate-500 truncate">{slot.subtitle}</p>
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="rounded-xl bg-emerald-500/10 border border-emerald-500/25 px-4 py-3 text-xs font-semibold text-emerald-300">
                  All {targetPlayers} spots are filled — ready to start!
                </div>
              )}
            </section>

            {joinedCount < 2 && (
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-1 text-xs text-slate-400">
                <span>Need at least 2 joined players to start the match.</span>
                <button
                  type="button"
                  onClick={onStartSolo}
                  className="text-amber-400 hover:text-amber-300 font-semibold whitespace-nowrap cursor-pointer text-left sm:text-right"
                >
                  Open Solo Test Mode instead →
                </button>
              </div>
            )}

            {/* Desktop inline Host / Ready actions */}
            <div className="hidden lg:flex items-center gap-3 pt-2">
              {isHost ? (
                <>
                  <button
                    type="button"
                    disabled={!canStart}
                    onClick={() => onStartMatch(durationSec)}
                    className="flex-1 h-12 rounded-xl bg-amber-500 hover:bg-amber-400 disabled:bg-white/10 disabled:text-slate-500 disabled:cursor-not-allowed text-[#090B0E] font-bold text-sm flex items-center justify-center gap-2 transition-colors cursor-pointer"
                  >
                    <Play className="w-4 h-4" />
                    <span>Start Match</span>
                  </button>
                  <button
                    type="button"
                    onClick={onResetHp}
                    className="h-12 px-5 rounded-xl bg-white/6 hover:bg-white/12 border border-white/10 text-slate-200 font-semibold text-sm flex items-center justify-center gap-2 transition-colors cursor-pointer whitespace-nowrap"
                  >
                    <RotateCcw className="w-4 h-4" />
                    <span>Reset HP</span>
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  onClick={onToggleReady}
                  className={`flex-1 h-12 rounded-xl font-bold text-sm transition-colors cursor-pointer ${
                    me?.isReady
                      ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/40'
                      : 'bg-amber-500 hover:bg-amber-400 text-[#090B0E]'
                  }`}
                >
                  {me?.isReady ? 'Ready — waiting for host' : 'Mark Ready'}
                </button>
              )}
            </div>
          </div>
        </div>
      </main>

      {/* Mobile sticky bottom action bar */}
      <div className="lg:hidden fixed bottom-0 left-0 right-0 z-20 p-4 safe-bottom bg-gradient-to-t from-[#090B0E] via-[#090B0E]/95 to-transparent">
        {isHost ? (
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={!canStart}
              onClick={() => onStartMatch(durationSec)}
              className="flex-1 h-12 rounded-xl bg-amber-500 hover:bg-amber-400 disabled:bg-white/10 disabled:text-slate-500 disabled:cursor-not-allowed text-[#090B0E] font-bold text-sm flex items-center justify-center gap-2 transition-colors cursor-pointer active:scale-[0.98]"
            >
              <Play className="w-4 h-4" />
              <span>Start Match</span>
            </button>
            <button
              type="button"
              onClick={onResetHp}
              aria-label="Reset HP"
              className="h-12 px-4 rounded-xl bg-white/8 hover:bg-white/15 border border-white/12 text-slate-200 font-semibold text-xs flex items-center justify-center gap-1.5 transition-colors cursor-pointer shrink-0"
            >
              <RotateCcw className="w-4 h-4" />
              <span>Reset HP</span>
            </button>
          </div>
        ) : (
          <button
            type="button"
            onClick={onToggleReady}
            className={`w-full h-12 rounded-xl font-bold text-sm transition-colors cursor-pointer active:scale-[0.98] ${
              me?.isReady
                ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/40'
                : 'bg-amber-500 hover:bg-amber-400 text-[#090B0E]'
            }`}
          >
            {me?.isReady ? 'Ready — waiting for host' : 'Mark Ready'}
          </button>
        )}
      </div>
    </div>
  );
}
