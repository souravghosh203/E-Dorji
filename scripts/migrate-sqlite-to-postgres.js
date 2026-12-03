import { DatabaseSync } from 'node:sqlite';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { stdin, stdout } from 'node:process';
import { createHash } from 'node:crypto';
import { db, pool } from '../src/db.js';
import { checkStorage, uploadImage } from '../src/storage.js';

const tables = [
  { name: 'users', key: ['id'], columns: ['id','name','email','phone','city','address','salt','password_hash','is_admin','is_demo','tailor_suspended','avatar_type','avatar_path','created_at'], bools: ['is_admin','is_demo','tailor_suspended'], image: { bytes: 'avatar_data', type: 'avatar_type', path: 'avatar_path', pathFor: (row, bytes) => `avatars/${row.id}/migrated-${createHash('sha256').update(bytes).digest('hex').slice(0,16)}` } },
  { name: 'sessions', key: ['token_hash'], columns: ['token_hash','user_id','expires_at','created_at'] },
  { name: 'tailor_applications', key: ['id'], columns: ['id','user_id','experience','specialties','workshop','portfolio','introduction','status','review_message','internal_note','submitted_at','reviewed_at'] },
  { name: 'tailor_profiles', key: ['user_id'], columns: ['user_id','shop_name','biography','services','portfolio','availability','public','verification'], bools: ['public'] },
  { name: 'orders', key: ['id'], columns: ['id','customer_id','tailor_name','garment','fabric_provider','budget','needed_by','notes','design','status','created_at','updated_at'], optionalDefaults: { fabric_provider: 'own' } },
  { name: 'saved_tailors', key: ['user_id','tailor_name'], columns: ['user_id','tailor_name','created_at'] },
  { name: 'measurements', key: ['user_id'], columns: ['user_id','values_json','updated_at'] },
  { name: 'notification_preferences', key: ['user_id'], columns: ['user_id','preferences_json','updated_at'] },
  { name: 'notifications', key: ['id'], columns: ['id','user_id','kind','message','created_at','read_at'] },
  { name: 'password_resets', key: ['email'], columns: ['email','code_hash','expires_at','attempts'] },
  { name: 'audit_logs', key: ['id'], columns: ['id','actor_id','action','subject_id','created_at'] },
  { name: 'featured_work', key: ['id'], columns: ['id','payload','created_at'] },
  { name: 'featured_images', key: ['item_id'], columns: ['item_id','content_type','object_path'], image: { bytes: 'data', type: 'content_type', path: 'object_path', pathFor: (row, bytes) => `featured-work/${row.item_id}/migrated-${createHash('sha256').update(bytes).digest('hex').slice(0,16)}` } },
  { name: 'ready_made_products', key: ['id'], columns: ['id','user_id','title','category','description','price','time','image_type','image_path','created_at','updated_at'], image: { bytes: 'image_data', type: 'image_type', path: 'image_path', pathFor: (row, bytes) => `ready-made/${row.id}/migrated-${createHash('sha256').update(bytes).digest('hex').slice(0,16)}` } },
  { name: 'app_settings', key: ['key'], columns: ['key','value'] },
];

const args = process.argv.slice(2);
const apply = args.includes('--apply');
const sqlitePath = resolve(args.find(value => !value.startsWith('--')) || process.env.E_DORJI_SQLITE_PATH || 'data/e-dorji.sqlite');
if (!existsSync(sqlitePath)) throw new Error(`SQLite file not found: ${sqlitePath}`);

const sqlite = new DatabaseSync(sqlitePath, { readOnly: true });
const integrity = sqlite.prepare('PRAGMA integrity_check').get();
if (integrity.integrity_check !== 'ok') throw new Error('SQLite integrity_check failed; stop and preserve this backup before proceeding.');
if (sqlite.prepare('PRAGMA foreign_key_check').all().length) throw new Error('SQLite foreign_key_check found orphaned records; stop and resolve them before migrating.');
const source = new Map();
for (const table of tables) {
  const present = sqlite.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name=?").get(table.name);
  if (!present) throw new Error(`Required SQLite table is missing: ${table.name}`);
  const actual = new Set(sqlite.prepare(`PRAGMA table_info("${table.name}")`).all().map(column => column.name));
  if (table.image) for (const column of [table.image.bytes, table.image.type]) if (!actual.has(column)) throw new Error(`Required image column ${table.name}.${column} is missing from the SQLite source.`);
  for (const column of table.columns) if (!actual.has(column) && !(table.image && column === table.image.path) && !(table.optionalDefaults && column in table.optionalDefaults)) {
    // Object-path columns are created only in PostgreSQL; source SQLite stores the corresponding image bytes.
    if (column !== table.image?.path) throw new Error(`Required column ${table.name}.${column} is missing from the SQLite source.`);
  }
  const rows = sqlite.prepare(`SELECT * FROM "${table.name}"`).all();
  source.set(table.name, rows);
}
const check = await pool.query('SELECT current_database() AS connected');
await checkStorage();
console.log(`SQLite source: ${sqlitePath}`);
console.log(`PostgreSQL connection: available (${check.rows[0].connected})`);
console.log(`Mode: ${apply ? 'APPLY requested; confirmation required' : 'DRY RUN (read only)'}`);

