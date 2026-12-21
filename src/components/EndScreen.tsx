import { Eye, Home, RotateCcw, Skull, Trophy } from 'lucide-react';
import { type PlayerState, type RoomState, TARGET_COLOR_MAP } from '../../shared/gameTypes';

interface EliminatedOverlayProps {
  me: PlayerState;
  onSpectate: () => void;
  onLeave: () => void;
}

export function EliminatedOverlay({ me, onSpectate, onLeave }: EliminatedOverlayProps) {
  const accuracy = me.shotsFired > 0 ? Math.round((me.hitsLanded / me.shotsFired) * 100) : 0;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-5 bg-[#090B0E]/88 backdrop-blur-md">
      <div className="w-full max-w-md rounded-2xl bg-[#11151B] border border-red-500/30 p-6 sm:p-7 text-center space-y-6">
        <div className="space-y-2">
          <div className="w-14 h-14 mx-auto rounded-full bg-red-500/15 border border-red-500/30 flex items-center justify-center">
            <Skull className="w-7 h-7 text-red-400" />
          </div>
          <h2
            className="text-4xl font-extrabold text-red-400 tracking-tight"
            style={{ fontFamily: 'var(--font-display)' }}
          >
            You were eliminated
          </h2>
          <p className="text-sm text-slate-300">
            Eliminated by{' '}
            <span className="font-semibold text-white">{me.eliminatedBy ?? 'Opponent'}</span>
          </p>
        </div>

        <div className="grid grid-cols-3 gap-3 py-4 border-y border-white/10 tabular-nums">
          <div>
            <p className="text-2xl font-bold text-white" style={{ fontFamily: 'var(--font-display)' }}>
              {me.kills}
            </p>
            <p className="text-xs text-slate-400">Kills</p>
          </div>
          <div>
            <p className="text-2xl font-bold text-white" style={{ fontFamily: 'var(--font-display)' }}>
              {me.damageDealt}
            </p>
            <p className="text-xs text-slate-400">Damage</p>
          </div>
          <div>
            <p className="text-2xl font-bold text-white" style={{ fontFamily: 'var(--font-display)' }}>
              {accuracy}%
            </p>
            <p className="text-xs text-slate-400">Accuracy</p>
          </div>
        </div>

        <div className="space-y-2.5">
          <button
            type="button"
            onClick={onSpectate}
            className="w-full h-12 rounded-xl bg-amber-500 hover:bg-amber-400 text-[#090B0E] font-bold text-sm flex items-center justify-center gap-2 transition-colors cursor-pointer"
          >
            <Eye className="w-4 h-4" />
            <span>Spectate Match</span>
          </button>
          <button
            type="button"
            onClick={onLeave}
            className="w-full h-12 rounded-xl bg-white/6 hover:bg-white/12 text-slate-200 font-semibold text-sm flex items-center justify-center gap-2 transition-colors cursor-pointer"
          >
            <Home className="w-4 h-4" />
            <span>Return to Lobby</span>
          </button>
        </div>
      </div>
    </div>
  );
}

interface VictoryScreenProps {
  room: RoomState;
  playerId: string;
  isSolo?: boolean;
  onPlayAgain: () => void;
  onLeave: () => void;
}

