// Generates the Prisma client from the schema that matches DB_BACKEND:
//   DB_BACKEND=mongo  -> prisma/schema.mongo.prisma  (MONGODB_URI)
//   anything else     -> prisma/schema.prisma        (DATABASE_URL, Postgres)
// Runs on `npm install` (postinstall), so a Vercel build with DB_BACKEND=mongo
// in its environment ships the MongoDB client and the Postgres one otherwise.
import { spawnSync } from "node:child_process";

const mongo = process.env.DB_BACKEND === "mongo";
const schema = mongo ? "prisma/schema.mongo.prisma" : "prisma/schema.prisma";
console.log(`prisma generate --schema ${schema} (DB_BACKEND=${process.env.DB_BACKEND || "postgres"})`);
const r = spawnSync("npx", ["prisma", "generate", "--schema", schema], { stdio: "inherit", shell: process.platform === "win32" });
process.exit(r.status === null ? 1 : r.status);
