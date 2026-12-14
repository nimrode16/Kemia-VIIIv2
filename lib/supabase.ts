type Filter = { col: string; op: string; val: unknown };

class QueryBuilder {
  private table: string;
  private action: 'select' | 'insert' | 'update' | 'delete' = 'select';
  private filters: Filter[] = [];
  private values: unknown = undefined;
  private orderBy?: { col: string; ascending: boolean };
  private isSingle = false;
  private isMaybeSingle = false;

  constructor(table: string) {
    this.table = table;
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
    const res = await fetch('/api/db', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        table: this.table,
        action: this.action,
        filters: this.filters,
        values: this.values,
        orderBy: this.orderBy,
        single: this.isSingle,
        maybeSingle: this.isMaybeSingle,
      }),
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

export const supabase = {
  from(table: string) {
    return new QueryBuilder(table);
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