export function VictoryScreen({
  room,
  playerId,
  isSolo = false,
  onPlayAgain,
  onLeave,
}: VictoryScreenProps) {
  const isWinner = room.winnerId === playerId;
  const sortedPlayers = [...room.players].sort((a, b) => {
    if (a.id === room.winnerId) return -1;
    if (b.id === room.winnerId) return 1;
    if (b.kills !== a.kills) return b.kills - a.kills;
    if (b.damageDealt !== a.damageDealt) return b.damageDealt - a.damageDealt;
    return b.hp + b.armor - (a.hp + a.armor);
  });

  return (
    <div className="min-h-dvh bg-[#090B0E] text-[#F1F5F9] flex flex-col">
      <main className="flex-1 max-w-3xl w-full mx-auto px-4 sm:px-6 py-8 pb-28 safe-top safe-bottom flex flex-col justify-center gap-6">
        {/* Banner */}
        <div className="text-center space-y-2">
          <div
            className={`w-16 h-16 mx-auto rounded-full flex items-center justify-center border ${
              isWinner
                ? 'bg-amber-500/15 border-amber-400/40 text-amber-400'
                : 'bg-white/5 border-white/15 text-slate-300'
            }`}
          >
            <Trophy className="w-8 h-8" />
          </div>
          <p className="text-xs font-semibold tracking-wider text-amber-400">
            {isSolo ? 'Range session complete' : isWinner ? 'Victory' : 'Match finished'}
          </p>
          <h1
            className="text-5xl sm:text-6xl font-extrabold tracking-tight text-white"
            style={{ fontFamily: 'var(--font-display)' }}
          >
            {isWinner ? 'Booyah!' : 'Match Over'}
          </h1>
          <p className="text-sm text-slate-300">
            Winner:{' '}
            <span className="font-semibold text-amber-400">
              {room.winnerName ?? 'No winner'}
            </span>
          </p>
        </div>

        {/* Leaderboard */}
        <div className="rounded-2xl bg-[#11151B] border border-white/10 overflow-hidden">
          <div className="grid grid-cols-12 px-4 py-3 text-xs font-medium text-slate-400 border-b border-white/8">
            <span className="col-span-6">Player</span>
            <span className="col-span-2 text-right">Kills</span>
            <span className="col-span-2 text-right">Dmg</span>
            <span className="col-span-2 text-right">Acc</span>
          </div>
          <div className="divide-y divide-white/8">
            {sortedPlayers.map((p, index) => {
              const acc = p.shotsFired > 0 ? Math.round((p.hitsLanded / p.shotsFired) * 100) : 0;
              const isMe = p.id === playerId;
              const isChamp = p.id === room.winnerId;
              return (
                <div
                  key={p.id}
                  className={`grid grid-cols-12 items-center px-4 min-h-[56px] text-sm tabular-nums ${
                    isMe ? 'bg-amber-500/8' : ''
                  }`}
                >
                  <div className="col-span-6 flex items-center gap-2.5 min-w-0 pr-2">
                    <span
                      className={`w-5 text-xs font-bold shrink-0 ${
                        isChamp ? 'text-amber-400' : 'text-slate-500'
                      }`}
                    >
                      #{index + 1}
                    </span>
                    <span
                      className="w-2.5 h-2.5 rounded-full shrink-0"
                      style={{ backgroundColor: TARGET_COLOR_MAP[p.targetColor].hex }}
                      aria-hidden="true"
                    />
                    <span className="font-semibold text-white truncate">
                      {p.nickname}
                      {isMe ? ' (You)' : ''}
                    </span>
                  </div>
                  <span className="col-span-2 text-right font-bold text-white">{p.kills}</span>
                  <span className="col-span-2 text-right text-slate-300">{p.damageDealt}</span>
                  <span className="col-span-2 text-right text-slate-400">{acc}%</span>
                </div>
              );
            })}
          </div>
        </div>

        {/* Actions */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2">
          <button
            type="button"
            onClick={onPlayAgain}
            className="h-12 rounded-xl bg-amber-500 hover:bg-amber-400 text-[#090B0E] font-bold text-sm flex items-center justify-center gap-2 transition-colors cursor-pointer"
          >
            <RotateCcw className="w-4 h-4" />
            <span>Play Again</span>
          </button>
          <button
            type="button"
            onClick={onLeave}
            className="h-12 rounded-xl bg-white/6 hover:bg-white/12 text-slate-100 font-semibold text-sm flex items-center justify-center gap-2 transition-colors cursor-pointer"
          >
            <Home className="w-4 h-4" />
            <span>Leave Room</span>
          </button>
        </div>
      </main>
    </div>
  );
}
