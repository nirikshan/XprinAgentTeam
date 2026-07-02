import dotenv from 'dotenv';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.resolve(__dirname, '../../../.env') });
dotenv.config(); // also allow a local .env next to the API

const env = (key, fallback) => process.env[key] ?? fallback;

export const config = {
  port: Number(env('PORT', 4000)),
  nodeEnv: env('NODE_ENV', 'development'),
  db: {
    client: env('DB_CLIENT', 'sqlite'),
    file: env('DB_FILE', path.resolve(__dirname, '../data/xprin.sqlite')),
    host: env('DB_HOST', '127.0.0.1'),
    port: Number(env('DB_PORT', 3306)),
    user: env('DB_USER', 'xprin'),
    password: env('DB_PASSWORD', 'xprin'),
    database: env('DB_NAME', 'xprin'),
  },
  jwtSecret: env('JWT_SECRET', 'dev-jwt-secret-change-me'),
  // 32-byte hex key used to encrypt provider API keys & connection tokens at rest
  masterKey: env('MASTER_KEY', '00'.repeat(32)),
  accessTokenTtl: '15m',
  refreshTokenTtlDays: 30,
  adminEmail: env('ADMIN_EMAIL', 'admin@xprin.io'),
  adminPassword: env('ADMIN_PASSWORD', 'admin1234'),
  providerKeys: {
    anthropic: env('ANTHROPIC_API_KEY', ''),
    openai: env('OPENAI_API_KEY', ''),
    gemini: env('GEMINI_API_KEY', ''),
    deepseek: env('DEEPSEEK_API_KEY', ''),
  },
  // 1 credit == $0.001 of provider cost by default (admin-configurable per plan)
  usdPerCredit: 0.001,
  scheduler: { tickMs: 5000 },
  queue: { tickMs: 1500, concurrency: 4 },
};
