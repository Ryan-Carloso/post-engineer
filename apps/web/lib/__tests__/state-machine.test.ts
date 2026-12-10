import { describe, expect, it } from 'vitest';
import { defineStateMachine } from '@/lib/contracts/state-machine';

const TRAFFIC = defineStateMachine({
  initial: 'red',
  states: ['red', 'green', 'amber', 'off'],
  terminals: ['off'],
  transitions: {
    red: ['green'],
    green: ['amber'],
    amber: ['red'],
    off: [],
  },
});

describe('defineStateMachine', () => {
  it('answers which moves exist and which do not', () => {
    expect(TRAFFIC.canTransition('red', 'green')).toBe(true);
    expect(TRAFFIC.canTransition('red', 'amber')).toBe(false);
    expect(TRAFFIC.nextStates('green')).toEqual(['amber']);
    expect(TRAFFIC.nextStates('off')).toEqual([]);
  });

  it('finds the states that lead into a state', () => {
    expect(TRAFFIC.previousStates('amber')).toEqual(['green']);
    expect(TRAFFIC.previousStates('red')).toEqual(['amber']);
  });

  it('knows its terminal states', () => {
    expect(TRAFFIC.isTerminal('off')).toBe(true);
    expect(TRAFFIC.isTerminal('red')).toBe(false);
  });

  it('names both states and the allowed targets when a move is illegal', () => {
    expect(() => TRAFFIC.assertTransition('red', 'amber')).toThrow(
      'Illegal transition red -> amber (allowed: green).',
    );
    expect(() => TRAFFIC.assertTransition('off', 'red')).toThrow(
      'Illegal transition off -> red (it is a terminal state).',
    );
    expect(() => TRAFFIC.assertTransition('red', 'green')).not.toThrow();
  });

  it('never calls a state terminal unless the machine declared it one', () => {
    const declared = defineStateMachine({
      initial: 'a',
      states: ['a', 'b', 'sink'],
      transitions: { a: ['b'], b: ['a'], sink: [] },
      terminals: ['sink'],
    });
    const undeclared = defineStateMachine({
      initial: 'a',
      states: ['a', 'b', 'sink'],
      transitions: { a: ['b'], b: ['a'], sink: [] },
      terminals: [],
    });
    expect(declared.isTerminal('sink')).toBe(true);
    expect(undeclared.isTerminal('sink')).toBe(false);
    expect(() => declared.assertTransition('sink', 'a')).toThrow('(it is a terminal state)');
    expect(() => undeclared.assertTransition('sink', 'a')).toThrow('(it has no outgoing transitions)');
  });

  it('enumerates every transition once', () => {
    expect(TRAFFIC.transitions()).toEqual([
      { from: 'red', to: 'green' },
      { from: 'green', to: 'amber' },
      { from: 'amber', to: 'red' },
    ]);
  });

  it('refuses a config whose initial state is not declared', () => {
    expect(() =>
      defineStateMachine({ initial: 'blue', states: ['red'], transitions: { red: [] } as never, terminals: [] }),
    ).toThrow('Initial state "blue" is not one of the declared states.');
  });

  it('refuses a transition to a state it does not know', () => {
    expect(() =>
      defineStateMachine({ initial: 'red', states: ['red'], transitions: { red: ['blue'] } as never, terminals: [] }),
    ).toThrow('State "red" transitions to unknown state "blue".');
  });

  it('refuses a self transition, which a state machine can never need', () => {
    expect(() =>
      defineStateMachine({ initial: 'red', states: ['red'], transitions: { red: ['red'] } as never, terminals: [] }),
    ).toThrow('State "red" cannot transition to itself.');
  });

  it('refuses a terminal state that still declares somewhere to go', () => {
    expect(() =>
      defineStateMachine({
        initial: 'red',
        states: ['red', 'green'],
        transitions: { red: ['green'], green: [] } as never,
        terminals: ['red'],
      }),
    ).toThrow('Terminal state "red" declares outgoing transitions.');
  });

  it('refuses the same state declared twice', () => {
    expect(() =>
      defineStateMachine({ initial: 'red', states: ['red', 'red'], transitions: { red: [] } as never, terminals: [] }),
    ).toThrow('A state machine cannot declare the same state twice.');
  });
});
