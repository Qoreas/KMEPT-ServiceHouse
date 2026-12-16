import "dotenv/config";
import { Pool, types, type PoolClient } from "pg";

// SQL DATE is a calendar date, not a timestamp: avoid timezone-induced day shifts.
types.setTypeParser(1082, (value) => value);

// Credentials stay on the server. pg also supports PGHOST/PGUSER/etc.
export const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  max: 10,
  connectionTimeoutMillis: 5000,
  idleTimeoutMillis: 30000,
});
pool.on("error", () => console.error("PostgreSQL: idle connection failed"));

export async function transaction<T>(
  work: (db: PoolClient) => Promise<T>,
): Promise<T> {
  const db = await pool.connect();
  try {
    await db.query("BEGIN");
    const result = await work(db);
    await db.query("COMMIT");
    return result;
  } catch (error) {
    await db.query("ROLLBACK");
    throw error;
  } finally {
    db.release();
  }
}
