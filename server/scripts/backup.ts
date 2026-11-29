// npm run backup  – writes a consistent copy of the database to data/backups
import { openDb } from '../db/index.js';
import { ensureDefaults } from '../db/seed.js';
import { backupDatabase } from '../scheduler.js';
openDb();
ensureDefaults();
console.log('Backup written:', backupDatabase('cli').file);
