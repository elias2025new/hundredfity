import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { Pool } from 'pg';

const databaseUrl = process.env.DATABASE_URL?.trim();
if (!databaseUrl) {
  console.error('Missing DATABASE_URL environment variable.');
  process.exit(1);
}

const sqlPath = resolve(process.cwd(), 'migrations/0001_init.sql');
const sql = readFileSync(sqlPath, 'utf8');

const isLocal =
  databaseUrl.includes('localhost') || databaseUrl.includes('127.0.0.1');

const pool = new Pool({
  connectionString: databaseUrl,
  ssl: isLocal ? false : { rejectUnauthorized: false },
});

try {
  await pool.query(sql);
  console.log('Migration 0001_init.sql applied successfully.');
} finally {
  await pool.end();
}
