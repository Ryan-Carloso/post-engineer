import { defineStateMachine, type StateMachine } from './state-machine.js';

export const SLOT_STATUSES = [
  'pending',
  'generating',
  'ready',
  'awaiting_approval',
  'publishing',
  'published',
  'failed',
  'expired',
  'cancelled',
] as const;

export type SlotStatus = (typeof SLOT_STATUSES)[number];

export const SLOT_LIFECYCLE: StateMachine<SlotStatus> = defineStateMachine({
  initial: 'pending',
  states: SLOT_STATUSES,
  terminals: ['cancelled'],
  transitions: {
    pending: ['generating', 'ready', 'awaiting_approval', 'failed', 'expired', 'cancelled'],
    generating: ['ready', 'awaiting_approval', 'failed', 'expired', 'cancelled'],
    ready: ['awaiting_approval', 'publishing', 'failed', 'expired', 'cancelled'],
    awaiting_approval: ['ready', 'publishing', 'failed', 'expired', 'cancelled'],
    publishing: ['published', 'failed', 'awaiting_approval'],
    published: ['ready', 'expired'],
    failed: ['ready', 'expired', 'cancelled'],
    expired: ['ready'],
    cancelled: [],
  },
});

type SlotOperationSpec = { readonly from: readonly SlotStatus[]; readonly to: readonly SlotStatus[] };

const SLOT_OPERATION_TABLE = {
  approve: { from: ['awaiting_approval'], to: ['ready'] },
  approveHeld: { from: ['awaiting_approval'], to: ['publishing'] },
  reject: { from: ['awaiting_approval'], to: ['cancelled'] },
  retry: { from: ['failed', 'published'], to: ['ready'] },
  replaceMedia: { from: ['failed', 'expired'], to: ['ready'] },
  claimDue: { from: ['ready'], to: ['publishing'] },
  finishPublish: { from: ['publishing'], to: ['published', 'failed'] },
  releaseHeld: { from: ['publishing'], to: ['awaiting_approval'] },
  expireInactive: { from: ['ready'], to: ['expired'] },
} as const satisfies Record<string, SlotOperationSpec>;

type SlotOperation = keyof typeof SLOT_OPERATION_TABLE;

export type SlotOperationSources<Op extends SlotOperation> = (typeof SLOT_OPERATION_TABLE)[Op]['from'][number];

for (const [name, operation] of Object.entries(SLOT_OPERATION_TABLE) as [SlotOperation, SlotOperationSpec][]) {
  for (const from of operation.from) {
    for (const to of operation.to) {
      if (!SLOT_LIFECYCLE.canTransition(from, to)) {
        throw new Error(`Slot operation "${name}" is not a legal transition: ${from} -> ${to}.`);
      }
    }
  }
}

export function statusSources(operation: SlotOperation): readonly SlotStatus[] {
  return SLOT_OPERATION_TABLE[operation].from;
}

export function statusTargets(operation: SlotOperation): readonly SlotStatus[] {
  return SLOT_OPERATION_TABLE[operation].to;
}

export function canStartOperation<Op extends SlotOperation>(
  operation: Op,
  status: string,
): status is SlotOperationSources<Op> {
  return (SLOT_OPERATION_TABLE[operation].from as readonly string[]).includes(status);
}

export const SLOT_MUTABLE_STATUSES = [
  'ready',
  'awaiting_approval',
  'failed',
  'expired',
] as const satisfies readonly SlotStatus[];

type SlotMutableStatus = (typeof SLOT_MUTABLE_STATUSES)[number];

export function isSlotMutable(status: string): status is SlotMutableStatus {
  return (SLOT_MUTABLE_STATUSES as readonly string[]).includes(status);
}

export function reachableStatusesFrom(status: string): readonly SlotStatus[] {
  if (!isSlotStatus(status)) return [];
  const reachable = (Object.keys(SLOT_OPERATION_TABLE) as SlotOperation[])
    .filter((operation) => canStartOperation(operation, status))
    .flatMap((operation) => statusTargets(operation));
  return [...new Set(reachable)];
}

export function isSlotStatus(value: unknown): value is SlotStatus {
  return typeof value === 'string' && (SLOT_STATUSES as readonly string[]).includes(value);
}
