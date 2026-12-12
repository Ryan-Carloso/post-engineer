import { noteSignedInActivity } from '@/lib/dispatch/activity-layout';

export async function UserActivitySignal(): Promise<null> {
  await noteSignedInActivity();
  return null;
}
