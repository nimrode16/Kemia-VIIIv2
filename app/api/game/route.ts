import { NextResponse } from 'next/server';
import { getServerSupabase } from '@/lib/supabase';

function evaluateWordle(guess: string, target: string) {
  const g = guess.toUpperCase().trim();
  const t = target.toUpperCase().trim();
  const len = t.length;
  const result = Array(len).fill('gray');
  const targetChars = t.split('');
  const used = Array(len).fill(false);

  for (let i = 0; i < len; i++) {
    if (g[i] === targetChars[i]) {
      result[i] = 'green';
      used[i] = true;
    }
  }

  for (let i = 0; i < len; i++) {
    if (result[i] === 'green') continue;
    for (let j = 0; j < len; j++) {
      if (!used[j] && g[i] === targetChars[j]) {
        result[i] = 'yellow';
        used[j] = true;
        break;
      }
    }
  }
  return result;
}

export async function POST(req: Request) {
  const supabase = getServerSupabase();
  const body = await req.json();
  const { action } = body;

  // 0. ÚJ FELHASZNÁLÓ LÉTREHOZÁSA (Játékos regisztráció)
  if (action === 'REGISTER') {
    const { username, pin } = body;
    const cleanName = String(username || '').trim();
    const cleanPin = String(pin || '').trim();

    if (cleanName.length < 2) {
      return NextResponse.json({ error: 'A felhasználónév legalább 2 karakter legyen!' }, { status: 400 });
    }
    if (!/^\d{4,6}$/.test(cleanPin)) {
      return NextResponse.json({ error: 'A PIN kód 4-6 számjegyből álljon!' }, { status: 400 });
    }

    const { data: existing } = await supabase
      .from('users')
      .select('id')
      .ilike('username', cleanName)
      .maybeSingle();

    if (existing) {
      return NextResponse.json({ error: 'Ez a felhasználónév már foglalt! Lépj be vagy válassz másikat.' }, { status: 409 });
    }

    const { data: created, error } = await supabase
      .from('users')
      .insert({
        username: cleanName,
        pin_code: cleanPin,
        is_admin: false,
        last_login_at: new Date().toISOString(),
      })
      .select('id, username, is_admin')
      .single();

    if (error) return NextResponse.json({ error: error.message }, { status: 500 });
    return NextResponse.json({ user: created });
  }

  // 1. BEJELENTKEZÉS
  if (action === 'LOGIN') {
    const { username, pin } = body;
    const cleanName = String(username || '').trim();
    const cleanPin = String(pin || '').trim();

    if (!cleanName || !cleanPin) {
      return NextResponse.json({ error: 'Add meg a nevet és a PIN kódot!' }, { status: 400 });
    }

    const { data: existing } = await supabase
      .from('users')
      .select('*')
      .ilike('username', cleanName)
      .maybeSingle();

    if (!existing) {
      return NextResponse.json(
        { error: 'Nincs ilyen felhasználó! Hozz létre fiókot a Regisztráció fülön.' },
        { status: 404 }
      );
    }

    if (existing.pin_code !== cleanPin) {
      return NextResponse.json({ error: 'Hibás PIN kód!' }, { status: 401 });
    }

    await supabase
      .from('users')
      .update({ last_login_at: new Date().toISOString() })
      .eq('id', existing.id);

    return NextResponse.json({
      user: { id: existing.id, username: existing.username, is_admin: existing.is_admin },
    });
  }

  // 1/B. ADMIN: FELHASZNÁLÓK LISTÁZÁSA
  if (action === 'ADMIN_GET_USERS') {
    const { data, error } = await supabase
      .from('users')
      .select('id, username, is_admin, created_at, last_login_at')
      .order('is_admin', { ascending: false })
      .order('created_at', { ascending: true });

    if (error) return NextResponse.json({ error: error.message }, { status: 500 });
    return NextResponse.json({ users: data || [] });
  }

  // 1/C. ADMIN: ÚJ JÁTÉKOS VAGY ADMIN LÉTREHOZÁSA
  if (action === 'ADMIN_CREATE_USER') {
    const { username, pin, isAdmin } = body;
    const cleanName = String(username || '').trim();
    const cleanPin = String(pin || '').trim();

    if (cleanName.length < 2 || !/^\d{4,6}$/.test(cleanPin)) {
      return NextResponse.json({ error: 'Érvényes nevet és 4-6 számjegyű PIN-t adj meg!' }, { status: 400 });
    }

    const { data: existing } = await supabase
      .from('users')
      .select('id')
      .ilike('username', cleanName)
      .maybeSingle();

    if (existing) {
      return NextResponse.json({ error: 'Már létezik ilyen nevű felhasználó!' }, { status: 409 });
    }

    const { data, error } = await supabase
      .from('users')
      .insert({ username: cleanName, pin_code: cleanPin, is_admin: Boolean(isAdmin) })
      .select('id, username, is_admin, created_at, last_login_at')
      .single();

    if (error) return NextResponse.json({ error: error.message }, { status: 500 });
    return NextResponse.json({ user: data });
  }

  // 1/D. ADMIN: ADMIN JOGOSULTSÁG ÁLLÍTÁSA
  if (action === 'ADMIN_TOGGLE_ADMIN') {
    const { targetUserId, makeAdmin } = body;
    if (!makeAdmin) {
      const { count } = await supabase
        .from('users')
        .select('*', { count: 'exact', head: true })
        .eq('is_admin', true);
      if ((count || 0) <= 1) {
        return NextResponse.json({ error: 'Legalább egy admin felhasználónak maradnia kell!' }, { status: 400 });
      }
    }

    const { error } = await supabase
      .from('users')
      .update({ is_admin: Boolean(makeAdmin) })
      .eq('id', targetUserId);

    if (error) return NextResponse.json({ error: error.message }, { status: 500 });
    return NextResponse.json({ ok: true });
  }

  // 1/E. ADMIN: FELHASZNÁLÓ TÖRLÉSE
  if (action === 'ADMIN_DELETE_USER') {
    const { targetUserId } = body;
    const { data: target } = await supabase
      .from('users')
      .select('id, is_admin')
      .eq('id', targetUserId)
      .single();

    if (target?.is_admin) {
      const { count } = await supabase
        .from('users')
        .select('*', { count: 'exact', head: true })
        .eq('is_admin', true);
      if ((count || 0) <= 1) {
        return NextResponse.json({ error: 'Az utolsó admin fiók nem törölhető!' }, { status: 400 });
      }
    }

    const { error } = await supabase.from('users').delete().eq('id', targetUserId);
    if (error) return NextResponse.json({ error: error.message }, { status: 500 });
    return NextResponse.json({ ok: true });
  }

  // 2. AKTÍV JÁTÉK LEKÉRÉSE
  if (action === 'GET_STATE') {
    const { mode, userId } = body;
    const { data: preset } = await supabase
      .from('game_presets')
      .select('*')
      .eq('mode', mode)
      .eq('is_active', true)
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle();

    if (!preset) {
      return NextResponse.json({ error: 'Nincs aktív kör beállítva ehhez a módhoz!' }, { status: 404 });
    }

    const questionsList = Array.isArray(preset.questions) ? preset.questions : [];
    const safeQuestions = questionsList.map((q: { word: string; clue: string }) => ({
      clue: q.clue,
      length: String(q.word || '').trim().length,
    }));

    let { data: session } = await supabase
      .from('game_sessions')
      .select('*')
      .eq('user_id', userId)
      .eq('preset_id', preset.id)
      .maybeSingle();

    if (!session) {
      const { data: newSession, error: insertErr } = await supabase
        .from('game_sessions')
        .insert({
          user_id: userId,
          preset_id: preset.id,
          mode,
          score: mode === 'NIMROD' ? 100 : 0,
          board_position: 0,
          current_question_idx: 0,
          hints_used: 0,
          status: 'IN_PROGRESS',
          time_remaining_sec: Number(preset.time_limit_sec || 0),
        })
        .select()
        .single();

      if (insertErr || !newSession) {
        return NextResponse.json(
          { error: insertErr?.message || 'Nem sikerült elindítani a játékmenetet!' },
          { status: 500 }
        );
      }
      session = newSession;
    } else if (!session.status) {
      session.status = 'IN_PROGRESS';
      session.current_question_idx = Number(session.current_question_idx || 0);
    }

    const { data: logs } = await supabase
      .from('guess_logs')
      .select('*')
      .eq('session_id', session.id)
      .order('created_at', { ascending: true });

    const formattedLogs = (logs || []).map(
      (l: { question_idx: number; guessed_word: string; target_word: string; is_correct: boolean }) => ({
        question_idx: l.question_idx,
        guessed_word: l.guessed_word,
        colors: evaluateWordle(l.guessed_word, l.target_word),
        is_correct: l.is_correct,
      })
    );

    return NextResponse.json({
      preset: {
        id: preset.id,
        name: preset.name,
        mode: preset.mode,
        time_limit_sec: preset.time_limit_sec,
        max_attempts: preset.max_attempts,
        hint_cost: preset.hint_cost,
        questions: safeQuestions,
      },
      session,
      logs: formattedLogs,
    });
  }

  // 3. TIPP ELLENŐRZÉSE
  if (action === 'GUESS') {
    const { sessionId, guess, elapsedSec } = body;
    const { data: session } = await supabase.from('game_sessions').select('*').eq('id', sessionId).single();
    if (!session || session.status === 'FINISHED') {
      return NextResponse.json({ error: 'A játék már véget ért.' }, { status: 400 });
    }

    const { data: preset } = await supabase.from('game_presets').select('*').eq('id', session.preset_id).single();
    const currentQ = preset.questions[session.current_question_idx];
    if (!currentQ) return NextResponse.json({ error: 'Nincs több kérdés.' }, { status: 400 });

    const targetWord = String(currentQ.word).toUpperCase().trim();
    const cleanGuess = String(guess).toUpperCase().trim();

    if (cleanGuess.length !== targetWord.length) {
      return NextResponse.json({ error: `A szónak pontosan ${targetWord.length} betűsnek kell lennie!` }, { status: 400 });
    }

    const colors = evaluateWordle(cleanGuess, targetWord);
    const isCorrect = cleanGuess === targetWord;

    await supabase.from('guess_logs').insert({
      session_id: session.id,
      user_id: session.user_id,
      question_idx: session.current_question_idx,
      target_word: targetWord,
      guessed_word: cleanGuess,
      is_correct: isCorrect,
      elapsed_sec: elapsedSec,
    });

    const { count } = await supabase
      .from('guess_logs')
      .select('*', { count: 'exact', head: true })
      .eq('session_id', session.id)
      .eq('question_idx', session.current_question_idx);

    const outOfAttempts = !isCorrect && (count || 0) >= preset.max_attempts;
    let nextIdx = session.current_question_idx;
    let newScore = session.score;
    let newPos = session.board_position;
    let newStatus = session.status;

    if (isCorrect) {
      newScore += 100;
      newPos += 3;
      nextIdx += 1;
    } else if (outOfAttempts) {
      nextIdx += 1;
    }

    if (nextIdx >= preset.questions.length) {
      newStatus = 'FINISHED';
      if (session.mode === 'EDE') {
        const remaining = Math.max(0, preset.time_limit_sec - elapsedSec);
        newScore += Math.round(remaining * Number(preset.time_bonus_multiplier));
      }
    }

    const { data: updatedSession } = await supabase
      .from('game_sessions')
      .update({
        current_question_idx: nextIdx,
        score: newScore,
        board_position: newPos,
        status: newStatus,
        time_remaining_sec: Math.max(0, preset.time_limit_sec - elapsedSec),
        finished_at: newStatus === 'FINISHED' ? new Date().toISOString() : null,
      })
      .eq('id', session.id)
      .select()
      .single();

    return NextResponse.json({
      colors,
      isCorrect,
      outOfAttempts,
      revealedWord: outOfAttempts ? targetWord : null,
      session: updatedSession,
    });
  }

  // 4. HINT VÁSÁRLÁSA
  if (action === 'BUY_HINT') {
    const { sessionId } = body;
    const { data: session } = await supabase.from('game_sessions').select('*').eq('id', sessionId).single();
    const { data: preset } = await supabase.from('game_presets').select('*').eq('id', session.preset_id).single();
    const currentQ = preset.questions[session.current_question_idx];

    if (session.mode === 'EDE') {
      if (session.score < preset.hint_cost) {
        return NextResponse.json({ error: `Nincs elég pontod! (${preset.hint_cost} pont kell)` }, { status: 400 });
      }
      const { data: updated } = await supabase
        .from('game_sessions')
        .update({ score: session.score - preset.hint_cost, hints_used: session.hints_used + 1 })
        .eq('id', session.id)
        .select()
        .single();
      return NextResponse.json({ hint: currentQ.hint, session: updated });
    } else {
      if (session.board_position < 1 && session.score < preset.hint_cost) {
        return NextResponse.json({ error: 'Nincs elég energiád vagy meződ a hinthez!' }, { status: 400 });
      }
      const newPos = Math.max(0, session.board_position - 1);
      const newScore = Math.max(0, session.score - preset.hint_cost);
      const { data: updated } = await supabase
        .from('game_sessions')
        .update({ board_position: newPos, score: newScore, hints_used: session.hints_used + 1 })
        .eq('id', session.id)
        .select()
        .single();
      return NextResponse.json({ hint: currentQ.hint, session: updated });
    }
  }

  // 5. IDŐ LEJÁRTA
  if (action === 'TIMEOUT') {
    const { sessionId } = body;
    const { data: updated } = await supabase
      .from('game_sessions')
      .update({ status: 'FINISHED', time_remaining_sec: 0, finished_at: new Date().toISOString() })
      .eq('id', sessionId)
      .select()
      .single();
    return NextResponse.json({ session: updated });
  }

  return NextResponse.json({ error: 'Ismeretlen művelet' }, { status: 400 });
}