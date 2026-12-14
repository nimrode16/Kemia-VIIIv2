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

    const defaultTimeLimit = Number(preset.time_limit_sec || 0);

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
          time_remaining_sec: defaultTimeLimit,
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
    } else {
      const normalizedIdx = Number(session.current_question_idx ?? 0);
      const normalizedStatus = session.status || 'IN_PROGRESS';
      const normalizedRemaining =
        typeof session.time_remaining_sec === 'number'
          ? session.time_remaining_sec
          : defaultTimeLimit;

      if (
        session.current_question_idx !== normalizedIdx ||
        session.status !== normalizedStatus ||
        typeof session.time_remaining_sec !== 'number'
      ) {
        const { data: patchedSession } = await supabase
          .from('game_sessions')
          .update({
            current_question_idx: normalizedIdx,
            status: normalizedStatus,
            time_remaining_sec: normalizedRemaining,
            hints_used: Number(session.hints_used ?? 0),
          })
          .eq('id', session.id)
          .select()
          .single();
        if (patchedSession) {
          session = patchedSession;
        }
      }
    }

    const { data: logs } = await supabase
      .from('guess_logs')
      .select('*')
      .eq('session_id', session.id)
      .order('created_at', { ascending: true });

    const formattedLogs = (logs || []).map(
      (l: { question_idx: number; guessed_word: string; target_word: string; is_correct: boolean }) => ({
        question_idx: Number(l.question_idx ?? 0),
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
        time_limit_sec: defaultTimeLimit,
        max_attempts: Number(preset.max_attempts || 6),
        hint_cost: Number(preset.hint_cost || 0),
        questions: safeQuestions,
      },
      session,
      logs: formattedLogs,
    });
  }

  // 2/B. IDŐ SZINKRONIZÁLÁSA KILÉPÉSKOR / FOLYTATÁSKOR
  if (action === 'SYNC_TIME') {
    const { sessionId, timeRemainingSec } = body;
    const { data: session } = await supabase.from('game_sessions').select('*').eq('id', sessionId).single();
    if (!session) {
      return NextResponse.json({ error: 'Session nem található.' }, { status: 404 });
    }
    if (session.status === 'FINISHED') {
      return NextResponse.json({ session });
    }

    const clampedRemaining = Math.max(0, Math.floor(Number(timeRemainingSec ?? 0)));
    const { data: updated } = await supabase
      .from('game_sessions')
      .update({
        time_remaining_sec: clampedRemaining,
        ...(clampedRemaining === 0 && session.mode === 'EDE'
          ? { status: 'FINISHED', finished_at: new Date().toISOString() }
          : {}),
      })
      .eq('id', session.id)
      .select()
      .single();

    return NextResponse.json({ session: updated || session });
  }

  // 3. TIPP ELLENŐRZÉSE
  if (action === 'GUESS') {
    const { sessionId, guess, elapsedSec } = body;
    const { data: session } = await supabase.from('game_sessions').select('*').eq('id', sessionId).single();
    if (!session || session.status === 'FINISHED') {
      return NextResponse.json({ error: 'A játék már véget ért.' }, { status: 400 });
    }

    const { data: preset } = await supabase.from('game_presets').select('*').eq('id', session.preset_id).single();
    const questionsArr = Array.isArray(preset?.questions) ? preset.questions : [];
    const currentIdx = Number(session.current_question_idx ?? 0);
    const currentQ = questionsArr[currentIdx];
    if (!currentQ) return NextResponse.json({ error: 'Nincs több kérdés.' }, { status: 400 });

    const targetWord = String(currentQ.word).toUpperCase().trim();
    const cleanGuess = String(guess).toUpperCase().trim();

    if (cleanGuess.length !== targetWord.length) {
      return NextResponse.json({ error: `A szónak pontosan ${targetWord.length} betűsnek kell lennie!` }, { status: 400 });
    }

    const colors = evaluateWordle(cleanGuess, targetWord);
    const isCorrect = cleanGuess === targetWord;
    const safeElapsed = Math.max(0, Math.floor(Number(elapsedSec ?? 0)));

    await supabase.from('guess_logs').insert({
      session_id: session.id,
      user_id: session.user_id,
      question_idx: currentIdx,
      target_word: targetWord,
      guessed_word: cleanGuess,
      is_correct: isCorrect,
      elapsed_sec: safeElapsed,
    });

    const { count } = await supabase
      .from('guess_logs')
      .select('*', { count: 'exact', head: true })
      .eq('session_id', session.id)
      .eq('question_idx', currentIdx);

    const outOfAttempts = !isCorrect && (count || 0) >= Number(preset.max_attempts || 6);
    let nextIdx = currentIdx;
    let newScore = Number(session.score || 0);
    let newPos = Number(session.board_position || 0);
    let newStatus = session.status || 'IN_PROGRESS';

    if (isCorrect) {
      newScore += 100;
      newPos += 3;
      nextIdx += 1;
    } else if (outOfAttempts) {
      nextIdx += 1;
    }

    const timeLimit = Number(preset.time_limit_sec || 0);
    const remaining = Math.max(0, timeLimit - safeElapsed);

    if (nextIdx >= questionsArr.length) {
      newStatus = 'FINISHED';
      if (session.mode === 'EDE') {
        newScore += Math.round(remaining * Number(preset.time_bonus_multiplier || 0));
      }
    }

    const { data: updatedSession } = await supabase
      .from('game_sessions')
      .update({
        current_question_idx: nextIdx,
        score: newScore,
        board_position: newPos,
        status: newStatus,
        time_remaining_sec: remaining,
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
    const questionsArr = Array.isArray(preset?.questions) ? preset.questions : [];
    const currentIdx = Number(session.current_question_idx ?? 0);
    const currentQ = questionsArr[currentIdx];

    if (!currentQ) {
      return NextResponse.json({ error: 'Nincs aktív kérdés a hinthez.' }, { status: 400 });
    }

    const hintCost = Number(preset.hint_cost || 0);
    const currentScore = Number(session.score || 0);
    const currentPos = Number(session.board_position || 0);
    const currentHints = Number(session.hints_used || 0);

    if (session.mode === 'EDE') {
      if (currentScore < hintCost) {
        return NextResponse.json({ error: `Nincs elég pontod! (${hintCost} pont kell)` }, { status: 400 });
      }
      const { data: updated } = await supabase
        .from('game_sessions')
        .update({ score: currentScore - hintCost, hints_used: currentHints + 1 })
        .eq('id', session.id)
        .select()
        .single();
      return NextResponse.json({ hint: currentQ.hint, session: updated });
    } else {
      if (currentPos < 1 && currentScore < hintCost) {
        return NextResponse.json({ error: 'Nincs elég energiád vagy meződ a hinthez!' }, { status: 400 });
      }
      const newPos = Math.max(0, currentPos - 1);
      const newScore = Math.max(0, currentScore - hintCost);
      const { data: updated } = await supabase
        .from('game_sessions')
        .update({ board_position: newPos, score: newScore, hints_used: currentHints + 1 })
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
