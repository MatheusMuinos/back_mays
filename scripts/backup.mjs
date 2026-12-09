import { backupDatabase } from '../src/services/backup.mjs';

console.log(`Backup criado: ${backupDatabase()}`);
console.log('Copie também a pasta de imagens enviadas (uploads) para um local seguro.');
