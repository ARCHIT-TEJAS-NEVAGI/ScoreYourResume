import type { MongoStore } from '../db/mongo.js';
import type { UserDoc } from '../types.js';

export const DEMO_USER_EMAIL = 'demo@scoreyourresume.local';

const STALE_RUN_WINDOW_MS = 5 * 60 * 1000;
let activeDemoRunCount = 0;

export function isDemoUser(user: Pick<UserDoc, 'email'> | null | undefined): boolean {
  return Boolean(user?.email && user.email.toLowerCase() === DEMO_USER_EMAIL);
}

/**
 * Checks whether the shared demo account already has a generation running
 * (either in-memory or recorded as `processing` in MongoDB within the last 5 minutes).
 */
export async function isDemoGenerationBusy(
  store: MongoStore,
  user: UserDoc,
): Promise<boolean> {
  if (activeDemoRunCount > 0) return true;
  if (!user._id) return false;
  const cutoff = new Date(Date.now() - STALE_RUN_WINDOW_MS);
  const inFlight = await store.generationHistory.findOne({
    userId: user._id,
    status: 'processing',
    createdAt: { $gte: cutoff },
  });
  return Boolean(inFlight);
}

export function acquireDemoRunLock(): () => void {
  activeDemoRunCount += 1;
  let released = false;
  return () => {
    if (released) return;
    released = true;
    activeDemoRunCount = Math.max(0, activeDemoRunCount - 1);
  };
}
