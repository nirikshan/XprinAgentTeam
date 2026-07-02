import knexFactory from 'knex';
import fs from 'node:fs';
import path from 'node:path';
import { config } from '../config.js';

function buildKnex() {
  if (config.db.client === 'mariadb') {
    return knexFactory({
      client: 'mysql2',
      connection: {
        host: config.db.host,
        port: config.db.port,
        user: config.db.user,
        password: config.db.password,
        database: config.db.database,
        timezone: 'Z',
      },
      pool: { min: 2, max: 10 },
    });
  }
  fs.mkdirSync(path.dirname(config.db.file), { recursive: true });
  return knexFactory({
    client: 'better-sqlite3',
    connection: { filename: config.db.file },
    useNullAsDefault: true,
    pool: {
      afterCreate: (conn, done) => {
        conn.pragma('journal_mode = WAL');
        conn.pragma('foreign_keys = ON');
        done(null, conn);
      },
    },
  });
}

export const db = buildKnex();
export const now = () => new Date().toISOString().slice(0, 19).replace('T', ' ');
export const uid = () => crypto.randomUUID();
