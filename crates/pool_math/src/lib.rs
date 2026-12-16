//! Constant product (x * y = k) math shared by `pool_plain` and `pool_pawl`.
//!
//! Pure functions, no Soroban types, so both pools use byte for byte the same
//! pricing. Every step is checked: a `None` means the inputs were out of range
//! and the caller must refuse the swap.
#![no_std]

/// Fees are expressed in basis points (1 bp = 0.01%).
pub const BPS_DENOMINATOR: i128 = 10_000;

/// Largest fee a pool accepts at construction (10%).
pub const MAX_FEE_BPS: u32 = 1_000;

/// Output of a swap of `amount_in` against reserves `reserve_in` and
/// `reserve_out`, with `fee_bps` taken from the input.
///
/// `out = reserve_out * in_after_fee / (reserve_in + in_after_fee)`, rounded
/// down, so the pool never pays a fraction more than the curve allows.
///
/// The fee is applied to the input before the multiplication, which keeps the
/// intermediate product at `reserve_out * in_after_fee` and avoids an extra
/// factor of 10,000 that could overflow `i128`.
pub fn amount_out(
    amount_in: i128,
    reserve_in: i128,
    reserve_out: i128,
    fee_bps: u32,
) -> Option<i128> {
    if amount_in <= 0 || reserve_in <= 0 || reserve_out <= 0 {
        return None;
    }
    let fee = i128::from(fee_bps);
    if !(0..BPS_DENOMINATOR).contains(&fee) {
        return None;
    }
    let in_after_fee = amount_in
        .checked_mul(BPS_DENOMINATOR.checked_sub(fee)?)?
        .checked_div(BPS_DENOMINATOR)?;
    if in_after_fee <= 0 {
        return Some(0);
    }
    let numerator = reserve_out.checked_mul(in_after_fee)?;
    let denominator = reserve_in.checked_add(in_after_fee)?;
    numerator.checked_div(denominator)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn matches_hand_computed_value() {
        // 100 in against 1000/1000 with 0.3% fee:
        // in_after_fee = 100 * 9970 / 10000 = 99 (floor of 99.7)
        // out = 1000 * 99 / (1000 + 99) = 90 (floor of 90.08)
        assert_eq!(amount_out(100, 1000, 1000, 30), Some(90));
    }

    #[test]
    fn zero_fee() {
        assert_eq!(amount_out(1000, 1000, 1000, 0), Some(500));
    }

    #[test]
    fn rejects_non_positive_inputs() {
        assert_eq!(amount_out(0, 1000, 1000, 30), None);
        assert_eq!(amount_out(-5, 1000, 1000, 30), None);
        assert_eq!(amount_out(5, 0, 1000, 30), None);
        assert_eq!(amount_out(5, 1000, 0, 30), None);
    }

    #[test]
    fn rejects_fee_of_100_percent() {
        assert_eq!(amount_out(100, 1000, 1000, 10_000), None);
    }

    #[test]
    fn never_pays_the_whole_reserve() {
        // A huge claim takes all but the last unit: floor rounding keeps 1.
        let out = amount_out(
            100_000_000_000_000_000_000_000_000,
            10_000_000_000,
            10_000_000_000,
            30,
        )
        .unwrap();
        assert_eq!(out, 9_999_999_999);
    }

    #[test]
    fn overflow_is_none_not_panic() {
        assert_eq!(amount_out(i128::MAX, 1, i128::MAX, 0), None);
    }

    #[test]
    fn dust_input_rounds_to_zero() {
        assert_eq!(amount_out(1, 1000, 1000, 30), Some(0));
    }
}
