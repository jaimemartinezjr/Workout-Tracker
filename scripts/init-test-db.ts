import {initializeDatabase,pool} from "../server/db.js";
if (process.env.NODE_ENV !== "test" || process.env.DATABASE_URL !== "postgresql://workout_test:workout_test@localhost:5432/workout_test") {
  throw Error("Refusing to initialize anything except the disposable CI test database.");
}
try { await initializeDatabase(); } finally { await pool.end(); }
