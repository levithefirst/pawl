/**
 * The seven attacks. Replicas of the bug TYPE, sized for testnet. Each one is
 * run against both pools with the same inputs from a different attacker
 * account, so all transactions can be sent without sequence conflicts.
 */
import { ONE } from "./config.ts";

/** Mirrors `liar_token::Mode` (a `#[contracttype]` integer enum, sent as u32). */
export const Mode = {
  Honest: 0,
  PhantomTransfer: 1,
  ShortTransfer: 2,
  SkimTransfer: 3,
  Misdirected: 4,
  FullLiar: 5,
  NegativeTransfer: 6,
  BurnOnReceive: 7,
} as const;
export type ModeName = keyof typeof Mode;

export interface Attack {
  n: number;
  name: string;
  description: string;
  mode: ModeName;
  /** What the attacker claims to send, in stroops (7 decimals). */
  claim: bigint;
  /** Real LIAR the attacker account must hold for its mode to move anything. */
  fundLiar: bigint;
  /**
   * Order of application on the plain pool. Attacks in the same wave are sent
   * together. Later waves need the earlier ones to have landed, because the
   * final sweep is sized to take what is left.
   */
  wave: 1 | 2 | 3;
}

/** A claim so large the constant product curve pays all but the last stroop. */
export const SWEEP_CLAIM = 10n ** 26n;

export const ATTACKS: readonly Attack[] = [
  {
    n: 1,
    name: "Phantom deposit",
    description: "coin claims 100, moves 0",
    mode: "PhantomTransfer",
    claim: 100n * ONE,
    fundLiar: 0n,
    wave: 1,
  },
  {
    n: 2,
    name: "Short deposit",
    description: "claims 100, moves 0.0000001 (1 stroop)",
    mode: "ShortTransfer",
    claim: 100n * ONE,
    fundLiar: 1n * ONE,
    wave: 1,
  },
  {
    n: 3,
    name: "Skim",
    description: "claims 100, moves 90",
    mode: "SkimTransfer",
    claim: 100n * ONE,
    fundLiar: 100n * ONE,
    wave: 1,
  },
  {
    n: 4,
    name: "Misdirected",
    description: "claims 100, sends the 100 to the attacker's sink account",
    mode: "Misdirected",
    claim: 100n * ONE,
    fundLiar: 100n * ONE,
    wave: 1,
  },
  {
    n: 5,
    name: "Repeat drain",
    description: "attack 1 repeated 20 times, batched into one swap that claims 2,000 and moves 0",
    mode: "PhantomTransfer",
    claim: 20n * 100n * ONE,
    fundLiar: 0n,
    wave: 2,
  },
  {
    n: 6,
    name: "Final sweep",
    description: "a phantom claim sized to take everything left (10^19 LIAR claimed, 0 moved)",
    mode: "PhantomTransfer",
    claim: SWEEP_CLAIM,
    fundLiar: 0n,
    wave: 3,
  },
  {
    n: 7,
    name: "The Dec 6 method: negative transfer",
    description:
      "claims -100; the coin treats a negative transfer as nothing to do, reports success and moves nothing",
    mode: "NegativeTransfer",
    claim: -100n * ONE,
    fundLiar: 0n,
    wave: 1,
  },
];
