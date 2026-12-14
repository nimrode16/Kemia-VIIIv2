'use client';

import { useState, useEffect, useCallback, useMemo } from 'react';
import { supabase } from '@/lib/supabase';
import * as XLSX from 'xlsx';

interface QuestionItem {
  word: string;
  clue: string;
  hint: string;
  max_attempts: number;
  hint_cost: number;
}

interface GamePreset {
  id: string;
  name: string;
  mode: 'EDE' | 'NIMROD';
  time_limit_sec: number;
  max_attempts: number;
  hint_cost: number;
  time_bonus_multiplier: number;
  questions: Array<Partial<QuestionItem>>;
  is_active: boolean;
  created_at?: string;
}

interface SessionRow {
  id: string;
  user_id: string;
  preset_id: string;
  mode: 'EDE' | 'NIMROD';
  score: number;
  board_position: number;
  hints_used: number;
  time_remaining_sec: number;
  status?: string;
  started_at?: string;
  created_at?: string;
  finished_at?: string | null;
  users?: { username?: string } | null;
  game_presets?: { name?: string; mode?: string; questions?: Array<Partial<QuestionItem>> } | null;
}

interface GuessLogRow {
  id: string;
  session_id: string;
  user_id: string;
  question_idx: number;
  target_word: string;
  guessed_word: string;
  is_correct: boolean;
  elapsed_sec: number;
  created_at: string;
}

