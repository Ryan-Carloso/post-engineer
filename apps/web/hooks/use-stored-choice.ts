import { useCallback, useState, useSyncExternalStore } from 'react';

function subscribeToNothing(): () => void {
  return () => {};
}

export function useStoredChoice<T extends string>(
  readStored: () => T,
  writeStored: (value: T) => void,
  serverValue: T,
): [T, (value: T) => void, (value: T) => void] {
  const hydrated = useSyncExternalStore(subscribeToNothing, () => true, () => false);
  const [chosen, setChosen] = useState<T | null>(null);

  const choose = useCallback(
    (value: T): void => {
      setChosen(value);
      writeStored(value);
    },
    [writeStored],
  );

  const value = chosen ?? (hydrated ? readStored() : serverValue);
  return [value, choose, setChosen];
}
