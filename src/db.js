import pg from 'pg';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { postgresPlaceholders } from './sql.js';

const { Pool } = pg;
const envFile = resolve(process.cwd(), '.env');
if (existsSync(envFile)) for (const line of readFileSync(envFile, 'utf8').split(/\r?\n/)) {
  const match = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
  if (match && process.env[match[1]] === undefined) process.env[match[1]] = match[2].replace(/^(?:"([\s\S]*)"|'([\s\S]*)')$/, (_, doubleQuoted, singleQuoted) => doubleQuoted ?? singleQuoted);
}
const connectionString = process.env.DATABASE_URL;
if (!connectionString) throw new Error('DATABASE_URL is required. Configure the Supabase PostgreSQL connection string before starting the server.');

export const pool = new Pool({
  connectionString,
  ssl: process.env.DATABASE_SSL === 'disable' ? false : { rejectUnauthorized: false },
  max: Number(process.env.PG_POOL_MAX || 5),
  idleTimeoutMillis: 30_000,
  connectionTimeoutMillis: 15_000,
});

export const db = {
  prepare(sql) {
    const text = postgresPlaceholders(sql);
    return {
      async get(...values) { const result = await pool.query(text, values); return result.rows[0]; },
      async all(...values) { const result = await pool.query(text, values); return result.rows; },
      async run(...values) { const result = await pool.query(text, values); return { changes: result.rowCount, lastInsertRowid: null }; },
    };
  },
  async exec(sql) { return pool.query(sql); },
  async transaction(callback) {
    const client = await pool.connect();
    const tx = {
      prepare(sql) {
        const text = postgresPlaceholders(sql);
        return {
          async get(...values) { const result = await client.query(text, values); return result.rows[0]; },
          async all(...values) { const result = await client.query(text, values); return result.rows; },
          async run(...values) { const result = await client.query(text, values); return { changes: result.rowCount, lastInsertRowid: null }; },
        };
      },
    };
    try {
      await client.query('BEGIN');
      const value = await callback(tx);
      await client.query('COMMIT');
      return value;
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally { client.release(); }
  },
  async close() { await pool.end(); },
};
