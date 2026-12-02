require('dotenv').config();
const bcrypt = require('bcrypt');
const pool = require('./db');

async function main() {
  const email = 'admin@dropshiphub.com';
  const password = 'Admin12345!';
  const hash = await bcrypt.hash(password, 12);
  try {
    await pool.query(`INSERT INTO users(full_name,email,password_hash)
      VALUES($1,$2,$3) ON CONFLICT(email) DO UPDATE
      SET full_name=EXCLUDED.full_name,password_hash=EXCLUDED.password_hash`,
      ['Admin DropshipHub', email, hash]);
    console.log('Demo account ready:', email);
  } finally {
    await pool.end();
  }
}
main().catch(err => {console.error('Could not create demo account:',err.message);process.exitCode=1;});
