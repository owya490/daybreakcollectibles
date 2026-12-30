// A throwaway Postgres (PGlite, in this process) with every migration applied.
import { readFile, readdir } from 'node:fs/promises';
import { PGlite } from '../frontend/node_modules/@electric-sql/pglite/dist/index.js';

const migrations = new URL('./supabase/migrations/', import.meta.url);

// The parts of a Supabase project that the migrations rely on.
const supabase = `
  create role anon; create role authenticated; create role service_role bypassrls;
  create schema auth; create schema storage;
  create table auth.users (id uuid primary key default gen_random_uuid(), email text);
  create function auth.uid() returns uuid language sql stable as
    $$ select nullif(current_setting('test.uid', true), '')::uuid $$;
  create table storage.buckets (id text primary key, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);
  create table storage.objects (id uuid default gen_random_uuid(), bucket_id text, name text);
  alter table storage.objects enable row level security;
  grant usage on schema public, auth, storage to anon, authenticated, service_role;
  alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
  alter default privileges in schema public grant all on functions to anon, authenticated, service_role;
  insert into auth.users (email) values ('inventory@daybreak.invalid'), ('stranger@example.com');
`;

export async function createDatabase() {
  const db = new PGlite();
  await db.exec(supabase);
  for (const file of (await readdir(migrations)).sort()) {
    await db.exec(await readFile(new URL(file, migrations), 'utf8'));
  }

  const rows = async (sql, params) => (await db.query(sql, params)).rows;
  return {
    rows,
    one: async (sql, params) => (await rows(sql, params))[0],
    close: () => db.close(),
    /** Run as a Supabase role, optionally signed in as one of the users above. */
    async as(role, email, task) {
      const [user] = email ? await rows('select id from auth.users where email = $1', [email]) : [];
      await db.query(`select set_config('test.uid', $1, false)`, [user?.id ?? '']);
      await db.exec(`set role ${role}`);
      try {
        return await task();
      } finally {
        await db.exec('reset role');
      }
    },
  };
}
