import { PrismaClient } from "@prisma/client";
import { createMongoDb } from "./db-mongo.server";

if (process.env.NODE_ENV !== "production") {
  if (!global.prismaGlobal) {
    global.prismaGlobal = new PrismaClient();
  }
}

const prisma = global.prismaGlobal ?? new PrismaClient();

export default prisma;

// The one place the app runs SQL. `query` returns rows, `run` the affected
// count. On Postgres (default) the statements go to Prisma's raw SQL; with
// DB_BACKEND=mongo the same statements are executed as MongoDB commands by
// db-mongo.server.js (the Prisma client is then the one generated from
// prisma/schema.mongo.prisma, see scripts/prisma-generate.mjs).
export const isMongo = process.env.DB_BACKEND === "mongo";
export const db = isMongo
  ? createMongoDb(prisma)
  : {
      backend: "postgres",
      query: (sql, params = []) => prisma.$queryRawUnsafe(sql, ...params),
      run: (sql, params = []) => prisma.$executeRawUnsafe(sql, ...params),
    };
