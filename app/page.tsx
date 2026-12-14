'use client';

import { useState, useEffect, useCallback } from 'react';
import { supabase } from '@/lib/supabase';
import AdminPanel from '@/components/AdminPanel';
import Nimrod3DBoard from '@/components/Nimrod3DBoard';

interface UserInfo {
  id: string;
  username: string;
  is_admin: boolean;
}

interface QuickAccount {
  username: string;
  pin?: string;
}

interface SafeQuestion {
  clue: string;
  length: number;
}

interface ActivePreset {
  id: string;
  name: string;
  mode: 'EDE' | 'NIMROD';
  time_limit_sec: number;
  max_attempts: number;
  hint_cost: number;
  questions: SafeQuestion[];
}

interface GameSession {
  id: string;
  score: number;
  board_position: number;
  current_question_idx: number;
  status: 'IN_PROGRESS' | 'FINISHED';
  time_remaining_sec: number;
}

interface FormattedLog {
  question_idx: number;
  guessed_word: string;
  colors: string[];
  is_correct: boolean;
}

interface StandingRow {
  username: string;
  score: number;
  board_position: number;
  status: string;
  time_remaining_sec: number;
}

const QUICK_ACCOUNTS_KEY = 'wordle_arena_quick_accounts_v1';

export default function WordleArenaPage() {
  const [user, setUser] = useState<UserInfo | null>(null);
  const [authTab, setAuthTab] = useState<'LOGIN' | 'REGISTER'>('LOGIN');
  const [username, setUsername] = useState('');
  const [pin, setPin] = useState('');
  const [rememberForQuick, setRememberForQuick] = useState(true);
  const [quickAccounts, setQuickAccounts] = useState<QuickAccount[]>([]);

  const [mode, setMode] = useState<'EDE' | 'NIMROD' | null>(null);
  const [showAdmin, setShowAdmin] = useState(false);

  const [preset, setPreset] = useState<ActivePreset | null>(null);
  const [session, setSession] = useState<GameSession | null>(null);
  const [logs, setLogs] = useState<FormattedLog[]>([]);
  const [currentGuess, setCurrentGuess] = useState('');
  const [unlockedHint, setUnlockedHint] = useState<string | null>(null);
  const [elapsedSec, setElapsedSec] = useState(0);
  const [leaderboard, setLeaderboard] = useState<StandingRow[]>([]);
  const [statusMsg, setStatusMsg] = useState('');

  useEffect(() => {
    try {
      const raw = localStorage.getItem(QUICK_ACCOUNTS_KEY);
      if (raw) {
        setQuickAccounts(JSON.parse(raw));
      }
    } catch {
      // figyelmen kívül hagyjuk, ha tiltott a storage
    }
  }, []);

  const saveQuickAccount = (uname: string, pinValue: string, storePin: boolean) => {
    try {
      const filtered = quickAccounts.filter((a) => a.username.toLowerCase() !== uname.toLowerCase());
      const next: QuickAccount[] = [{ username: uname, pin: storePin ? pinValue : undefined }, ...filtered].slice(0, 6);
      setQuickAccounts(next);
      localStorage.setItem(QUICK_ACCOUNTS_KEY, JSON.stringify(next));
    } catch {
      // semmi
    }
  };

  const handleAuthSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const res = await fetch('/api/game', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: authTab,
        username,
        pin,
      }),
    });
    const data = await res.json();
    if (data.error) return alert(data.error);
    saveQuickAccount(data.user.username, pin, rememberForQuick);
    setUser(data.user);
  };

  const handleQuickLogin = async (acc: QuickAccount) => {
    setAuthTab('LOGIN');
    setUsername(acc.username);
    if (acc.pin) {
      setPin(acc.pin);
      const res = await fetch('/api/game', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'LOGIN', username: acc.username, pin: acc.pin }),
      });
      const data = await res.json();
      if (data.error) return alert(data.error);
      setUser(data.user);
    } else {
      setPin('');
    }
  };

  const fetchLiveStandings = useCallback(async (presetId: string) => {
    const { data } = await supabase
      .from('game_sessions')
      .select('score, board_position, status, time_remaining_sec, users(username)')
      .eq('preset_id', presetId)
      .order('score', { ascending: false });

    if (data) {
      setLeaderboard(
        data.map((d: Record<string, unknown>) => {
          const u = d.users as { username?: string } | null;
          return {
            username: u?.username || 'Játékos',
            score: Number(d.score || 0),
            board_position: Number(d.board_position || 0),
            status: String(d.status || 'IN_PROGRESS'),
            time_remaining_sec: Number(d.time_remaining_sec || 0),
          };
        })
      );
    }
  }, []);

  const syncTimeRemaining = useCallback(
    async (sess: GameSession | null, pr: ActivePreset | null, currentElapsed: number, useBeacon = false) => {
      if (!sess || !pr || pr.mode !== 'EDE' || sess.status === 'FINISHED') return;
      const limit = Number(pr.time_limit_sec || 0);
      if (limit <= 0) return;
      const rem = Math.max(0, limit - currentElapsed);
      const payload = JSON.stringify({
        action: 'SYNC_TIME',
        sessionId: sess.id,
        timeRemainingSec: rem,
      });

      if (useBeacon && typeof navigator !== 'undefined' && typeof navigator.sendBeacon === 'function') {
        try {
          const blob = new Blob([payload], { type: 'application/json' });
          navigator.sendBeacon('/api/game', blob);
          return;
        } catch {
          // fallback fetch alább
        }
      }

      try {
        const res = await fetch('/api/game', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: payload,
        });
        const data = await res.json();
        if (data?.session) {
          setSession(data.session);
        }
      } catch {
        // hálózati hiba esetén sem akad meg a kilépés
      }
    },
    []
  );

  const startMode = async (selectedMode: 'EDE' | 'NIMROD') => {
    if (!user) return;
    setMode(selectedMode);
    setUnlockedHint(null);
    setStatusMsg('');
    const res = await fetch('/api/game', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'GET_STATE', mode: selectedMode, userId: user.id }),
    });
    const data = await res.json();
    if (data.error) {
      alert(data.error);
      setMode(null);
      return;
    }

    const limit = Number(data.preset?.time_limit_sec || 0);
    const savedRemaining =
      typeof data.session?.time_remaining_sec === 'number'
        ? Math.max(0, Math.min(limit, Number(data.session.time_remaining_sec)))
        : limit;
    const restoredElapsed = selectedMode === 'EDE' && limit > 0 ? Math.max(0, limit - savedRemaining) : 0;

    setPreset(data.preset);
    setSession(data.session);
    setLogs(data.logs || []);
    setElapsedSec(restoredElapsed);
    fetchLiveStandings(data.preset.id);
  };

  const handleLeaveRound = async () => {
    await syncTimeRemaining(session, preset, elapsedSec, false);
    setMode(null);
  };

  useEffect(() => {
    const onPageHide = () => {
      syncTimeRemaining(session, preset, elapsedSec, true);
    };
    window.addEventListener('pagehide', onPageHide);
    return () => window.removeEventListener('pagehide', onPageHide);
  }, [session, preset, elapsedSec, syncTimeRemaining]);

  useEffect(() => {
    if (!preset) return;
    const channel = supabase
      .channel('live-arena')
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'game_sessions', filter: `preset_id=eq.${preset.id}` },
        () => fetchLiveStandings(preset.id)
      )
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  }, [preset, fetchLiveStandings]);

  useEffect(() => {
    if (!preset || !session || session.status === 'FINISHED') return;
    const timer = setInterval(() => {
      setElapsedSec((prev) => {
        const next = prev + 1;
        if (preset.mode === 'EDE' && next >= preset.time_limit_sec) {
          clearInterval(timer);
          fetch('/api/game', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ action: 'TIMEOUT', sessionId: session.id }),
          })
            .then((r) => r.json())
            .then((d) => {
              if (d?.session) setSession(d.session);
            });
        }
        return next;
      });
    }, 1000);
    return () => clearInterval(timer);
  }, [preset, session]);

  const submitGuess = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!currentGuess.trim() || !session) return;
    const res = await fetch('/api/game', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'GUESS',
        sessionId: session.id,
        guess: currentGuess,
        elapsedSec,
      }),
    });
    const data = await res.json();
    if (data.error) return alert(data.error);

    setLogs([
      ...logs,
      {
        question_idx: Number(session.current_question_idx ?? 0),
        guessed_word: currentGuess.toUpperCase(),
        colors: data.colors,
        is_correct: data.isCorrect,
      },
    ]);
    setCurrentGuess('');
    setSession(data.session);

    if (data.isCorrect) {
      setUnlockedHint(null);
      setStatusMsg('Helyes megfejtés! Következő kérdés...');
    } else if (data.outOfAttempts) {
      setUnlockedHint(null);
      setStatusMsg(`Elfogyott a tipp! A megoldás ez volt: ${data.revealedWord}`);
    }
  };

  const buyHint = async () => {
    if (!session) return;
    const res = await fetch('/api/game', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'BUY_HINT', sessionId: session.id }),
    });
    const data = await res.json();
    if (data.error) return alert(data.error);
    setUnlockedHint(data.hint);
    setSession(data.session);
  };

  if (!user) {
    return (
      <main className="min-h-screen bg-slate-950 text-white flex items-center justify-center p-4">
        <div className="bg-slate-900 p-8 rounded-2xl border border-slate-800 max-w-md w-full space-y-5 shadow-2xl">
          <h1 className="text-3xl font-extrabold text-center bg-gradient-to-r from-emerald-400 to-blue-500 bg-clip-text text-transparent">
            WORDLE ARÉNA
          </h1>

          <div className="grid grid-cols-2 gap-2 bg-slate-800 p-1 rounded-xl">
            <button
              type="button"
              onClick={() => setAuthTab('LOGIN')}
              className={`py-2 rounded-lg text-sm font-bold transition ${
                authTab === 'LOGIN' ? 'bg-blue-600 text-white' : 'text-slate-400 hover:text-white'
              }`}
            >
              Bejelentkezés
            </button>
            <button
              type="button"
              onClick={() => setAuthTab('REGISTER')}
              className={`py-2 rounded-lg text-sm font-bold transition ${
                authTab === 'REGISTER' ? 'bg-emerald-600 text-white' : 'text-slate-400 hover:text-white'
              }`}
            >
              Fiók létrehozása
            </button>
          </div>

          {quickAccounts.length > 0 && authTab === 'LOGIN' && (
            <div className="space-y-2">
              <div className="text-xs text-slate-400">Gyors bejelentkezés ezen az eszközön:</div>
              <div className="flex flex-wrap gap-2">
                {quickAccounts.map((acc) => (
                  <button
                    key={acc.username}
                    type="button"
                    onClick={() => handleQuickLogin(acc)}
                    className="bg-slate-800 hover:bg-slate-700 border border-slate-700 px-3 py-1.5 rounded-lg text-xs font-semibold text-blue-300"
                  >
                    {acc.username} {acc.pin ? '⚡' : '🔑'}
                  </button>
                ))}
              </div>
            </div>
          )}

          <form onSubmit={handleAuthSubmit} className="space-y-4">
            <input
              required
              placeholder="Játékosnév"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              className="w-full bg-slate-800 border border-slate-700 rounded-lg p-3"
            />
            <input
              required
              type="password"
              maxLength={6}
              placeholder="PIN kód (4-6 számjegy)"
              value={pin}
              onChange={(e) => setPin(e.target.value)}
              className="w-full bg-slate-800 border border-slate-700 rounded-lg p-3"
            />

            <label className="flex items-center gap-2 text-xs text-slate-400 cursor-pointer">
              <input
                type="checkbox"
                checked={rememberForQuick}
                onChange={(e) => setRememberForQuick(e.target.checked)}
                className="w-4 h-4"
              />
              Eszközön megjegyzés a gyors belépéshez
            </label>

            <button
              className={`w-full py-3 rounded-lg font-bold transition ${
                authTab === 'LOGIN' ? 'bg-blue-600 hover:bg-blue-500' : 'bg-emerald-600 hover:bg-emerald-500'
              }`}
            >
              {authTab === 'LOGIN' ? 'Belépés a játékba' : 'Játékos fiók létrehozása'}
            </button>
          </form>
        </div>
      </main>
    );
  }

  if (showAdmin && user.is_admin) {
    return (
      <main className="min-h-screen bg-slate-950 p-6">
        <AdminPanel onBack={() => setShowAdmin(false)} currentUserId={user.id} />
      </main>
    );
  }

  if (!mode || !preset || !session) {
    return (
      <main className="min-h-screen bg-slate-950 text-white flex flex-col items-center justify-center p-6 space-y-8">
        <div className="text-center space-y-2">
          <h2 className="text-3xl font-bold">Üdv, {user.username}!</h2>
          <p className="text-slate-400">Válaszd ki, melyik játékrészlegben indulsz:</p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-6 max-w-3xl w-full">
          <button
            onClick={() => startMode('EDE')}
            className="bg-slate-900 hover:bg-slate-800 border-2 border-blue-500/40 hover:border-blue-500 p-8 rounded-2xl text-left space-y-3 transition shadow-xl"
          >
            <h3 className="text-2xl font-bold text-blue-400">EDE Részleg</h3>
            <p className="text-sm text-slate-300">
              Időre menő Wordle kihívás! A maradék időd a végén bónuszpontokká alakul, és felkerülsz az élő ranglistára.
            </p>
          </button>

          <button
            onClick={() => startMode('NIMROD')}
            className="bg-slate-900 hover:bg-slate-800 border-2 border-emerald-500/40 hover:border-emerald-500 p-8 rounded-2xl text-left space-y-3 transition shadow-xl"
          >
            <h3 className="text-2xl font-bold text-emerald-400">NIMRÓD Részleg</h3>
            <p className="text-sm text-slate-300">
              3D Activity társasjáték-pálya! Minden jó szóval előre lépsz a 3D pályán, a hint viszont mezőbe és energiába kerül.
            </p>
          </button>
        </div>

        <div className="flex gap-4 items-center">
          {user.is_admin && (
            <button
              onClick={() => setShowAdmin(true)}
              className="bg-amber-500/20 text-amber-300 border border-amber-500/50 px-6 py-2.5 rounded-xl font-semibold hover:bg-amber-500/30"
            >
              Admin Konzol Megnyitása
            </button>
          )}
          <button
            onClick={() => {
              setUser(null);
              setMode(null);
              setPreset(null);
              setSession(null);
            }}
            className="bg-slate-800 hover:bg-slate-700 text-slate-300 px-5 py-2.5 rounded-xl text-sm"
          >
            Kijelentkezés
          </button>
        </div>
      </main>
    );
  }

  const qIdx = Number(session.current_question_idx ?? 0);
  const currentQ = preset.questions[qIdx];
  const currentLogs = logs.filter((l) => l.question_idx === qIdx);
  const remainingTime = Math.max(0, preset.time_limit_sec - elapsedSec);

  return (
    <main className="min-h-screen bg-slate-950 text-white p-4 md:p-8">
      <div className="max-w-5xl mx-auto space-y-6">
        <div className="flex flex-wrap justify-between items-center bg-slate-900 p-4 rounded-xl border border-slate-800 gap-4">
          <div>
            <span className="text-xs uppercase tracking-wider text-slate-400">
              {preset.mode} MÓD • {preset.name}
            </span>
            <h2 className="text-xl font-bold">{user.username}</h2>
          </div>

          <div className="flex gap-6 items-center">
            {preset.mode === 'EDE' && (
              <div className="text-center">
                <div className="text-xs text-slate-400">Hátralévő idő</div>
                <div
                  className={`text-2xl font-mono font-bold ${
                    remainingTime < 30 ? 'text-red-400 animate-pulse' : 'text-blue-400'
                  }`}
                >
                  {Math.floor(remainingTime / 60)}:{String(remainingTime % 60).padStart(2, '0')}
                </div>
              </div>
            )}
            <div className="text-center">
              <div className="text-xs text-slate-400">{preset.mode === 'EDE' ? 'Pontszám' : 'Energia / Pont'}</div>
              <div className="text-2xl font-bold text-amber-400">{session.score}</div>
            </div>
            <button onClick={handleLeaveRound} className="bg-slate-800 hover:bg-slate-700 px-3 py-2 rounded-lg text-xs">
              Kilépés
            </button>
          </div>
        </div>

        {preset.mode === 'NIMROD' && (
          <Nimrod3DBoard players={leaderboard} totalTiles={preset.questions.length * 3} currentUsername={user.username} />
        )}

        {session.status !== 'FINISHED' && currentQ ? (
          <div className="bg-slate-900 p-6 rounded-2xl border border-slate-800 space-y-6">
            <div className="flex flex-wrap justify-between items-start gap-4">
              <div>
                <span className="text-xs bg-blue-500/20 text-blue-300 px-2.5 py-1 rounded-full">
                  Kérdés: {qIdx + 1} / {preset.questions.length} ({currentQ.length} betűs szó)
                </span>
                <h3 className="text-2xl font-bold mt-2">{currentQ.clue}</h3>
              </div>

              <button
                onClick={buyHint}
                disabled={!!unlockedHint}
                className="bg-amber-600 hover:bg-amber-500 disabled:opacity-40 px-4 py-2 rounded-lg text-sm font-bold"
              >
                Hint vásárlása ({preset.mode === 'EDE' ? `${preset.hint_cost} pont` : `${preset.hint_cost} energia + 1 mező`})
              </button>
            </div>

            {unlockedHint && (
              <div className="bg-amber-500/10 border border-amber-500/40 text-amber-200 p-3 rounded-lg text-sm">
                <b>Segítség:</b> {unlockedHint}
              </div>
            )}

            {statusMsg && <div className="text-sm text-emerald-400 font-semibold">{statusMsg}</div>}

            <div className="flex flex-col items-center space-y-2">
              {Array.from({ length: preset.max_attempts }).map((_, rowIdx) => {
                const attempt = currentLogs[rowIdx];
                return (
                  <div key={rowIdx} className="flex gap-2">
                    {Array.from({ length: currentQ.length }).map((__, colIdx) => {
                      const char = attempt ? attempt.guessed_word[colIdx] : '';
                      const color = attempt ? attempt.colors[colIdx] : 'empty';
                      const bgClass =
                        color === 'green'
                          ? 'bg-emerald-600 border-emerald-500'
                          : color === 'yellow'
                          ? 'bg-amber-500 border-amber-400 text-slate-950'
                          : color === 'gray'
                          ? 'bg-slate-700 border-slate-600'
                          : 'bg-slate-950 border-slate-800';

                      return (
                        <div
                          key={colIdx}
                          className={`w-12 h-12 md:w-14 md:h-14 border-2 rounded-lg flex items-center justify-center text-2xl font-extrabold uppercase ${bgClass}`}
                        >
                          {char}
                        </div>
                      );
                    })}
                  </div>
                );
              })}
            </div>

            <form onSubmit={submitGuess} className="flex justify-center gap-3 pt-2">
              <input
                maxLength={currentQ.length}
                value={currentGuess}
                onChange={(e) => setCurrentGuess(e.target.value.toUpperCase())}
                placeholder={`${currentQ.length} betűs szó...`}
                className="bg-slate-950 border-2 border-slate-700 focus:border-blue-500 rounded-xl px-4 py-3 text-xl font-mono uppercase tracking-widest text-center w-64"
              />
              <button className="bg-emerald-600 hover:bg-emerald-500 px-6 py-3 rounded-xl font-bold">
                Tippelés
              </button>
            </form>
          </div>
        ) : (
          <div className="bg-slate-900 p-6 rounded-2xl border border-slate-800 space-y-6">
            <div className="text-center space-y-2">
              <h3 className="text-3xl font-extrabold text-emerald-400">Gratulálunk, befejezted a kört!</h3>
              <p className="text-slate-300">
                Végső pontszámod: <b className="text-amber-400 text-xl">{session.score} pont</b>
              </p>
            </div>

            {preset.mode === 'EDE' && (
              <div className="space-y-3">
                <h4 className="text-lg font-bold text-blue-300">Élő Ranglista (Leaderboard)</h4>
                <div className="divide-y divide-slate-800 bg-slate-950 rounded-xl border border-slate-800">
                  {leaderboard.map((entry, idx) => (
                    <div key={idx} className="flex justify-between items-center p-3.5">
                      <div className="flex items-center gap-3">
                        <span className="font-bold text-slate-400 w-6">#{idx + 1}</span>
                        <span className={entry.username === user.username ? 'font-bold text-emerald-400' : 'text-white'}>
                          {entry.username}
                        </span>
                      </div>
                      <span className="font-mono font-bold text-amber-400">{entry.score} pt</span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </main>
  );
}
