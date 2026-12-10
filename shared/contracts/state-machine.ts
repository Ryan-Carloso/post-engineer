type TransitionTable<State extends string> = {
  readonly [From in State]: readonly State[];
};

type Transition<State extends string> = {
  from: State;
  to: State;
};

export interface StateMachine<State extends string> {
  readonly initial: State;
  readonly states: readonly State[];
  readonly terminals: readonly State[];
  canTransition(from: State, to: State): boolean;
  nextStates(from: State): readonly State[];
  previousStates(to: State): readonly State[];
  isTerminal(state: State): boolean;
  assertTransition(from: State, to: State): void;
  transitions(): readonly Transition<State>[];
}

export function defineStateMachine<State extends string>(config: {
  initial: State;
  states: readonly State[];
  transitions: TransitionTable<State>;
  terminals: readonly State[];
}): StateMachine<State> {
  const states = config.states;
  const known = new Set<string>(states);
  const table = config.transitions;

  if (states.length === 0) throw new Error('A state machine needs at least one state.');
  if (!known.has(config.initial)) {
    throw new Error(`Initial state "${config.initial}" is not one of the declared states.`);
  }
  if (new Set(states).size !== states.length) {
    throw new Error('A state machine cannot declare the same state twice.');
  }

  for (const state of states) {
    const targets = table[state];
    if (!targets) throw new Error(`State "${state}" declares no transitions.`);
    for (const target of targets) {
      if (!known.has(target)) throw new Error(`State "${state}" transitions to unknown state "${target}".`);
      if (target === state) throw new Error(`State "${state}" cannot transition to itself.`);
    }
  }

  for (const terminal of config.terminals) {
    if (!known.has(terminal)) throw new Error(`Terminal state "${terminal}" is not one of the declared states.`);
    if (table[terminal].length > 0) {
      throw new Error(`Terminal state "${terminal}" declares outgoing transitions.`);
    }
  }

  return {
    initial: config.initial,
    states,
    terminals: config.terminals,
    canTransition: (from, to) => (table[from] ?? []).includes(to),
    nextStates: (from) => table[from] ?? [],
    previousStates: (to) => states.filter((from) => table[from].includes(to)),
    isTerminal: (state) => config.terminals.includes(state),
    assertTransition(from, to) {
      if (table[from]?.includes(to)) return;
      const allowed = table[from] ?? [];
      if (allowed.length > 0) {
        throw new Error(`Illegal transition ${from} -> ${to} (allowed: ${allowed.join(', ')}).`);
      }
      const dead = config.terminals.includes(from)
        ? 'it is a terminal state'
        : 'it has no outgoing transitions';
      throw new Error(`Illegal transition ${from} -> ${to} (${dead}).`);
    },
    transitions: () => states.flatMap((from) => table[from].map((to) => ({ from, to }))),
  };
}
