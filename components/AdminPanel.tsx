'use client';

import { useState, useEffect, useCallback } from 'react';
import { supabase } from '@/lib/supabase';
import * as XLSX from 'xlsx';

interface QuestionItem {
  word: string;
  clue: string;
  hint: string;
}

interface GamePreset {
  id: string;
  name: string;
  mode: 'EDE' | 'NIMROD';
  time_limit_sec: number;
  max_attempts: number;
  hint_cost: number;
  time_bonus_multiplier: number;
  questions: QuestionItem[];
  is_active: boolean;
}

export default function AdminPanel({
  onBack,
  currentUserId,
}: {
  onBack: () => void;
  currentUserId?: string;
}) {
  void currentUserId;
  const [selectedMode, setSelectedMode] = useState<'EDE' | 'NIMROD'>('EDE');
  const [presets, setPresets] = useState<GamePreset[]>([]);
  const [name, setName] = useState('');
  const [timeLimit, setTimeLimit] = useState(300);
  const [maxAttempts, setMaxAttempts] = useState(6);
  const [hintCost, setHintCost] = useState(50);
  const [multiplier, setMultiplier] = useState(1.5);
  const [questions, setQuestions] = useState<QuestionItem[]>([
    { word: 'BOLYAI', clue: 'Híres marosvásárhelyi elméleti líceum', hint: '6 betű, B-vel kezdődik' },
  ]);

  const loadPresets = useCallback(async () => {
    const { data } = await supabase
      .from('game_presets')
      .select('*')
      .eq('mode', selectedMode)
      .order('created_at', { ascending: false });
    setPresets((data as GamePreset[]) || []);
  }, [selectedMode]);

  useEffect(() => {
    loadPresets();
  }, [loadPresets]);

  const addQuestion = () => {
    setQuestions([...questions, { word: '', clue: '', hint: '' }]);
  };

  const updateQuestion = (idx: number, field: keyof QuestionItem, value: string) => {
    const copy = [...questions];
    copy[idx] = { ...copy[idx], [field]: value };
    setQuestions(copy);
  };

  const savePreset = async (activateNow: boolean) => {
    if (!name.trim()) return alert('Adj nevet a körnek!');
    const cleanQ = questions
      .filter((q) => q.word.trim().length > 0)
      .map((q) => ({
        word: q.word.trim().toUpperCase(),
        clue: q.clue.trim(),
        hint: q.hint.trim(),
      }));

    if (cleanQ.length === 0) return alert('Legalább 1 érvényes szót adj meg!');

    if (activateNow) {
      await supabase.from('game_presets').update({ is_active: false }).eq('mode', selectedMode);
    }

    await supabase.from('game_presets').insert({
      name: name.trim(),
      mode: selectedMode,
      time_limit_sec: Number(timeLimit),
      max_attempts: Number(maxAttempts),
      hint_cost: Number(hintCost),
      time_bonus_multiplier: Number(multiplier),
      questions: cleanQ,
      is_active: activateNow,
    });

    alert('Kör sikeresen elmentve!');
    setName('');
    loadPresets();
  };

  const activateSavedPreset = async (presetId: string) => {
    await supabase.from('game_presets').update({ is_active: false }).eq('mode', selectedMode);
    await supabase.from('game_presets').update({ is_active: true }).eq('id', presetId);
    loadPresets();
    alert('Ez a kör mostantól aktív a játékosok számára!');
  };

  const loadIntoEditor = (p: GamePreset) => {
    setName(p.name + ' (Másolat)');
    setTimeLimit(p.time_limit_sec);
    setMaxAttempts(p.max_attempts);
    setHintCost(p.hint_cost);
    setMultiplier(p.time_bonus_multiplier);
    setQuestions(p.questions);
  };

  const exportToExcel = async () => {
    const { data: sessions } = await supabase
      .from('game_sessions')
      .select('*, users(username), game_presets(name, questions)')
      .order('score', { ascending: false });

    const { data: allLogs } = await supabase
      .from('guess_logs')
      .select('*')
      .order('created_at', { ascending: true });

    if (!sessions || sessions.length === 0) return alert('Még nincs exportálható játékadat!');

    const wb = XLSX.utils.book_new();

    const summaryRows = sessions.map((s: Record<string, unknown>, idx: number) => {
      const u = s.users as { username?: string } | null;
      const gp = s.game_presets as { name?: string } | null;
      return {
        Helyezés: idx + 1,
        Játékos: u?.username,
        Mód: s.mode,
        Kör_neve: gp?.name,
        Pontszám: s.score,
        Pálya_pozíció: s.board_position,
        Használt_Hintek: s.hints_used,
        Maradék_idő_mp: s.time_remaining_sec,
        Kezdés: new Date(String(s.started_at)).toLocaleString('hu-HU'),
        Befejezés: s.finished_at ? new Date(String(s.finished_at)).toLocaleString('hu-HU') : 'Folyamatban',
      };
    });
    const summarySheet = XLSX.utils.json_to_sheet(summaryRows);
    XLSX.utils.book_append_sheet(wb, summarySheet, 'Leaderboard_Osszesito');

    const userMap = new Map<string, Record<string, unknown>[]>();
    sessions.forEach((s: Record<string, unknown>) => {
      const u = s.users as { username?: string } | null;
      const gp = s.game_presets as { name?: string; questions?: QuestionItem[] } | null;
      const uname = u?.username || 'Ismeretlen';
      const userLogs = (allLogs || []).filter((l: Record<string, unknown>) => l.session_id === s.id);
      const questionsList = gp?.questions || [];

      const rows = userLogs.map((log: Record<string, unknown>) => {
        const qIdx = Number(log.question_idx);
        return {
          Kör: gp?.name,
          Mód: s.mode,
          Kérdés_sorszám: qIdx + 1,
          Kérdés_leírás: questionsList[qIdx]?.clue || '',
          Megfejtés: log.target_word,
          Beírt_tipp: log.guessed_word,
          Eltalálta: log.is_correct ? 'IGEN' : 'NEM',
          Eltelt_idő_mp: log.elapsed_sec,
          Pontos_időbélyeg: new Date(String(log.created_at)).toLocaleString('hu-HU'),
        };
      });

      if (rows.length === 0) {
        rows.push({
          Kör: gp?.name,
          Mód: s.mode,
          Kérdés_sorszám: 0,
          Kérdés_leírás: 'Nem adott le tippet',
          Megfejtés: '-',
          Beírt_tipp: '-',
          Eltalálta: '-',
          Eltelt_idő_mp: 0,
          Pontos_időbélyeg: new Date(String(s.started_at)).toLocaleString('hu-HU'),
        });
      }

      const prev = userMap.get(uname) || [];
      userMap.set(uname, [...prev, ...rows]);
    });

    userMap.forEach((rows, username) => {
      const safeSheetName = username.replace(/[\\/?*[\]:]/g, '_').slice(0, 30);
      const ws = XLSX.utils.json_to_sheet(rows);
      XLSX.utils.book_append_sheet(wb, ws, safeSheetName);
    });

    XLSX.writeFile(wb, `Wordle_Arena_Report_${new Date().toISOString().slice(0, 10)}.xlsx`);
  };

  return (
    <div className="max-w-5xl mx-auto p-6 bg-slate-900 text-white rounded-2xl border border-slate-700 shadow-xl space-y-6">
      <div className="flex flex-wrap justify-between items-center gap-4 border-b border-slate-700 pb-4">
        <h2 className="text-2xl font-bold text-amber-400">Admin Konzol</h2>
        <div className="flex gap-3">
          <button
            onClick={exportToExcel}
            className="bg-emerald-600 hover:bg-emerald-500 px-4 py-2 rounded-lg font-semibold text-sm"
          >
            Teljes Excel Export (.xlsx)
          </button>
          <button onClick={onBack} className="bg-slate-700 hover:bg-slate-600 px-4 py-2 rounded-lg text-sm">
            Vissza a játékba
          </button>
        </div>
      </div>

      <div className="flex gap-2">
        {(['EDE', 'NIMROD'] as const).map((m) => (
          <button
            key={m}
            onClick={() => setSelectedMode(m)}
            className={`px-6 py-2.5 rounded-lg font-bold transition ${
              selectedMode === m ? 'bg-blue-600 text-white' : 'bg-slate-800 text-slate-400 hover:bg-slate-700'
            }`}
          >
            {m === 'EDE' ? 'EDE Részleg (Időre menő)' : 'NIMRÓD Részleg (3D Pálya)'}
          </button>
        ))}
      </div>

      <div className="bg-slate-800 p-5 rounded-xl space-y-4 border border-slate-700">
        <h3 className="text-lg font-semibold text-blue-300">Új kör létrehozása ({selectedMode} mód)</h3>
        <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
          <div>
            <label className="block text-xs text-slate-400 mb-1">Kör neve</label>
            <input
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Pl. 1. Forduló"
              className="w-full bg-slate-900 border border-slate-700 rounded p-2 text-sm"
            />
          </div>
          {selectedMode === 'EDE' && (
            <div>
              <label className="block text-xs text-slate-400 mb-1">Időkeret (másodperc)</label>
              <input
                type="number"
                value={timeLimit}
                onChange={(e) => setTimeLimit(Number(e.target.value))}
                className="w-full bg-slate-900 border border-slate-700 rounded p-2 text-sm"
              />
            </div>
          )}
          <div>
            <label className="block text-xs text-slate-400 mb-1">Max tipp / szó</label>
            <input
              type="number"
              value={maxAttempts}
              onChange={(e) => setMaxAttempts(Number(e.target.value))}
              className="w-full bg-slate-900 border border-slate-700 rounded p-2 text-sm"
            />
          </div>
          <div>
            <label className="block text-xs text-slate-400 mb-1">
              {selectedMode === 'EDE' ? 'Hint ára (pont)' : 'Hint ára (energia pont + 1 mező)'}
            </label>
            <input
              type="number"
              value={hintCost}
              onChange={(e) => setHintCost(Number(e.target.value))}
              className="w-full bg-slate-900 border border-slate-700 rounded p-2 text-sm"
            />
          </div>
        </div>

        <div className="space-y-3 pt-2">
          <div className="flex justify-between items-center">
            <span className="text-sm font-semibold text-slate-300">Kérdések és szavak ({questions.length} db)</span>
            <button
              onClick={addQuestion}
              className="bg-blue-600/30 text-blue-300 border border-blue-500/40 px-3 py-1 rounded text-xs"
            >
              + Új szó hozzáadása
            </button>
          </div>
          {questions.map((q, idx) => (
            <div key={idx} className="grid grid-cols-1 md:grid-cols-3 gap-2 bg-slate-900/70 p-3 rounded-lg">
              <input
                placeholder="Megfejtés (pl. ATOM)"
                value={q.word}
                onChange={(e) => updateQuestion(idx, 'word', e.target.value)}
                className="bg-slate-800 border border-slate-700 rounded p-2 text-sm uppercase font-mono"
              />
              <input
                placeholder="Kérdés / Meghatározás"
                value={q.clue}
                onChange={(e) => updateQuestion(idx, 'clue', e.target.value)}
                className="bg-slate-800 border border-slate-700 rounded p-2 text-sm"
              />
              <input
                placeholder="Megvásárolható Hint szövege"
                value={q.hint}
                onChange={(e) => updateQuestion(idx, 'hint', e.target.value)}
                className="bg-slate-800 border border-slate-700 rounded p-2 text-sm"
              />
            </div>
          ))}
        </div>

        <div className="flex gap-3 pt-2">
          <button
            onClick={() => savePreset(true)}
            className="bg-emerald-600 hover:bg-emerald-500 px-5 py-2 rounded-lg font-bold text-sm"
          >
            Mentés és AZONNALI INDÍTÁS
          </button>
          <button
            onClick={() => savePreset(false)}
            className="bg-slate-700 hover:bg-slate-600 px-5 py-2 rounded-lg font-semibold text-sm"
          >
            Csak mentés későbbre
          </button>
        </div>
      </div>

      <div className="bg-slate-800 p-5 rounded-xl border border-slate-700 space-y-3">
        <h3 className="text-lg font-semibold text-slate-200">Elmentett {selectedMode} körök (Újrafuttatható)</h3>
        {presets.map((p) => (
          <div key={p.id} className="flex flex-wrap justify-between items-center bg-slate-900 p-3 rounded-lg border border-slate-700">
            <div>
              <span className="font-bold text-white">{p.name}</span>
              <span className="ml-3 text-xs text-slate-400">
                {p.questions.length} kérdés • {p.max_attempts} tipp • {p.is_active ? 'AKTÍV' : 'Mentett'}
              </span>
            </div>
            <div className="flex gap-2">
              <button
                onClick={() => loadIntoEditor(p)}
                className="bg-slate-700 hover:bg-slate-600 px-3 py-1.5 rounded text-xs"
              >
                Szerkesztés / Másolás
              </button>
              <button
                onClick={() => activateSavedPreset(p.id)}
                className="bg-blue-600 hover:bg-blue-500 px-3 py-1.5 rounded text-xs font-semibold"
              >
                Futtatás indítása
              </button>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}