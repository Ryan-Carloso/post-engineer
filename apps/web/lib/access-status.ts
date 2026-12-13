export interface AccessStatus {
  endsAt: string;
  active: boolean;
}

export function computeAccessStatus(
  row: { accessUntil: string },
  now: Date,
): AccessStatus {
  const end = Date.parse(row.accessUntil);
  if (Number.isNaN(end)) {
    throw new Error(`access_until is not a valid timestamp: ${row.accessUntil}`);
  }
  return {
    endsAt: row.accessUntil,
    active: end - now.getTime() > 0,
  };
}
