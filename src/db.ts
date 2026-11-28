import { Pool } from 'pg';
import type { Subscriber } from './types.js';

export interface SubscriberStore {
  getSubscriber(chatId: string): Promise<Subscriber | null>;
  upsertSubscriber(
    chatId: string,
    firstName: string,
    joinedAtIso: string,
  ): Promise<{ previousLastSentDay: number | null; subscriber: Subscriber }>;
  markSubscriberInactive(chatId: string): Promise<void>;
  setLastSentDay(chatId: string, day: number): Promise<void>;
  listPendingSubscribersForDay(
    day: number,
    allowOutOfOrderDevOverride?: boolean,
  ): Promise<Subscriber[]>;
}

export const SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS subscribers (
  chat_id TEXT PRIMARY KEY,
  first_name TEXT NOT NULL DEFAULT '',
  joined_at TIMESTAMPTZ NOT NULL,
  active BOOLEAN NOT NULL DEFAULT TRUE,
  last_sent_day INTEGER DEFAULT NULL
);

CREATE INDEX IF NOT EXISTS idx_subscribers_active_last_sent
  ON subscribers (active, last_sent_day);
`;

const pools = new Map<string, Pool>();
const schemaInitialized = new Map<string, Promise<void>>();

function isLocalPostgres(connectionString: string): boolean {
  return (
    connectionString.includes('localhost') ||
    connectionString.includes('127.0.0.1')
  );
}

export function getPool(connectionString: string): Pool {
  let pool = pools.get(connectionString);
  if (!pool) {
    pool = new Pool({
      connectionString,
      max: 3,
      idleTimeoutMillis: 10_000,
      connectionTimeoutMillis: 10_000,
      ssl: isLocalPostgres(connectionString)
        ? false
        : { rejectUnauthorized: false },
    });
    pools.set(connectionString, pool);
  }
  return pool;
}

export async function ensureSchema(connectionString: string): Promise<void> {
  let promise = schemaInitialized.get(connectionString);
  if (!promise) {
    const pool = getPool(connectionString);
    promise = pool
      .query(SCHEMA_SQL)
      .then(() => undefined)
      .catch((error) => {
        schemaInitialized.delete(connectionString);
        throw error;
      });
    schemaInitialized.set(connectionString, promise);
  }
  return promise;
}

function mapRow(row: {
  chat_id: string;
  first_name: string;
  joined_at: string | Date;
  active: boolean;
  last_sent_day: number | null;
}): Subscriber {
  return {
    chat_id: String(row.chat_id),
    first_name: String(row.first_name ?? ''),
    joined_at:
      row.joined_at instanceof Date
        ? row.joined_at.toISOString()
        : String(row.joined_at),
    active: Boolean(row.active),
    last_sent_day:
      row.last_sent_day === null || row.last_sent_day === undefined
        ? null
        : Number(row.last_sent_day),
  };
}

export function createPostgresSubscriberStore(
  connectionString: string,
): SubscriberStore {
  const pool = getPool(connectionString);

  async function ready(): Promise<void> {
    await ensureSchema(connectionString);
  }

  return {
    async getSubscriber(chatId: string): Promise<Subscriber | null> {
      await ready();
      const { rows } = await pool.query(
        `SELECT chat_id, first_name, joined_at, active, last_sent_day
         FROM subscribers
         WHERE chat_id = $1`,
        [chatId],
      );
      return rows[0] ? mapRow(rows[0]) : null;
    },

    async upsertSubscriber(
      chatId: string,
      firstName: string,
      joinedAtIso: string,
    ): Promise<{ previousLastSentDay: number | null; subscriber: Subscriber }> {
      await ready();
      const existingResult = await pool.query(
        `SELECT last_sent_day FROM subscribers WHERE chat_id = $1`,
        [chatId],
      );
      const previousLastSentDay =
        existingResult.rows[0]?.last_sent_day !== undefined &&
        existingResult.rows[0]?.last_sent_day !== null
          ? Number(existingResult.rows[0].last_sent_day)
          : null;

      const { rows } = await pool.query(
        `INSERT INTO subscribers (chat_id, first_name, joined_at, active, last_sent_day)
         VALUES ($1, $2, $3::timestamptz, TRUE, NULL)
         ON CONFLICT (chat_id) DO UPDATE SET
           first_name = CASE
             WHEN EXCLUDED.first_name <> '' THEN EXCLUDED.first_name
             ELSE subscribers.first_name
           END,
           active = TRUE
         RETURNING chat_id, first_name, joined_at, active, last_sent_day`,
        [chatId, firstName, joinedAtIso],
      );

      return {
        previousLastSentDay,
        subscriber: mapRow(rows[0]),
      };
    },

    async markSubscriberInactive(chatId: string): Promise<void> {
      await ready();
      await pool.query(
        `UPDATE subscribers SET active = FALSE WHERE chat_id = $1`,
        [chatId],
      );
    },

    async setLastSentDay(chatId: string, day: number): Promise<void> {
      await ready();
      await pool.query(
        `UPDATE subscribers SET last_sent_day = $2 WHERE chat_id = $1`,
        [chatId, day],
      );
    },

    async listPendingSubscribersForDay(
      day: number,
      allowOutOfOrderDevOverride: boolean = false,
    ): Promise<Subscriber[]> {
      await ready();
      const sql = allowOutOfOrderDevOverride
        ? `SELECT chat_id, first_name, joined_at, active, last_sent_day
           FROM subscribers
           WHERE active = TRUE AND (last_sent_day IS NULL OR last_sent_day <> $1)
           ORDER BY joined_at ASC, chat_id ASC`
        : `SELECT chat_id, first_name, joined_at, active, last_sent_day
           FROM subscribers
           WHERE active = TRUE AND (last_sent_day IS NULL OR last_sent_day < $1)
           ORDER BY joined_at ASC, chat_id ASC`;

      const { rows } = await pool.query(sql, [day]);
      return rows.map(mapRow);
    },
  };
}
