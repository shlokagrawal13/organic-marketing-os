import type { PGlite } from "@electric-sql/pglite";
import type { PGLiteSocketServer } from "@electric-sql/pglite-socket";
import type { PrismaClient } from "@prisma/client";
import { setTimeout as delay } from "node:timers/promises";

export async function closeSocialFixture(
  prisma: PrismaClient | undefined,
  server: PGLiteSocketServer | undefined,
  db: PGlite | undefined,
) {
  try {
    await prisma?.$disconnect();
    // stop() starts handler detach without awaiting it. Let socket close
    // handlers finish their transaction checks before closing the WASM DB.
    const deadline = performance.now() + 5000;
    while (server && server.getStats().activeConnections > 0) {
      if (performance.now() >= deadline) {
        throw new Error("Social fixture connections did not drain.");
      }
      await delay(10);
    }
  } finally {
    try {
      await server?.stop();
    } finally {
      await db?.close();
    }
  }
}
