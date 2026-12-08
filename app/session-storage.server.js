import { PrismaSessionStorage } from "@shopify/shopify-app-session-storage-prisma";

// PrismaSessionStorage upserts with `update: { id, ...rest }`. On the MongoDB
// connector `id` is `_id`, which is immutable, so Prisma rejects the update
// ("Invalid prisma.session.upsert() invocation") the moment a store's token
// has to be refreshed or re-issued. The row is already selected by `where`, so
// the id never needs to be in `update`; dropping it is correct on Postgres too.
export class SessionStorage extends PrismaSessionStorage {
  async storeSession(session) {
    await this.ensureReady();
    const data = this.sessionToRow(session);
    const { id, ...update } = data;
    const upsert = () => this.getSessionTable().upsert({ where: { id: session.id }, update, create: data });
    try {
      await upsert();
    } catch (error) {
      // P2002: two requests created the same session at once; the retry updates it.
      if (error && error.code === "P2002") await upsert();
      else throw error;
    }
    return true;
  }
}
