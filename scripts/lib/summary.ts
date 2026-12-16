/**
 * Pure math for the replay summary and the Proof Line. No network access, so
 * it is unit tested in summary.test.ts.
 */

/**
 * Percentage of `start` that was lost on the way to `end`, rounded DOWN to
 * at most 7 decimals, so the printed number never overstates the loss.
 * Prints "100" only if `end` is exactly 0.
 */
export function percentLost(start: bigint, end: bigint): string {
  if (start <= 0n) throw new Error("start must be positive");
  if (end < 0n || end > start) throw new Error("end must be between 0 and start");
  const SCALE = 10n ** 7n;
  const scaled = ((start - end) * 100n * SCALE) / start; // floor
  const whole = scaled / SCALE;
  const frac = (scaled % SCALE).toString().padStart(7, "0").replace(/0+$/, "");
  return frac ? `${whole}.${frac}` : whole.toString();
}

/** Formats stroops (7 decimals) as a coin amount, without trailing zeros. */
export function formatCoins(stroops: bigint): string {
  const neg = stroops < 0n;
  const v = neg ? -stroops : stroops;
  const whole = (v / 10_000_000n).toLocaleString("en-US");
  const frac = (v % 10_000_000n).toString().padStart(7, "0").replace(/0+$/, "");
  return `${neg ? "-" : ""}${whole}${frac ? `.${frac}` : ""}`;
}

export interface PawlTally {
  attempts: number;
  refused: number;
  drained: number;
}

/** The guard's own error codes (pawl_guard::PawlError), mirrored by both pools. */
export const GUARD_CODES: readonly number[] = [100, 101, 102, 103, 104];

/** Counts Pawl pool results. Only a FAILED tx with one of the guard's codes counts as refused. */
export function tallyPawl(results: { status: "SUCCEEDED" | "FAILED"; errorCode?: number }[]): PawlTally {
  let refused = 0;
  let drained = 0;
  for (const r of results) {
    if (r.status === "SUCCEEDED") drained++;
    else if (r.errorCode !== undefined && GUARD_CODES.includes(r.errorCode)) refused++;
  }
  return { attempts: results.length, refused, drained };
}

/** The Proof Line, built only from measured inputs. */
export function proofLine(attempts: number, plainPercentLost: string, pawl: PawlTally): string {
  return (
    `${attempts} drain attempts replayed on testnet: the unguarded pool lost ${plainPercentLost}% of its test reserves, ` +
    `the guarded pool refused ${pawl.refused} of ${pawl.attempts}, ${pawl.drained} drained.`
  );
}

export const ERROR_NAMES: Record<number, string> = {
  1: "NotInitialized",
  2: "InvalidAmount",
  3: "UnknownCoin",
  4: "SameCoin",
  5: "InvalidFee",
  6: "InsufficientLiquidity",
  7: "ZeroOutput",
  8: "SlippageExceeded",
  9: "MathOverflow",
  100: "BalanceMismatch",
  101: "PayoutMismatch",
  102: "GuardMathOverflow",
  103: "NonPositiveAmount",
  104: "ReceiverMismatch",
};
