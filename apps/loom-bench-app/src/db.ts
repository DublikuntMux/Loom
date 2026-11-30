import {open, type NitroSQLiteConnection} from 'react-native-nitro-sqlite';
import {api, type Note, type Page} from './api';

// The offline store: notes are synced from the server once, then every launch reads them from
// SQLite (the way an offline-first notes app lists its data).
let db: NitroSQLiteConnection | null = null;
function getDb(): NitroSQLiteConnection {
  if (!db) {
    db = open({name: 'loom-bench.db'});
    db.execute(
      'CREATE TABLE IF NOT EXISTS notes (id INTEGER PRIMARY KEY, notebook INTEGER, title TEXT, body TEXT, updatedAt INTEGER, pinned INTEGER, tags TEXT)',
    );
    db.execute('CREATE INDEX IF NOT EXISTS notes_notebook ON notes (notebook, updatedAt)');
  }
  return db;
}

export function noteCount(): number {
  return Number(getDb().execute('SELECT COUNT(*) AS c FROM notes').rows?._array[0]?.c ?? 0);
}

export async function syncNotes(): Promise<number> {
  const d = getDb();
  if (noteCount() >= 1500) {
    return noteCount();
  }
  let cursor: string | null = '0';
  while (cursor !== null) {
    const page: Page<Note> = await api<Page<Note>>(`/notes?limit=200&cursor=${cursor}`);
    await d.executeBatchAsync(
      page.items.map(n => ({
        query: 'INSERT OR REPLACE INTO notes VALUES (?,?,?,?,?,?,?)',
        params: [n.id, n.notebook, n.title, n.body, n.updatedAt, n.pinned ? 1 : 0, n.tags.join(',')],
      })),
    );
    cursor = page.nextCursor;
  }
  return noteCount();
}

export function queryNotes(notebook: number, limit = 200): Note[] {
  const res = getDb().execute(
    'SELECT * FROM notes WHERE notebook = ? ORDER BY pinned DESC, updatedAt DESC LIMIT ?',
    [notebook, limit],
  );
  return (res.rows?._array ?? []).map(r => ({
    id: Number(r.id),
    notebook: Number(r.notebook),
    title: String(r.title),
    body: String(r.body),
    updatedAt: Number(r.updatedAt),
    pinned: !!r.pinned,
    tags: String(r.tags || '').split(',').filter(Boolean),
  }));
}
