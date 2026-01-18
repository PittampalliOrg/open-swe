import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import * as schema from "./schema";

// Check for required environment variable
if (!process.env.POSTGRES_URL) {
  console.warn("POSTGRES_URL is not set - database queries will fail");
}

// Create the connection - only connect if POSTGRES_URL is available
const client = process.env.POSTGRES_URL
  ? postgres(process.env.POSTGRES_URL)
  : (null as unknown as ReturnType<typeof postgres>);

// Create the drizzle instance
export const db = client ? drizzle(client, { schema }) : null;

// Export schema for convenience
export * from "./schema";
