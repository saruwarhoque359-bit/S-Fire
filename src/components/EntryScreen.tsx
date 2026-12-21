import { Crosshair, Play, Plus, Users, Volume2, VolumeX } from 'lucide-react';
import { useState } from 'react';
import type { ConnectionStatus } from '../lib/socketClient';

const HERO_BACKDROP = '/src/assets/images/tactical_arena_backdrop_1797847208879.jpg';

interface EntryScreenProps {
  initialNickname: string;
  connectionStatus: ConnectionStatus;
  muted: boolean;
  errorMessage: string | null;
  onToggleMute: () => void;
  onCreateRoom: (nickname: string, targetPlayers: number, expectedNames: string[]) => void;
  onJoinRoom: (roomCode: string, nickname: string) => void;
  onStartSolo: (nickname: string) => void;
  onClearError: () => void;
}

export function EntryScreen({
  initialNickname,
  connectionStatus,
  muted,
  errorMessage,
  onToggleMute,
  onCreateRoom,
  onJoinRoom,
  onStartSolo,
  onClearError,
}: EntryScreenProps) {
  const [nickname, setNickname] = useState(initialNickname);
  const [targetPlayers, setTargetPlayers] = useState(4);
  const [expectedNamesInput, setExpectedNamesInput] = useState('');
  const [roomCode, setRoomCode] = useState(() => {
    if (typeof window === 'undefined') return '';
    const code = new URLSearchParams(window.location.search).get('room') ?? '';
    return code.replace(/\D/g, '').slice(0, 4);
  });
  const [activeTab, setActiveTab] = useState<'create' | 'join'>(() => {
    if (typeof window === 'undefined') return 'create';
    return new URLSearchParams(window.location.search).get('room') ? 'join' : 'create';
  });
  const [localError, setLocalError] = useState<string | null>(null);
  const [bgFailed, setBgFailed] = useState(false);

  const displayedError = localError || errorMessage;

  const ensureNickname = (): string | null => {
    const clean = nickname.trim().slice(0, 18);
    if (!clean) {
      setLocalError('Enter your nickname to play.');
      return null;
    }
    setLocalError(null);
    onClearError();
    return clean;
  };

  const handleCreate = (e: React.FormEvent) => {
    e.preventDefault();
    const clean = ensureNickname();
    if (!clean) return;
    const expectedNames = expectedNamesInput
      .split(',')
      .map((s) => s.trim().slice(0, 18))
      .filter(Boolean);
    onCreateRoom(clean, targetPlayers, expectedNames);
  };

  const handleJoin = (e: React.FormEvent) => {
    e.preventDefault();
    const clean = ensureNickname();
    if (!clean) return;
    const digits = roomCode.replace(/\D/g, '').slice(0, 4);
    if (digits.length !== 4) {
      setLocalError('Enter a 4-digit room code.');
      return;
    }
    onJoinRoom(digits, clean);
  };

  const handleSolo = () => {
    const clean = nickname.trim().slice(0, 18) || 'Player';
    setLocalError(null);
    onClearError();
    onStartSolo(clean);
  };

  const connLabel =
    connectionStatus === 'connected'
      ? 'Live'
      : connectionStatus === 'connecting'
        ? 'Connecting'
        : 'Offline';

  return (
    <div className="relative min-h-dvh w-full overflow-x-hidden bg-[#090B0E] text-[#F1F5F9] flex flex-col">
      {/* Arena backdrop */}
      <div className="pointer-events-none fixed inset-0 z-0">
        {!bgFailed ? (
          <img
            src={HERO_BACKDROP}
            alt="Outdoor tactical arena at dusk"
            referrerPolicy="no-referrer"
            onError={() => setBgFailed(true)}
            className="h-full w-full object-cover object-center opacity-50"
          />
        ) : (
          <div className="h-full w-full bg-gradient-to-br from-[#11151B] via-[#090B0E] to-[#1A1610]" />
        )}
        <div className="absolute inset-0 bg-gradient-to-b from-[#090B0E]/85 via-[#090B0E]/65 to-[#090B0E]/95" />
      </div>

      {/* Minimal Header */}
      <header className="relative z-10 flex items-center justify-between gap-4 px-5 py-4 safe-top max-w-6xl w-full mx-auto">
        <div className="flex items-center gap-2.5 min-w-0">
          <Crosshair className="w-5 h-5 text-amber-400 shrink-0" />
          <span
            className="text-2xl font-extrabold tracking-tight text-white whitespace-nowrap shrink-0"
            style={{ fontFamily: 'var(--font-display)' }}
          >
            AR Strike
          </span>
        </div>

        <div className="flex items-center gap-4 shrink-0">
          <span className="flex items-center gap-1.5 text-xs font-medium text-slate-300 tabular-nums whitespace-nowrap">
            <span
              className={`w-1.5 h-1.5 rounded-full ${
                connectionStatus === 'connected'
                  ? 'bg-emerald-400'
                  : connectionStatus === 'connecting'
                    ? 'bg-amber-400 animate-pulse'
                    : 'bg-red-400'
              }`}
              aria-hidden="true"
            />
            {connLabel}
          </span>
          <button
            type="button"
            onClick={onToggleMute}
            aria-label={muted ? 'Unmute sound effects' : 'Mute sound effects'}
            className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-lg bg-white/5 hover:bg-white/10 text-slate-200 transition-colors cursor-pointer"
          >
            {muted ? <VolumeX className="w-5 h-5" /> : <Volume2 className="w-5 h-5" />}
          </button>
        </div>
      </header>

      {/* Main Content */}
      <main className="relative z-10 flex-1 flex items-center justify-center px-5 pb-10 pt-2 safe-bottom">
        <div className="w-full max-w-5xl grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-12 items-center">
          {/* Left Hero Column */}
          <div className="lg:col-span-6 space-y-4 text-left">
            <p className="text-xs font-semibold tracking-wider text-amber-400">
              Real-life AR camera laser tag
            </p>
            <h1
              className="text-4xl sm:text-5xl lg:text-6xl font-extrabold leading-[0.98] text-white"
              style={{ fontFamily: 'var(--font-display)', textWrap: 'balance' }}
            >
              Aim with your camera. Eliminate your squad.
            </h1>
            <p className="text-sm sm:text-base text-slate-300 max-w-md leading-relaxed">
              Gather 2 to 16 players with a 4-digit room code. Every hit, armor break, vibration
              alert, and elimination syncs instantly across every phone.
            </p>

            {/* Clean unboxed metadata strip */}
            <div className="pt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-400 tabular-nums">
              <span>2–16 players</span>
              <span aria-hidden="true">·</span>
              <span>100 HP + 50 shield</span>
              <span aria-hidden="true">·</span>
              <span>Color &amp; lock-on targeting</span>
            </div>
          </div>

          {/* Right Action Panel */}
          <div className="lg:col-span-6 w-full max-w-md lg:max-w-none mx-auto">
            <div className="rounded-2xl bg-[#11151B]/90 backdrop-blur-md border border-white/10 p-5 sm:p-6 space-y-5 shadow-2xl shadow-black/40">
              {/* Nickname */}
              <div className="space-y-1.5">
                <label htmlFor="nickname-input" className="block text-xs font-medium text-slate-300">
                  Your nickname
                </label>
                <input
                  id="nickname-input"
                  type="text"
                  maxLength={18}
                  autoComplete="nickname"
                  placeholder="Enter nickname (e.g. Rohan)"
                  value={nickname}
                  onChange={(e) => {
                    setNickname(e.target.value);
                    if (localError) setLocalError(null);
                  }}
                  className="w-full h-12 rounded-xl bg-[#090B0E] border border-white/12 px-4 text-base text-white placeholder:text-slate-500 focus:outline-none focus:border-amber-400 transition-colors"
                />
              </div>

              {/* Segmented Create / Join Control */}
              <div className="grid grid-cols-2 gap-1 p-1 rounded-xl bg-[#090B0E] border border-white/8">
                <button
                  type="button"
                  onClick={() => {
                    setActiveTab('create');
                    setLocalError(null);
                    onClearError();
                  }}
                  className={`h-11 rounded-lg text-sm font-semibold transition-colors whitespace-nowrap cursor-pointer ${
                    activeTab === 'create'
                      ? 'bg-[#1D2430] text-white'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  Create Room
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setActiveTab('join');
                    setLocalError(null);
                    onClearError();
                  }}
                  className={`h-11 rounded-lg text-sm font-semibold transition-colors whitespace-nowrap cursor-pointer ${
                    activeTab === 'join'
                      ? 'bg-[#1D2430] text-white'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  Join Room
                </button>
              </div>

              {displayedError && (
                <p
                  role="alert"
                  className="text-xs font-medium text-red-400 bg-red-500/10 border border-red-500/20 rounded-lg px-3 py-2"
                >
                  {displayedError}
                </p>
              )}

              {activeTab === 'create' ? (
                <form onSubmit={handleCreate} className="space-y-3.5">
                  <div className="space-y-2">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-medium text-slate-300">Target players</span>
                      <span className="text-amber-400 font-semibold tabular-nums">
                        {targetPlayers} players
                      </span>
                    </div>
                    <div className="grid grid-cols-5 sm:grid-cols-9 gap-1.5">
                      {[2, 3, 4, 5, 6, 7, 8, 9, 10].map((num) => (
                        <button
                          key={num}
                          type="button"
                          onClick={() => setTargetPlayers(num)}
                          className={`h-10 rounded-lg text-xs font-bold tabular-nums transition-colors cursor-pointer border ${
                            targetPlayers === num
                              ? 'bg-amber-500 text-[#090B0E] border-amber-400'
                              : 'bg-[#090B0E] text-slate-300 border-white/10 hover:border-white/25'
                          }`}
                        >
                          {num}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="space-y-1.5">
                    <label
                      htmlFor="expected-names-input"
                      className="block text-xs font-medium text-slate-300"
                    >
                      Expected names <span className="text-slate-500">(optional, comma-separated)</span>
                    </label>
                    <input
                      id="expected-names-input"
                      type="text"
                      placeholder="e.g. Aman, Priya, Kabir"
                      value={expectedNamesInput}
                      onChange={(e) => setExpectedNamesInput(e.target.value)}
                      className="w-full h-11 rounded-xl bg-[#090B0E] border border-white/12 px-3.5 text-sm text-white placeholder:text-slate-500 focus:outline-none focus:border-amber-400 transition-colors"
                    />
                  </div>

                  <button
                    type="submit"
                    className="w-full h-12 rounded-xl bg-amber-500 hover:bg-amber-400 active:scale-[0.98] text-[#090B0E] font-bold text-sm flex items-center justify-center gap-2 transition-all cursor-pointer"
                  >
                    <Plus className="w-4 h-4 stroke-[2.5]" />
                    <span>Create Room</span>
                  </button>
                </form>
              ) : (
                <form onSubmit={handleJoin} className="space-y-3">
                  <div className="space-y-1.5">
                    <label
                      htmlFor="room-code-input"
                      className="block text-xs font-medium text-slate-300"
                    >
                      4-digit room code
                    </label>
                    <input
                      id="room-code-input"
                      type="text"
                      inputMode="numeric"
                      pattern="[0-9]*"
                      maxLength={4}
                      placeholder="4821"
                      value={roomCode}
                      onChange={(e) => {
                        setRoomCode(e.target.value.replace(/\D/g, '').slice(0, 4));
                        if (localError) setLocalError(null);
                      }}
                      className="w-full h-12 rounded-xl bg-[#090B0E] border border-white/12 px-4 text-center text-2xl font-bold tracking-[0.4em] text-white placeholder:text-slate-600 focus:outline-none focus:border-amber-400 tabular-nums transition-colors"
                      style={{ fontFamily: 'var(--font-mono)' }}
                    />
                  </div>
                  <button
                    type="submit"
                    className="w-full h-12 rounded-xl bg-amber-500 hover:bg-amber-400 active:scale-[0.98] text-[#090B0E] font-bold text-sm flex items-center justify-center gap-2 transition-all cursor-pointer"
                  >
                    <Users className="w-4 h-4 stroke-[2.5]" />
                    <span>Join Room</span>
                  </button>
                </form>
              )}

              <div className="pt-3 border-t border-white/10">
                <button
                  type="button"
                  onClick={handleSolo}
                  className="w-full h-12 rounded-xl bg-white/5 hover:bg-white/10 active:scale-[0.98] border border-white/10 text-slate-100 font-semibold text-sm flex items-center justify-center gap-2 transition-all cursor-pointer"
                >
                  <Play className="w-4 h-4 text-amber-400" />
                  <span>Solo Test Mode</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      </main>
    </div>
  );
}