const destinationCounts = new Map();
for (const table of tables) {
  const result = await pool.query(`SELECT COUNT(*)::bigint AS count FROM "${table.name}"`);
  destinationCounts.set(table.name, Number(result.rows[0].count));
  console.log(`${table.name}: source ${source.get(table.name).length}, destination before ${destinationCounts.get(table.name)}`);
}

if (!apply) {
  console.log('Dry run complete. No PostgreSQL rows or Storage objects were changed.');
  sqlite.close(); await db.close();
  process.exit(0);
}

const prompt = createInterface({ input: stdin, output: stdout });
const confirmation = await prompt.question('Type MIGRATE to copy the source data. Anything else cancels: ');
prompt.close();
if (confirmation !== 'MIGRATE') {
  console.log('Migration cancelled; the SQLite source was not changed.');
  sqlite.close(); await db.close(); process.exit(0);
}

// Upload image objects first. The source SQLite file remains read-only and untouched.
const imagePaths = new Map();
for (const table of tables.filter(entry => entry.image)) {
  for (const row of source.get(table.name)) {
    const bytes = row[table.image.bytes];
    if (!bytes || bytes.length === 0) { imagePaths.set(`${table.name}:${row[table.key[0]]}`, null); continue; }
    const type = row[table.image.type];
    const jpeg = type === 'image/jpeg' && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
    const png = type === 'image/png' && Buffer.from(bytes).subarray(0, 8).equals(Buffer.from([0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a]));
    const webp = type === 'image/webp' && Buffer.from(bytes).toString('ascii', 0, 4) === 'RIFF' && Buffer.from(bytes).toString('ascii', 8, 12) === 'WEBP';
    if (bytes.length > 3 * 1024 * 1024 || !(jpeg || png || webp)) throw new Error(`Image validation failed in SQLite table ${table.name}; no database rows have been written.`);
    const path = table.image.pathFor(row, bytes);
    await uploadImage(path, type, bytes);
    imagePaths.set(`${table.name}:${row[table.key[0]]}`, path);
  }
}

const client = await pool.connect();
try {
  await client.query('BEGIN');
  for (const table of tables) {
    let copied = 0;
    for (const sourceRow of source.get(table.name)) {
      const row = { ...sourceRow };
      for (const [field, fallback] of Object.entries(table.optionalDefaults || {})) row[field] ??= fallback;
      if (table.image) {
        row[table.image.path] = imagePaths.get(`${table.name}:${row[table.key[0]]}`) || null;
        delete row[table.image.bytes];
      }
      for (const field of table.bools || []) row[field] = Boolean(row[field]);
      const fields = table.columns;
      const values = fields.map(field => row[field] ?? null);
      const placeholders = values.map((_, index) => `$${index + 1}`).join(',');
      const conflict = table.key.map(field => `"${field}"`).join(',');
      const result = await client.query(`INSERT INTO "${table.name}" (${fields.map(field => `"${field}"`).join(',')}) VALUES (${placeholders}) ON CONFLICT (${conflict}) DO NOTHING`, values);
      copied += result.rowCount;
    }
    console.log(`${table.name}: inserted ${copied}, source ${source.get(table.name).length}`);
  }
  const orphanChecks = [
    ['sessions', 'user_id', 'users'], ['tailor_applications', 'user_id', 'users'], ['tailor_profiles', 'user_id', 'users'],
    ['orders', 'customer_id', 'users'], ['saved_tailors', 'user_id', 'users'], ['measurements', 'user_id', 'users'],
    ['notification_preferences', 'user_id', 'users'], ['notifications', 'user_id', 'users'], ['audit_logs', 'actor_id', 'users'],
    ['featured_images', 'item_id', 'featured_work'], ['ready_made_products', 'user_id', 'users'],
  ];
  for (const [child, fk, parent] of orphanChecks) {
    const result = await client.query(`SELECT COUNT(*)::bigint AS count FROM "${child}" c LEFT JOIN "${parent}" p ON p.id=c."${fk}" WHERE c."${fk}" IS NOT NULL AND p.id IS NULL`);
    if (Number(result.rows[0].count) > 0) throw new Error(`Foreign-key verification failed for ${child}.${fk}.`);
  }
  for (const table of tables) {
    const result = await client.query(`SELECT COUNT(*)::bigint AS count FROM "${table.name}"`);
    const after = Number(result.rows[0].count);
    if (after < destinationCounts.get(table.name) || after < source.get(table.name).length) throw new Error(`Row-count verification failed for ${table.name}.`);
    for (const sourceRow of source.get(table.name)) {
      const where = table.key.map((field, index) => `"${field}"=$${index + 1}`).join(' AND ');
      const keyValues = table.key.map(field => sourceRow[field]);
      const found = await client.query(`SELECT 1 FROM "${table.name}" WHERE ${where} LIMIT 1`, keyValues);
      if (!found.rowCount) throw new Error(`Key verification failed for ${table.name}.`);
    }
    console.log(`${table.name}: destination after ${after} (source ${source.get(table.name).length})`);
  }
  await client.query('COMMIT');
  console.log('Migration completed. Keep the original SQLite file as a backup until live login and image checks pass.');
} catch (error) {
  await client.query('ROLLBACK');
  throw error;
} finally {
  client.release(); sqlite.close(); await db.close();
}
