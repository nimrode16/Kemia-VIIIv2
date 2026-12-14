import { NextRequest, NextResponse } from 'next/server';

type Row = Record<string, unknown>;

interface Filter {
  col: string;
  op: 'eq' | 'neq' | 'ilike' | string;
  val: unknown;
}

interface DatabaseSchema {
  users: Row[];
  game_presets: Row[];
  game_sessions: Row[];
  guess_logs: Row[];
}

const DEFAULT_DB: DatabaseSchema = {
  users: [
    {
      id: 'c3c995b7-dffe-440f-b79e-ecba87afd101',
      username: 'Admin',
      pin_code: '9999',
      is_admin: true,
      created_at: new Date().toISOString(),
    },
  ],
  game_presets: [],
  game_sessions: [],
  guess_logs: [],
};

const DB_PATH = 'data/arena-db.json';

function getGitHubConfig() {
  const token = process.env.GITHUB_TOKEN;
  const owner = process.env.GITHUB_OWNER || 'nimrode16';
  const repo = process.env.GITHUB_REPO || 'Kemia-VIIIv2';
  const branch = process.env.GITHUB_BRANCH || 'main';
  return { token, owner, repo, branch };
}

async function readDbFromGitHub(): Promise<{ db: DatabaseSchema; sha?: string }> {
  const { token, owner, repo, branch } = getGitHubConfig();
  if (!token) {
    throw new Error('Hiányzik a GITHUB_TOKEN környezeti változó a Vercelből!');
  }

  const url = `https://api.github.com/repos/${owner}/${repo}/contents/${DB_PATH}?ref=${branch}`;
  const res = await fetch(url, {
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/vnd.github+json',
    },
    cache: 'no-store',
  });

  if (res.status === 404) {
    return { db: structuredClone(DEFAULT_DB), sha: undefined };
  }

  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`GitHub olvasási hiba (${res.status}): ${errText}`);
  }

  const json = await res.json();
  const decoded = Buffer.from(json.content, 'base64').toString('utf-8');
  const parsed = JSON.parse(decoded) as Partial<DatabaseSchema>;

  return {
    db: {
      users: parsed.users || structuredClone(DEFAULT_DB.users),
      game_presets: parsed.game_presets || [],
      game_sessions: parsed.game_sessions || [],
      guess_logs: parsed.guess_logs || [],
    },
    sha: json.sha,
  };
}

async function writeDbToGitHub(db: DatabaseSchema, sha?: string, message = 'Update arena data') {
  const { token, owner, repo, branch } = getGitHubConfig();
  if (!token) {
    throw new Error('Hiányzik a GITHUB_TOKEN környezeti változó!');
  }

  const url = `https://api.github.com/repos/${owner}/${repo}/contents/${DB_PATH}`;
  const content = Buffer.from(JSON.stringify(db, null, 2), 'utf-8').toString('base64');

  const body: Record<string, unknown> = {
    message,
    content,
    branch,
  };
  if (sha) body.sha = sha;

  const res = await fetch(url, {
    method: 'PUT',
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/vnd.github+json',
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(body),
  });

  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`GitHub írási hiba (${res.status}): ${errText}`);
  }
}

function matchLike(actual: unknown, pattern: unknown): boolean {
  const str = String(actual ?? '').toLowerCase();
  const pat = String(pattern ?? '').toLowerCase();
  const escaped = pat.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/%/g, '.*').replace(/_/g, '.');
  return new RegExp(`^${escaped}$`, 'i').test(str);
}

function applyFilters(rows: Row[], filters: Filter[]) {
  return rows.filter((row) =>
    filters.every((f) => {
      if (f.op === 'eq') return row[f.col] === f.val;
      if (f.op === 'neq') return row[f.col] !== f.val;
      if (f.op === 'ilike') return matchLike(row[f.col], f.val);
      return true;
    })
  );
}

function attachRelations(table: string, rows: Row[], db: DatabaseSchema): Row[] {
  if (table !== 'game_sessions') return rows;
  return rows.map((session) => {
    const user = db.users.find((u) => u.id === session.user_id) || null;
    const preset = db.game_presets.find((p) => p.id === session.preset_id) || null;
    return {
      ...session,
      users: user ? { username: user.username } : null,
      game_presets: preset ? { name: preset.name, questions: preset.questions } : null,
    };
  });
}

