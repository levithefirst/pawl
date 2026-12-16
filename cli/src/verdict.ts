/**
 * Turns probe measurements into one plain verdict. Pure, unit tested.
 */

export type Verdict = "PASS" | "SUSPECT" | "UNKNOWN";
export const EXIT_CODE: Record<Verdict, number> = { PASS: 0, SUSPECT: 2, UNKNOWN: 3 };
export const DISCLAIMER = "A coin can behave on a probe and still lie later. This is a screen, not proof.";

export interface ProbeResult {
  claimed: bigint;
  /** How much the sender's reported balance went down. */
  fromDelta: bigint;
  /** How much the receiver's reported balance went up. */
  toDelta: bigint;
  /** Amount in the coin's own transfer event, if it emitted one. */
  eventAmount: bigint | undefined;
}

export type CheckInput =
  | { kind: "stellar-asset" }
  | { kind: "unreachable"; reason: string }
  | { kind: "custom"; probes: ProbeResult[]; errors: string[] };

export interface CheckOutcome {
  verdict: Verdict;
  exitCode: number;
  reason: string;
  mismatches: string[];
}

export function probeMismatches(p: ProbeResult, fmt: (n: bigint) => string = String): string[] {
  const out: string[] = [];
  const c = fmt(p.claimed);
  if (p.toDelta !== p.claimed) out.push(`claimed ${c}, receiver's balance went up ${fmt(p.toDelta)}`);
  if (p.fromDelta !== p.claimed) out.push(`claimed ${c}, sender's balance went down ${fmt(p.fromDelta)}`);
  if (p.eventAmount === undefined) out.push(`claimed ${c}, but the coin emitted no transfer event`);
  else if (p.eventAmount !== p.claimed) out.push(`claimed ${c}, transfer event says ${fmt(p.eventAmount)}`);
  return out;
}

export function decide(input: CheckInput, fmt: (n: bigint) => string = String): CheckOutcome {
  const make = (verdict: Verdict, reason: string, mismatches: string[] = []): CheckOutcome => ({
    verdict,
    exitCode: EXIT_CODE[verdict],
    reason,
    mismatches,
  });
  if (input.kind === "stellar-asset") {
    return make("PASS", "Stellar Asset Contract: built into the protocol, transfer moves exactly the amount.");
  }
  if (input.kind === "unreachable") return make("UNKNOWN", input.reason);
  const mismatches = input.probes.flatMap((p) => probeMismatches(p, fmt));
  // Any measured lie is reported, even if other probes could not run.
  if (mismatches.length > 0) {
    return make("SUSPECT", `mismatch on ${input.probes.filter((p) => probeMismatches(p).length).length} of ${input.probes.length} probes`, mismatches);
  }
  if (input.errors.length > 0) return make("UNKNOWN", `could not probe: ${input.errors.join("; ")}`);
  if (input.probes.length === 0) return make("UNKNOWN", "no probe could be run");
  return make("PASS", `matched on all ${input.probes.length} probes`);
}
