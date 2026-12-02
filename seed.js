const fs=require('fs'); const path=require('path'); const pool=require('./db');
(async()=>{try{await pool.query(fs.readFileSync(path.join(__dirname,'migrations','002_seed_data.sql'),'utf8'));console.log('Seed applied successfully');}catch(e){console.error(e);process.exitCode=1;}finally{await pool.end();}})();
