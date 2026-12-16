'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ScheduledSlot } from '@/lib/api';
import { useApproveSlotMutation, useRejectSlotMutation } from '@/lib/api-approval';
import { useApprovalQueue } from '@/lib/approval-queue';
import { useErrorToast } from '@/lib/error-toast';

const REVIEW_UNDO_WINDOW_MS = 5_000;

export type ReviewDecision = 'approve' | 'reject';

interface StagedReviewDecision {
  slotId: string;
  decision: ReviewDecision;
  deadline: number;
  status: 'pending' | 'sent';
}

export function orderReviewSlots(
  slots: ScheduledSlot[],
  skippedIds: readonly string[],
): ScheduledSlot[] {
  const skipped = new Set(skippedIds);
  const skippedSlots: ScheduledSlot[] = [];
  for (const id of skippedIds) {
    const slot = slots.find((candidate) => candidate.id === id);
    if (slot !== undefined) skippedSlots.push(slot);
  }
  return [...slots.filter((slot) => !skipped.has(slot.id)), ...skippedSlots];
}

export function reviewSecondsLeft(deadline: number, now: number): number {
  return Math.max(0, Math.ceil((deadline - now) / 1000));
}

interface ReviewFailure {
  slotId: string;
  decision: ReviewDecision;
  error: unknown;
}

export interface ApprovalReviewState {
  active: ScheduledSlot | null;
  remaining: ScheduledSlot[];
  skippedIds: readonly string[];
  pending: StagedReviewDecision[];
  current: number;
  total: number;
  now: number;
  truncated: boolean;
  isLoading: boolean;
  isError: boolean;
  refetch: () => void;
  failure: ReviewFailure | null;
  stage: (slotId: string, decision: ReviewDecision) => void;
  undo: (slotId: string) => void;
  skip: () => void;
}

export function useApprovalReview(): ApprovalReviewState {
  const queue = useApprovalQueue();
  const approve = useApproveSlotMutation();
  const reject = useRejectSlotMutation();
  const { notify } = useErrorToast();
  const [staged, setStaged] = useState<StagedReviewDecision[]>([]);
  const [skippedIds, setSkippedIds] = useState<string[]>([]);
  const [failure, setFailure] = useState<ReviewFailure | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const timers = useRef(new Map<string, ReturnType<typeof setTimeout>>());
  const commitRef = useRef<(slotId: string, decision: ReviewDecision) => void>(() => undefined);

  const commit = useCallback(
    (slotId: string, decision: ReviewDecision) => {
      timers.current.delete(slotId);
      setStaged((previous) =>
        previous.map((item) => (item.slotId === slotId ? { ...item, status: 'sent' as const } : item)),
      );
      const mutation = decision === 'approve' ? approve : reject;
      mutation.mutate(slotId, {
        onError: (error: unknown) => {
          setStaged((previous) => previous.filter((item) => item.slotId !== slotId));
          setFailure({ slotId, decision, error });
          notify(error);
        },
      });
    },
    [approve, reject, notify],
  );
  useEffect(() => {
    commitRef.current = commit;
  }, [commit]);

  useEffect(() => {
    const pendingTimers = timers.current;
    return () => {
      for (const timer of pendingTimers.values()) clearTimeout(timer);
      pendingTimers.clear();
    };
  }, []);

  const pending = useMemo(
    () => staged.filter((item) => item.status === 'pending'),
    [staged],
  );

  useEffect(() => {
    if (pending.length === 0) return;
    const interval = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(interval);
  }, [pending]);

  const decidedIds = useMemo(() => new Set(staged.map((item) => item.slotId)), [staged]);
  const remaining = useMemo(
    () =>
      orderReviewSlots(
        queue.slots.filter((slot) => !decidedIds.has(slot.id)),
        skippedIds,
      ),
    [queue.slots, decidedIds, skippedIds],
  );

  const total = Math.max(queue.count, queue.slots.length, staged.length + remaining.length);
  const current = remaining.length === 0 ? total : Math.min(total, staged.length + 1);

  const stage = useCallback((slotId: string, decision: ReviewDecision) => {
    const previousTimer = timers.current.get(slotId);
    if (previousTimer !== undefined) clearTimeout(previousTimer);
    const deadline = Date.now() + REVIEW_UNDO_WINDOW_MS;
    setStaged((previous) => [
      ...previous.filter((item) => item.slotId !== slotId),
      { slotId, decision, deadline, status: 'pending' },
    ]);
    setNow(Date.now());
    setFailure(null);
    timers.current.set(
      slotId,
      setTimeout(() => commitRef.current(slotId, decision), REVIEW_UNDO_WINDOW_MS),
    );
  }, []);

  const undo = useCallback((slotId: string) => {
    const timer = timers.current.get(slotId);
    if (timer !== undefined) {
      clearTimeout(timer);
      timers.current.delete(slotId);
    }
    setStaged((previous) => previous.filter((item) => item.slotId !== slotId));
  }, []);

  const active = remaining[0] ?? null;
  const skip = useCallback(() => {
    if (active === null) return;
    const slotId = active.id;
    setSkippedIds((previous) => [...previous.filter((id) => id !== slotId), slotId]);
  }, [active]);

  return {
    active,
    remaining,
    skippedIds,
    pending,
    current,
    total,
    now,
    truncated: queue.count > queue.slots.length,
    isLoading: queue.isLoading,
    isError: queue.isError,
    refetch: queue.refetch,
    failure,
    stage,
    undo,
    skip,
  };
}