export async function POST(req: NextRequest) {
  try {
    const payload = await req.json();
    const {
      table,
      action,
      filters = [],
      values,
      orderBy,
      limitCount,
      headOnly = false,
      single = false,
      maybeSingle = false,
    } = payload as {
      table: keyof DatabaseSchema;
      action: 'select' | 'insert' | 'update' | 'delete';
      filters?: Filter[];
      values?: Row | Row[];
      orderBy?: { col: string; ascending: boolean };
      limitCount?: number;
      headOnly?: boolean;
      single?: boolean;
      maybeSingle?: boolean;
    };

    for (let attempt = 0; attempt < 4; attempt++) {
      const { db, sha } = await readDbFromGitHub();
      const tableRows = db[table] || [];

      if (action === 'select') {
        let result = applyFilters(tableRows, filters);
        if (orderBy?.col) {
          const { col, ascending } = orderBy;
          result = [...result].sort((a, b) => {
            const av = a[col];
            const bv = b[col];
            if (av === bv) return 0;
            if (av === undefined || av === null) return 1;
            if (bv === undefined || bv === null) return -1;
            return ascending ? (av > bv ? 1 : -1) : av < bv ? 1 : -1;
          });
        }
        const totalCount = result.length;
        if (typeof limitCount === 'number' && limitCount >= 0) {
          result = result.slice(0, limitCount);
        }
        result = attachRelations(table, result, db);

        if (single) {
          if (result.length === 0) {
            return NextResponse.json({ data: null, error: { message: 'Nincs találat' }, count: 0 });
          }
          return NextResponse.json({ data: result[0], error: null, count: totalCount });
        }
        if (maybeSingle) {
          return NextResponse.json({ data: result[0] || null, error: null, count: totalCount });
        }
        return NextResponse.json({
          data: headOnly ? [] : result,
          error: null,
          count: totalCount,
        });
      }

      if (action === 'insert') {
        const incoming = Array.isArray(values) ? values : [values || {}];
        const inserted: Row[] = [];

        for (const item of incoming) {
          if (table === 'users' && item.username) {
            const exists = tableRows.some(
              (u) => String(u.username).toLowerCase() === String(item.username).trim().toLowerCase()
            );
            if (exists) {
              return NextResponse.json({
                data: null,
                error: { message: 'Ez a felhasználónév már foglalt!' },
                count: null,
              });
            }
          }

          const newRow: Row = {
            id: crypto.randomUUID(),
            created_at: new Date().toISOString(),
            ...item,
          };
          tableRows.push(newRow);
          inserted.push(newRow);
        }

        db[table] = tableRows;
        try {
          await writeDbToGitHub(db, sha, `Insert into ${table}`);
          const out = single || maybeSingle ? inserted[0] || null : inserted;
          return NextResponse.json({ data: out, error: null, count: inserted.length });
        } catch (err) {
          if (attempt < 3 && String(err).includes('409')) continue;
          throw err;
        }
      }

      if (action === 'update') {
        const patch = (values || {}) as Row;
        const updated: Row[] = [];

        db[table] = tableRows.map((row) => {
          const match = applyFilters([row], filters).length > 0;
          if (!match) return row;
          const next = { ...row, ...patch };
          updated.push(next);
          return next;
        });

        try {
          await writeDbToGitHub(db, sha, `Update ${table}`);
          const out = single || maybeSingle ? updated[0] || null : updated;
          return NextResponse.json({ data: out, error: null, count: updated.length });
        } catch (err) {
          if (attempt < 3 && String(err).includes('409')) continue;
          throw err;
        }
      }

      if (action === 'delete') {
        db[table] = tableRows.filter((row) => applyFilters([row], filters).length === 0);
        try {
          await writeDbToGitHub(db, sha, `Delete from ${table}`);
          return NextResponse.json({ data: null, error: null, count: null });
        } catch (err) {
          if (attempt < 3 && String(err).includes('409')) continue;
          throw err;
        }
      }
    }

    return NextResponse.json({
      data: null,
      error: { message: 'Túl sok párhuzamos mentés, próbáld újra!' },
      count: null,
    });
  } catch (err) {
    return NextResponse.json(
      { data: null, error: { message: err instanceof Error ? err.message : String(err) }, count: null },
      { status: 500 }
    );
  }
}