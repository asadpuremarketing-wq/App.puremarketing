import { prisma } from "@/lib/prisma";
import { trialLimit } from "./config";

/**
 * Live connection allowance. Plaid's free production trial allows a fixed
 * number of connections (Items), so every live connection ever created is
 * counted, even if it was later disconnected or deleted.
 */
export async function liveAllowance() {
  const settings = await prisma.financeSettings.upsert({ where: { id: "default" }, update: {}, create: { id: "default" } });
  const limit = trialLimit();
  const used = settings.liveConnectionsCreated;
  return { used, limit, remaining: Math.max(0, limit - used) };
}

export async function countLiveConnection() {
  await prisma.financeSettings.upsert({
    where: { id: "default" },
    update: { liveConnectionsCreated: { increment: 1 } },
    create: { id: "default", liveConnectionsCreated: 1 },
  });
}
