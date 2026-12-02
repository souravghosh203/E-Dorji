import test from 'node:test';
import assert from 'node:assert/strict';
import { postgresPlaceholders } from '../src/sql.js';

test('converts SQLite placeholders to PostgreSQL parameters', () => {
  assert.equal(postgresPlaceholders('SELECT * FROM users WHERE id=? AND lower(email)=?'), 'SELECT * FROM users WHERE id=$1 AND lower(email)=$2');
});

test('does not treat question marks inside quoted SQL strings as parameters', () => {
  assert.equal(postgresPlaceholders("SELECT '?' AS mark, \"?\" AS ident WHERE id=?"), "SELECT '?' AS mark, \"?\" AS ident WHERE id=$1");
});

test('creates a fresh parameter sequence for each SQL statement', () => {
  assert.equal(postgresPlaceholders('UPDATE x SET a=?; UPDATE y SET b=?'), 'UPDATE x SET a=$1; UPDATE y SET b=$2');
});
