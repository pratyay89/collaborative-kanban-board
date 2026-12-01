/**
 * Loads `.env` into process.env (Node >= 20.12). Import this module first, before
 * anything that reads configuration. Variables already set in the environment win.
 */
import fs from 'node:fs';

const file = process.env.ENV_FILE ?? '.env';
if (process.env.NODE_ENV !== 'test' && fs.existsSync(file)) {
  process.loadEnvFile(file);
}