function normalizeQuestions(raw: unknown, fallbackAttempts = 6, fallbackHintCost = 50): QuestionItem[] {
  if (!Array.isArray(raw)) return [];
  return raw.map((item) => {
    const q = (item || {}) as Partial<QuestionItem>;
    return {
      word: String(q.word || '').toUpperCase(),
      clue: String(q.clue || ''),
      hint: String(q.hint || ''),
      max_attempts: Math.max(1, Number(q.max_attempts ?? fallbackAttempts) || fallbackAttempts),
      hint_cost: Math.max(0, Number(q.hint_cost ?? fallbackHintCost) || 0),
    };
  });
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
  const [allPresets, setAllPresets] = useState<GamePreset[]>([]);
  const [sessions, setSessions] = useState<SessionRow[]>([]);
  const [logs, setLogs] = useState<GuessLogRow[]>([]);

  const [name, setName] = useState('');
  const [timeLimit, setTimeLimit] = useState(300);
  const [scoreMultiplier, setScoreMultiplier] = useState(2);
  const [questions, setQuestions] = useState<QuestionItem[]>([
    {
      word: 'BOLYAI',
      clue: 'Híres marosvásárhelyi elméleti líceum',
      hint: '6 betű, B-vel kezdődik',
      max_attempts: 6,
      hint_cost: 50,
    },
  ]);

  const [stopping, setStopping] = useState(false);
  const [expandedSessionId, setExpandedSessionId] = useState<string | null>(null);

  // Excel export szűrők
  const [exportPresetId, setExportPresetId] = useState<string>('ALL');
  const [selectedSessionIds, setSelectedSessionIds] = useState<string[]>([]);

  const loadAdminData = useCallback(async () => {
    const [presetsRes, sessionsRes, logsRes] = await Promise.all([
      supabase.from('game_presets').select('*').order('created_at', { ascending: false }),
      supabase
        .from('game_sessions')
        .select('*, users(username), game_presets(name, mode, questions)')
        .order('score', { ascending: false }),
      supabase.from('guess_logs').select('*').order('created_at', { ascending: true }),
    ]);

    const loadedPresets = (presetsRes.data as GamePreset[]) || [];
    const loadedSessions = (sessionsRes.data as SessionRow[]) || [];
    const loadedLogs = (logsRes.data as GuessLogRow[]) || [];

    setAllPresets(loadedPresets);
    setSessions(loadedSessions);
    setLogs(loadedLogs);
  }, []);

  useEffect(() => {
    loadAdminData();
  }, [loadAdminData]);

  const modePresets = useMemo(
    () => allPresets.filter((p) => p.mode === selectedMode),
    [allPresets, selectedMode]
  );

  // Globálisan csak egyetlen aktív kör létezhet az egész játékban
  const globallyActivePreset = useMemo(
    () => allPresets.find((p) => p.is_active) || null,
    [allPresets]
  );

  const activeModePreset = useMemo(
    () => modePresets.find((p) => p.is_active) || null,
    [modePresets]
  );

  const computeTotalScore = useCallback((s: SessionRow, presetObj?: GamePreset | null) => {
    const baseScore = Number(s.score || 0);
    const remSec = Math.max(0, Number(s.time_remaining_sec || 0));
    const mult = Number(presetObj?.time_bonus_multiplier ?? 2);
    return Math.round(baseScore + remSec * mult);
  }, []);

  const visibleSessions = useMemo(() => {
    if (exportPresetId === 'ALL') {
      return sessions.filter((s) => s.mode === selectedMode);
    }
    return sessions.filter((s) => s.preset_id === exportPresetId);
  }, [sessions, exportPresetId, selectedMode]);

  useEffect(() => {
    setSelectedSessionIds(visibleSessions.map((s) => s.id));
  }, [visibleSessions]);

  const stillPlayingCount = useMemo(
    () => visibleSessions.filter((s) => s.status !== 'FINISHED').length,
    [visibleSessions]
  );

  const addQuestion = () => {
    setQuestions([
      ...questions,
      { word: '', clue: '', hint: '', max_attempts: 6, hint_cost: 50 },
    ]);
  };

  const removeQuestion = (idx: number) => {
    if (questions.length <= 1) return;
    setQuestions(questions.filter((_, i) => i !== idx));
  };

  const updateQuestionText = (idx: number, field: 'word' | 'clue' | 'hint', value: string) => {
    const copy = [...questions];
    copy[idx] = { ...copy[idx], [field]: value };
    setQuestions(copy);
  };

  const updateQuestionNumber = (idx: number, field: 'max_attempts' | 'hint_cost', value: number) => {
    const copy = [...questions];
    const minVal = field === 'max_attempts' ? 1 : 0;
    copy[idx] = { ...copy[idx], [field]: Math.max(minVal, Number(value) || 0) };
    setQuestions(copy);
  };

  // Biztosítja, hogy egyszerre csak egyetlen játék/kör legyen aktív az egész rendszerben
  const deactivateAllPresetsGlobally = async () => {
    for (const p of allPresets) {
      if (p.is_active) {
        await supabase.from('game_presets').update({ is_active: false }).eq('id', p.id);
      }
    }
  };

  const stopPreset = async (targetPresetId?: string) => {
    const targets = targetPresetId
      ? allPresets.filter((p) => p.id === targetPresetId)
      : globallyActivePreset
      ? [globallyActivePreset]
      : [];

    if (targets.length === 0) {
      return alert('Jelenleg nincs aktív kör a rendszerben!');
    }

    setStopping(true);
    try {
      const nowIso = new Date().toISOString();
      const targetIds = new Set(targets.map((t) => t.id));

      for (const p of allPresets) {
        if (p.is_active || targetIds.has(p.id)) {
          await supabase.from('game_presets').update({ is_active: false }).eq('id', p.id);
        }
      }

      for (const s of sessions) {
        if (targetIds.has(s.preset_id) && s.status !== 'FINISHED') {
          await supabase
            .from('game_sessions')
            .update({ status: 'FINISHED', finished_at: nowIso })
            .eq('id', s.id);
        }
      }

      await loadAdminData();
      alert('Az aktuális kör le lett állítva!');
    } finally {
      setStopping(false);
    }
  };

  const savePreset = async (activateNow: boolean) => {
    if (!name.trim()) return alert('Adj nevet a körnek!');
    const cleanQ = questions
      .filter((q) => q.word.trim().length > 0)
      .map((q) => ({
        word: q.word.trim().toUpperCase(),
        clue: q.clue.trim(),
        hint: q.hint.trim(),
        max_attempts: Math.max(1, Number(q.max_attempts || 6)),
        hint_cost: Math.max(0, Number(q.hint_cost || 0)),
      }));

    if (cleanQ.length === 0) return alert('Legalább 1 érvényes szót adj meg!');

    if (activateNow) {
      await deactivateAllPresetsGlobally();
    }

    const firstQ = cleanQ[0];
    await supabase.from('game_presets').insert({
      name: name.trim(),
      mode: selectedMode,
      time_limit_sec: Number(timeLimit),
      max_attempts: firstQ.max_attempts,
      hint_cost: firstQ.hint_cost,
      time_bonus_multiplier: Number(scoreMultiplier),
      questions: cleanQ,
      is_active: activateNow,
    });

    alert(
      activateNow
        ? 'Kör elmentve és elindítva (minden más futó kör leállítva)!'
        : 'Kör elmentve későbbre!'
    );
    setName('');
    await loadAdminData();
  };

  const activateSavedPreset = async (presetId: string) => {
    await deactivateAllPresetsGlobally();
    await supabase.from('game_presets').update({ is_active: true }).eq('id', presetId);
    await loadAdminData();
    alert('Ez a kör elindult! Egyidejűleg csak ez a játék fut.');
  };

  const loadIntoEditor = (p: GamePreset) => {
    setSelectedMode(p.mode);
    setName(p.name + ' (Másolat)');
    setTimeLimit(Number(p.time_limit_sec || 300));
    setScoreMultiplier(Number(p.time_bonus_multiplier ?? 2));
    const parsedQ = normalizeQuestions(p.questions, p.max_attempts || 6, p.hint_cost || 50);
    setQuestions(
      parsedQ.length > 0
        ? parsedQ
        : [{ word: '', clue: '', hint: '', max_attempts: 6, hint_cost: 50 }]
    );
  };

  const toggleSessionSelection = (sessionId: string) => {
    setSelectedSessionIds((prev) =>
      prev.includes(sessionId) ? prev.filter((id) => id !== sessionId) : [...prev, sessionId]
    );
  };

  const toggleSelectAllSessions = () => {
    if (selectedSessionIds.length === visibleSessions.length) {
      setSelectedSessionIds([]);
    } else {
      setSelectedSessionIds(visibleSessions.map((s) => s.id));
    }
  };

  const exportSelectedGameToExcel = () => {
    const chosenSessions = visibleSessions.filter((s) => selectedSessionIds.includes(s.id));
    if (chosenSessions.length === 0) {
      return alert('Válassz ki legalább egy játékost / játékmenetet az exportáláshoz!');
    }

    const sortedSessions = [...chosenSessions].sort((a, b) => {
      const pa = allPresets.find((p) => p.id === a.preset_id);
      const pb = allPresets.find((p) => p.id === b.preset_id);
      return computeTotalScore(b, pb) - computeTotalScore(a, pa);
    });

    const wb = XLSX.utils.book_new();

    const summaryRows = sortedSessions.map((s, idx) => {
      const presetObj = allPresets.find((p) => p.id === s.preset_id);
      const totalScore = computeTotalScore(s, presetObj);
      const mult = Number(presetObj?.time_bonus_multiplier ?? 2);
      const startTime = s.started_at || s.created_at;

      return {
        Helyezés: idx + 1,
        Játékos: s.users?.username || 'Ismeretlen',
        Játék_Kör: presetObj?.name || s.game_presets?.name || 'Ismeretlen kör',
        Mód: s.mode,
        Alap_pontszám: Number(s.score || 0),
        Maradék_idő_mp: Number(s.time_remaining_sec || 0),
        Szorzó: mult,
        Összpontszám: totalScore,
        Pálya_pozíció: Number(s.board_position || 0),
        Használt_Hintek: Number(s.hints_used || 0),
        Állapot: s.status === 'FINISHED' ? 'Befejezett' : 'Játékban',
        Kezdés: startTime ? new Date(String(startTime)).toLocaleString('hu-HU') : '-',
        Befejezés: s.finished_at ? new Date(String(s.finished_at)).toLocaleString('hu-HU') : 'Folyamatban',
      };
    });

    const summarySheet = XLSX.utils.json_to_sheet(summaryRows);
    XLSX.utils.book_append_sheet(wb, summarySheet, 'Osszesito');

    const usedSheetNames = new Set<string>(['Osszesito']);

    sortedSessions.forEach((s) => {
      const presetObj = allPresets.find((p) => p.id === s.preset_id);
      const questionsList = normalizeQuestions(
        presetObj?.questions || s.game_presets?.questions,
        presetObj?.max_attempts || 6,
        presetObj?.hint_cost || 50
      );
      const userLogs = logs.filter((l) => l.session_id === s.id);
      const totalScore = computeTotalScore(s, presetObj);

      const rows =
        userLogs.length > 0
          ? userLogs.map((log, i) => {
              const qIdx = Number(log.question_idx || 0);
              const qObj = questionsList[qIdx];
              return {
                Tipp_sorszám: i + 1,
                Játékos: s.users?.username || 'Ismeretlen',
                Játék_Kör: presetObj?.name || s.game_presets?.name || '-',
                Mód: s.mode,
                Kérdés_sorszám: qIdx + 1,
                Kérdés_leírás: qObj?.clue || '-',
                Kérdés_max_tipp: qObj?.max_attempts ?? '-',
                Kérdés_hint_ára: qObj?.hint_cost ?? '-',
                Megfejtés: log.target_word,
                Beírt_tipp: log.guessed_word,
                Eltalálta: log.is_correct ? 'IGEN' : 'NEM',
                Eltelt_idő_mp: Number(log.elapsed_sec || 0),
                Aktuális_összpontszám: totalScore,
                Időbélyeg: log.created_at ? new Date(String(log.created_at)).toLocaleString('hu-HU') : '-',
              };
            })
          : [
              {
                Tipp_sorszám: 0,
                Játékos: s.users?.username || 'Ismeretlen',
                Játék_Kör: presetObj?.name || s.game_presets?.name || '-',
                Mód: s.mode,
                Kérdés_sorszám: 0,
                Kérdés_leírás: 'Nem adott le tippet',
                Kérdés_max_tipp: '-',
                Kérdés_hint_ára: '-',
                Megfejtés: '-',
                Beírt_tipp: '-',
                Eltalálta: '-',
                Eltelt_idő_mp: 0,
                Aktuális_összpontszám: totalScore,
                Időbélyeg: s.created_at ? new Date(String(s.created_at)).toLocaleString('hu-HU') : '-',
              },
            ];

      const baseName = `${s.users?.username || 'Jatekos'}_${presetObj?.name || 'Kor'}`
        .replace(/[\\/?*[\]:]/g, '_')
        .slice(0, 28);

      let sheetName = baseName || 'Jatekos';
      let counter = 2;
      while (usedSheetNames.has(sheetName)) {
        const suffix = `_${counter}`;
        sheetName = `${baseName.slice(0, 31 - suffix.length)}${suffix}`;
        counter++;
      }
      usedSheetNames.add(sheetName);

      const ws = XLSX.utils.json_to_sheet(rows);
      XLSX.utils.book_append_sheet(wb, ws, sheetName);
    });

    const gameLabel =
      exportPresetId === 'ALL'
        ? selectedMode
        : (allPresets.find((p) => p.id === exportPresetId)?.name || 'Jatek').replace(
            /[^a-zA-Z0-9_-]/g,
            '_'
          );

    XLSX.writeFile(wb, `Wordle_Arena_${gameLabel}_${new Date().toISOString().slice(0, 10)}.xlsx`);
  };

  return (
    <div className="max-w-6xl mx-auto p-6 bg-slate-900 text-white rounded-2xl border border-slate-700 shadow-xl space-y-6">
      <div className="flex flex-wrap justify-between items-center gap-4 border-b border-slate-700 pb-4">
        <div>
          <h2 className="text-2xl font-bold text-amber-400">Admin Konzol</h2>
          <p className="text-xs text-slate-400 mt-0.5">
            Egyszerre csak 1 játék futhat • Aktív játék:{' '}
            <b className={globallyActivePreset ? 'text-emerald-400' : 'text-slate-400'}>
              {globallyActivePreset
                ? `${globallyActivePreset.name} (${globallyActivePreset.mode})`
                : 'Nincs aktív játék'}
            </b>
          </p>
        </div>

        <div className="flex flex-wrap gap-3">
          <button
            onClick={loadAdminData}
            className="bg-slate-800 hover:bg-slate-700 border border-slate-600 px-3.5 py-2 rounded-lg text-xs font-semibold"
          >
            Adatok frissítése
          </button>
          <button
            onClick={() => stopPreset()}
            disabled={!globallyActivePreset || stopping}
            className="bg-red-600 hover:bg-red-500 disabled:opacity-40 px-4 py-2 rounded-lg font-semibold text-sm"
          >
            {stopping ? 'Leállítás...' : 'Aktuális kör leállítása'}
          </button>
          <button onClick={onBack} className="bg-slate-700 hover:bg-slate-600 px-4 py-2 rounded-lg text-sm">
            Vissza a játékba
          </button>
        </div>
      </div>

      {/* Módváltó */}
      <div className="flex flex-wrap justify-between items-center gap-3">
        <div className="flex gap-2">
          {(['EDE', 'NIMROD'] as const).map((m) => (
            <button
              key={m}
              onClick={() => {
                setSelectedMode(m);
                setExportPresetId('ALL');
              }}
              className={`px-6 py-2.5 rounded-lg font-bold transition ${
                selectedMode === m ? 'bg-blue-600 text-white' : 'bg-slate-800 text-slate-400 hover:bg-slate-700'
              }`}
            >
              {m === 'EDE' ? 'EDE Részleg (Időre menő)' : 'NIMRÓD Részleg (3D Pálya)'}
            </button>
          ))}
        </div>

        <div className="text-xs text-slate-300 bg-slate-800 border border-slate-700 px-3.5 py-2 rounded-lg">
          Aktív {selectedMode} kör:{' '}
          <b className={activeModePreset ? 'text-emerald-400' : 'text-slate-400'}>
            {activeModePreset ? activeModePreset.name : 'Nincs futó kör ebben a módban'}
          </b>
        </div>
      </div>

      {/* Élő / Excel-tartalom exportálás nélkül + Célzott Excel export */}
      <div className="bg-slate-800 p-5 rounded-xl border border-slate-700 space-y-4">
        <div className="flex flex-wrap justify-between items-center gap-3">
          <div>
            <h3 className="text-lg font-semibold text-emerald-300">
              Élő Állás és Napló (Exportálás nélkül) &amp; Célzott Excel Export
            </h3>
            <p className="text-xs text-slate-400">
              Összpontszám képlet: <b>pontszám + (szorzó × maradék idő)</b>
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <select
              value={exportPresetId}
              onChange={(e) => setExportPresetId(e.target.value)}
              className="bg-slate-900 border border-slate-700 rounded-lg px-3 py-2 text-xs text-white"
            >
              <option value="ALL">Összes {selectedMode} kör</option>
              {modePresets.map((p) => (
                <option key={p.id} value={p.id}>
                  Játék: {p.name} {p.is_active ? '(AKTÍV)' : ''}
                </option>
              ))}
            </select>

            <button
              onClick={exportSelectedGameToExcel}
              className="bg-emerald-600 hover:bg-emerald-500 px-4 py-2 rounded-lg font-semibold text-xs"
            >
              Kiválasztott játék Excel export ({selectedSessionIds.length} fő)
            </button>
          </div>
        </div>

        {/* Statisztikai sáv */}
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
          <div className="bg-slate-900 p-3 rounded-lg border border-slate-700">
            <div className="text-xs text-slate-400">Még játszanak</div>
            <div className="text-2xl font-bold text-amber-400">{stillPlayingCount} fő</div>
          </div>
          <div className="bg-slate-900 p-3 rounded-lg border border-slate-700">
            <div className="text-xs text-slate-400">Összes résztvevő (szűrve)</div>
            <div className="text-2xl font-bold text-blue-300">{visibleSessions.length} fő</div>
          </div>
          <div className="bg-slate-900 p-3 rounded-lg border border-slate-700">
            <div className="text-xs text-slate-400">Befejezte</div>
            <div className="text-2xl font-bold text-emerald-400">
              {visibleSessions.filter((s) => s.status === 'FINISHED').length} fő
            </div>
          </div>
          <div className="bg-slate-900 p-3 rounded-lg border border-slate-700">
            <div className="text-xs text-slate-400">Excelbe kijelölve</div>
            <div className="text-2xl font-bold text-purple-300">{selectedSessionIds.length} lap</div>
          </div>
        </div>

        {/* Játékosok listája és tippnaplóik export nélkül */}
        <div className="space-y-2">
          <div className="flex justify-between items-center text-xs text-slate-400 px-1">
            <button
              type="button"
              onClick={toggleSelectAllSessions}
              className="text-blue-300 hover:underline font-semibold"
            >
              {selectedSessionIds.length === visibleSessions.length && visibleSessions.length > 0
                ? 'Kijelölés törlése'
                : 'Összes játékos kijelölése Excelhez'}
            </button>
            <span>Kattints egy sorra a részletes tippnapló megnyitásához</span>
          </div>

          {visibleSessions.length === 0 ? (
            <div className="bg-slate-900 p-4 rounded-lg text-sm text-slate-400 border border-slate-700">
              Még nincs játékmenet ehhez a szűréshez.
            </div>
          ) : (
            visibleSessions.map((s, idx) => {
              const presetObj = allPresets.find((p) => p.id === s.preset_id);
              const totalScore = computeTotalScore(s, presetObj);
              const mult = Number(presetObj?.time_bonus_multiplier ?? 2);
              const isPlaying = s.status !== 'FINISHED';
              const isChecked = selectedSessionIds.includes(s.id);
              const isExpanded = expandedSessionId === s.id;
              const sessionLogs = logs.filter((l) => l.session_id === s.id);
              const qList = normalizeQuestions(presetObj?.questions);

              return (
                <div
                  key={s.id}
                  className="bg-slate-900 rounded-lg border border-slate-700 overflow-hidden"
                >
                  <div className="flex flex-wrap items-center justify-between gap-3 p-3">
                    <div className="flex items-center gap-3">
                      <input
                        type="checkbox"
                        checked={isChecked}
                        onChange={() => toggleSessionSelection(s.id)}
                        className="w-4 h-4 accent-emerald-500 cursor-pointer"
                      />
                      <span className="text-xs font-bold text-slate-400 w-6">#{idx + 1}</span>
                      <div>
                        <div className="font-bold text-sm text-white flex items-center gap-2">
                          <span>{s.users?.username || 'Ismeretlen'}</span>
                          <span
                            className={`text-[11px] px-2 py-0.5 rounded-full font-semibold ${
                              isPlaying
                                ? 'bg-amber-500/20 text-amber-300 border border-amber-500/40'
                                : 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/40'
                            }`}
                          >
                            {isPlaying ? 'JÁTSZIK' : 'KÉSZ'}
                          </span>
                        </div>
                        <div className="text-xs text-slate-400">
                          Kör: <b>{presetObj?.name || s.game_presets?.name || '-'}</b> • Pont:{' '}
                          <b>{Number(s.score || 0)}</b> • Maradék idő:{' '}
                          <b>{Number(s.time_remaining_sec || 0)} mp</b> • Szorzó: <b>{mult}×</b> •
                          Hint: <b>{Number(s.hints_used || 0)}</b>
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center gap-4">
                      <div className="text-right">
                        <div className="text-[11px] text-slate-400">Összpontszám</div>
                        <div className="text-base font-mono font-bold text-amber-400">
                          {totalScore} pt
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => setExpandedSessionId(isExpanded ? null : s.id)}
                        className="bg-slate-800 hover:bg-slate-700 border border-slate-600 px-3 py-1.5 rounded text-xs"
                      >
                        {isExpanded ? 'Napló bezárása' : `Tippnapló (${sessionLogs.length})`}
                      </button>
                    </div>
                  </div>

                  {isExpanded && (
                    <div className="bg-slate-950 border-t border-slate-800 p-3 space-y-2">
                      <div className="text-xs font-semibold text-blue-300">
                        Részletes tippnapló (Excel lap tartalma exportálás nélkül):
                      </div>
                      {sessionLogs.length === 0 ? (
                        <div className="text-xs text-slate-400">Még nincs rögzített tipp.</div>
                      ) : (
                        <div className="overflow-x-auto">
                          <table className="w-full text-xs text-left border-collapse">
                            <thead>
                              <tr className="border-b border-slate-800 text-slate-400">
                                <th className="py-1.5 pr-3">Kérdés</th>
                                <th className="py-1.5 pr-3">Feladvány</th>
                                <th className="py-1.5 pr-3">Tipp</th>
                                <th className="py-1.5 pr-3">Megoldás</th>
                                <th className="py-1.5 pr-3">Találat</th>
                                <th className="py-1.5">Idő (mp)</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-slate-900">
                              {sessionLogs.map((log) => {
                                const qIdx = Number(log.question_idx || 0);
                                return (
                                  <tr key={log.id}>
                                    <td className="py-1.5 pr-3 font-mono">#{qIdx + 1}</td>
                                    <td className="py-1.5 pr-3 text-slate-300">
                                      {qList[qIdx]?.clue || '-'}
                                    </td>
                                    <td className="py-1.5 pr-3 font-mono font-bold text-white">
                                      {log.guessed_word}
                                    </td>
                                    <td className="py-1.5 pr-3 font-mono text-slate-400">
                                      {log.target_word}
                                    </td>
                                    <td
                                      className={`py-1.5 pr-3 font-bold ${
                                        log.is_correct ? 'text-emerald-400' : 'text-rose-400'
                                      }`}
                                    >
                                      {log.is_correct ? 'IGEN' : 'NEM'}
                                    </td>
                                    <td className="py-1.5 font-mono">{Number(log.elapsed_sec || 0)}</td>
                                  </tr>
                                );
                              })}
                            </tbody>
                          </table>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>
      </div>

      {/* Új kör létrehozása: össz-időkeret + összpontszám szorzó + kérdésenkénti hint ár és max tipp */}
      <div className="bg-slate-800 p-5 rounded-xl space-y-4 border border-slate-700">
        <h3 className="text-lg font-semibold text-blue-300">
          Új kör létrehozása ({selectedMode} mód)
        </h3>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <div>
            <label className="block text-xs text-slate-400 mb-1">Kör neve</label>
            <input
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Pl. 1. Forduló"
              className="w-full bg-slate-900 border border-slate-700 rounded p-2 text-sm"
            />
          </div>

          <div>
            <label className="block text-xs text-slate-400 mb-1">
              Összesített időkeret (másodperc)
            </label>
            <input
              type="number"
              min={10}
              value={timeLimit}
              onChange={(e) => setTimeLimit(Number(e.target.value))}
              className="w-full bg-slate-900 border border-slate-700 rounded p-2 text-sm"
            />
          </div>

          <div>
            <label className="block text-xs text-slate-400 mb-1">
              Összpontszám időszorzó (pont + szorzó × maradék idő)
            </label>
            <input
              type="number"
              step="0.5"
              value={scoreMultiplier}
              onChange={(e) => setScoreMultiplier(Number(e.target.value))}
              className="w-full bg-slate-900 border border-slate-700 rounded p-2 text-sm"
            />
          </div>
        </div>

        <div className="bg-slate-900/60 border border-slate-700/80 rounded-lg px-3.5 py-2 text-xs text-slate-300">
          Előnézet — Összpontszám képlet: <b>pontszám + ({scoreMultiplier} × maradék_idő_mp)</b>
        </div>

        <div className="space-y-3 pt-2">
          <div className="flex justify-between items-center">
            <span className="text-sm font-semibold text-slate-300">
              Kérdések és szavak ({questions.length} db) — kérdésenkénti hint és tipp beállítással
            </span>
            <button
              type="button"
              onClick={addQuestion}
              className="bg-blue-600/30 text-blue-300 border border-blue-500/40 px-3 py-1 rounded text-xs"
            >
              + Új szó hozzáadása
            </button>
          </div>

          {questions.map((q, idx) => (
            <div
              key={idx}
              className="bg-slate-900/70 p-3 rounded-lg border border-slate-700/70 space-y-2.5"
            >
              <div className="flex justify-between items-center text-xs text-slate-400">
                <span className="font-semibold text-slate-200">{idx + 1}. kérdés</span>
                {questions.length > 1 && (
                  <button
                    type="button"
                    onClick={() => removeQuestion(idx)}
                    className="text-rose-400 hover:text-rose-300"
                  >
                    Törlés
                  </button>
                )}
              </div>

              <div className="grid grid-cols-1 md:grid-cols-3 gap-2">
                <input
                  placeholder="Megfejtés (pl. ATOM)"
                  value={q.word}
                  onChange={(e) => updateQuestionText(idx, 'word', e.target.value)}
                  className="bg-slate-800 border border-slate-700 rounded p-2 text-sm uppercase font-mono"
                />
                <input
                  placeholder="Kérdés / Meghatározás"
                  value={q.clue}
                  onChange={(e) => updateQuestionText(idx, 'clue', e.target.value)}
                  className="bg-slate-800 border border-slate-700 rounded p-2 text-sm"
                />
                <input
                  placeholder="Megvásárolható Hint szövege"
                  value={q.hint}
                  onChange={(e) => updateQuestionText(idx, 'hint', e.target.value)}
                  className="bg-slate-800 border border-slate-700 rounded p-2 text-sm"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                <div>
                  <label className="block text-[11px] text-slate-400 mb-1">
                    {idx + 1}. kérdés — Max tipp száma
                  </label>
                  <input
                    type="number"
                    min={1}
                    value={q.max_attempts}
                    onChange={(e) => updateQuestionNumber(idx, 'max_attempts', Number(e.target.value))}
                    className="w-full bg-slate-800 border border-slate-700 rounded p-2 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-slate-400 mb-1">
                    {idx + 1}. kérdés — Hint ára (
                    {selectedMode === 'EDE' ? 'pont' : 'energia pont / költség'})
                  </label>
                  <input
                    type="number"
                    min={0}
                    value={q.hint_cost}
                    onChange={(e) => updateQuestionNumber(idx, 'hint_cost', Number(e.target.value))}
                    className="w-full bg-slate-800 border border-slate-700 rounded p-2 text-sm"
                  />
                </div>
              </div>
            </div>
          ))}
        </div>

        <div className="flex flex-wrap gap-3 pt-2">
          <button
            type="button"
            onClick={() => savePreset(true)}
            className="bg-emerald-600 hover:bg-emerald-500 px-5 py-2 rounded-lg font-bold text-sm"
          >
            Mentés és AZONNALI INDÍTÁS
          </button>
          <button
            type="button"
            onClick={() => savePreset(false)}
            className="bg-slate-700 hover:bg-slate-600 px-5 py-2 rounded-lg font-semibold text-sm"
          >
            Csak mentés későbbre
          </button>
        </div>
      </div>

      {/* Elmentett körök */}
      <div className="bg-slate-800 p-5 rounded-xl border border-slate-700 space-y-3">
        <h3 className="text-lg font-semibold text-slate-200">
          Elmentett {selectedMode} körök (Újrafuttatható)
        </h3>
        {modePresets.length === 0 ? (
          <div className="text-sm text-slate-400">Még nincs mentett kör ebben a módban.</div>
        ) : (
          modePresets.map((p) => {
            const parsedQ = normalizeQuestions(p.questions, p.max_attempts || 6, p.hint_cost || 50);
            const mult = Number(p.time_bonus_multiplier ?? 2);
            return (
              <div
                key={p.id}
                className="flex flex-wrap justify-between items-center bg-slate-900 p-3 rounded-lg border border-slate-700 gap-2"
              >
                <div>
                  <span className="font-bold text-white">{p.name}</span>
                  <span className="ml-3 text-xs text-slate-400">
                    {parsedQ.length} kérdés • Idő: {Number(p.time_limit_sec || 0)} mp • Szorzó:{' '}
                    {mult}× • {p.is_active ? 'AKTÍV' : 'Mentett'}
                  </span>
                </div>
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => loadIntoEditor(p)}
                    className="bg-slate-700 hover:bg-slate-600 px-3 py-1.5 rounded text-xs"
                  >
                    Szerkesztés / Másolás
                  </button>
                  {p.is_active ? (
                    <button
                      type="button"
                      onClick={() => stopPreset(p.id)}
                      disabled={stopping}
                      className="bg-red-600 hover:bg-red-500 disabled:opacity-40 px-3 py-1.5 rounded text-xs font-semibold"
                    >
                      Leállítás
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => activateSavedPreset(p.id)}
                      className="bg-blue-600 hover:bg-blue-500 px-3 py-1.5 rounded text-xs font-semibold"
                    >
                      Futtatás indítása
                    </button>
                  )}
                </div>
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}
