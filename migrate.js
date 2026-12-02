const fs = require('fs');
const path = require('path');
const pool = require('./db');
(async () => {
 const client = await pool.connect();
 try {
  await client.query(`CREATE TABLE IF NOT EXISTS schema_migrations(version VARCHAR(100) PRIMARY KEY, applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW())`);
  const files = fs.readdirSync(path.join(__dirname,'migrations')).filter(x => /^\d+.*\.sql$/.test(x) && !x.includes('seed')).sort();
  for (const file of files) {
   const version = file.replace('.sql','');
   const exists = await client.query('SELECT 1 FROM schema_migrations WHERE version=$1',[version]);
   if (exists.rowCount) { console.log('Already applied:',version); continue; }
   await client.query('BEGIN');
   try {
    await client.query(fs.readFileSync(path.join(__dirname,'migrations',file),'utf8'));
    await client.query('INSERT INTO schema_migrations(version) VALUES($1) ON CONFLICT DO NOTHING',[version]);
    await client.query('COMMIT'); console.log('Migration applied:',version);
   } catch(e) { await client.query('ROLLBACK'); throw e; }
  }
 } catch(e) { console.error('Migration failed:',e.message); process.exitCode=1; }
 finally { client.release(); await pool.end(); }
})();
