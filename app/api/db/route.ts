type Filter = { col: string; op: string; val: unknown };
type Row = Record<string, unknown>;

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

async function readServerDb(): Promise<{ db: DatabaseSchema; sha?: string }> {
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

async function writeServerDb(db: DatabaseSchema, sha?: string, message = 'Update arena data') {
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

function applyFilters(rows: Row[], filters: Filter[]) {
  return rows.filter((row) =>
    filters.every((f) => {
      if (f.op === 'eq') return row[f.col] === f.val;
      if (f.op === 'neq') return row[f.col] !== f.val;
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

async function runQueryOnServer(payload: {
  table: string;
  action: 'select' | 'insert' | 'update' | 'delete';
  filters?: Filter[];
  values?: unknown;
  orderBy?: { col: string; ascending: boolean };
  single?: boolean;
  maybeSingle?: boolean;
}) {
  const tableKey = payload.table as keyof DatabaseSchema;
  const filters = payload.filters || [];

  for (let attempt = 0; attempt < 4; attempt++) {
    const { db, sha } = await readServerDb();
    const tableRows = db[tableKey] || [];

    if (payload.action === 'select') {
      let result = applyFilters(tableRows, filters);
      if (payload.orderBy?.col) {
        const { col, ascending } = payload.orderBy;
        result = [...result].sort((a, b) => {
          const av = a[col];
          const bv = b[col];
          if (av === bv) return 0;
          if (av === undefined || av === null) return 1;
          if (bv === undefined || bv === null) return -1;
          return ascending ? (av > bv ? 1 : -1) : av < bv ? 1 : -1;
        });
      }
      result = attachRelations(payload.table, result, db);

      if (payload.single) {
        if (result.length === 0) {
          return { data: null, error: { message: 'Nincs találat' } };
        }
        return { data: result[0], error: null };
      }
      if (payload.maybeSingle) {
        return { data: result[0] || null, error: null };
      }
      return { data: result, error: null };
    }

    if (payload.action === 'insert') {
      const rawVals = payload.values;
      const incoming = (Array.isArray(rawVals) ? rawVals : [rawVals || {}]) as Row[];
      const inserted: Row[] = [];

      for (const item of incoming) {
        if (tableKey === 'users' && item.username) {
          const exists = tableRows.some(
            (u) => String(u.username).toLowerCase() === String(item.username).trim().toLowerCase()
          );
          if (exists) {
            return { data: null, error: { message: 'Ez a felhasználónév már foglalt!' } };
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

      db[tableKey] = tableRows;
      try {
        await writeServerDb(db, sha, `Insert into ${payload.table}`);
        const out = payload.single || payload.maybeSingle ? inserted[0] || null : inserted;
        return { data: out, error: null };
      } catch (err) {
        if (attempt < 3 && String(err).includes('409')) continue;
        throw err;
      }
    }

    if (payload.action === 'update') {
      const patch = (payload.values || {}) as Row;
      const updated: Row[] = [];

      db[tableKey] = tableRows.map((row) => {
        const match = applyFilters([row], filters).length > 0;
        if (!match) return row;
        const next = { ...row, ...patch };
        updated.push(next);
        return next;
      });

      try {
        await writeServerDb(db, sha, `Update ${payload.table}`);
        const out = payload.single || payload.maybeSingle ? updated[0] || null : updated;
        return { data: out, error: null };
      } catch (err) {
        if (attempt < 3 && String(err).includes('409')) continue;
        throw err;
      }
    }

    if (payload.action === 'delete') {
      db[tableKey] = tableRows.filter((row) => applyFilters([row], filters).length === 0);
      try {
        await writeServerDb(db, sha, `Delete from ${payload.table}`);
        return { data: null, error: null };
      } catch (err) {
        if (attempt < 3 && String(err).includes('409')) continue;
        throw err;
      }
    }
  }

  return { data: null, error: { message: 'Túl sok párhuzamos mentés, próbáld újra!' } };
}

class QueryBuilder {
  private table: string;
  private action: 'select' | 'insert' | 'update' | 'delete' = 'select';
  private filters: Filter[] = [];
  private values: unknown = undefined;
  private orderBy?: { col: string; ascending: boolean };
  private isSingle = false;
  private isMaybeSingle = false;
  private serverMode: boolean;

  constructor(table: string, serverMode = false) {
    this.table = table;
    this.serverMode = serverMode;
  }

  select(_columns?: string) {
    if (this.action !== 'insert' && this.action !== 'update') {
      this.action = 'select';
    }
    return this;
  }

  insert(values: unknown) {
    this.action = 'insert';
    this.values = values;
    return this;
  }

  update(values: unknown) {
    this.action = 'update';
    this.values = values;
    return this;
  }

  delete() {
    this.action = 'delete';
    return this;
  }

  eq(col: string, val: unknown) {
    this.filters.push({ col, op: 'eq', val });
    return this;
  }

  neq(col: string, val: unknown) {
    this.filters.push({ col, op: 'neq', val });
    return this;
  }

  order(col: string, opts?: { ascending?: boolean }) {
    this.orderBy = { col, ascending: opts?.ascending ?? true };
    return this;
  }

  single() {
    this.isSingle = true;
    return this;
  }

  maybeSingle() {
    this.isMaybeSingle = true;
    return this;
  }

  private async execute() {
    const payload = {
      table: this.table,
      action: this.action,
      filters: this.filters,
      values: this.values,
      orderBy: this.orderBy,
      single: this.isSingle,
      maybeSingle: this.isMaybeSingle,
    };

    if (this.serverMode || typeof window === 'undefined') {
      try {
        return await runQueryOnServer(payload);
      } catch (err) {
        return { data: null, error: { message: err instanceof Error ? err.message : String(err) } };
      }
    }

    const res = await fetch('/api/db', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    return res.json();
  }

  then<TResult1 = unknown, TResult2 = never>(
    onfulfilled?: ((value: { data: any; error: any }) => TResult1 | PromiseLike<TResult1>) | null,
    onrejected?: ((reason: unknown) => TResult2 | PromiseLike<TResult2>) | null
  ): Promise<TResult1 | TResult2> {
    return this.execute().then(onfulfilled, onrejected);
  }
}

function createClient(serverMode: boolean) {
  return {
    from(table: string) {
      return new QueryBuilder(table, serverMode);
    },
    channel(_name: string) {
      const dummyChannel = {
        on(_event: string, _filter: unknown, _callback?: unknown) {
          return dummyChannel;
        },
        subscribe(_callback?: unknown) {
          return dummyChannel;
        },
        unsubscribe() {
          return Promise.resolve('ok');
        },
      };
      return dummyChannel;
    },
    removeChannel(_channel: unknown) {
      return Promise.resolve('ok');
    },
  };
}

export const supabase = createClient(false);

export function getServerSupabase() {
  return createClient(true);
}