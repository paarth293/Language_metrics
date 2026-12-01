import { db, withDbRetry, isTransientDbError } from "@repo/database";

export const prisma = db; // Export both for backward compatibility if needed
export { db, withDbRetry, isTransientDbError };
export default db;
