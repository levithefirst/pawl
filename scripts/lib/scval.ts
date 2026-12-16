import { Address, nativeToScVal, type xdr } from "@stellar/stellar-sdk";

export const addr = (a: string): xdr.ScVal => new Address(a).toScVal();
export const i128 = (n: bigint): xdr.ScVal => nativeToScVal(n, { type: "i128" });
export const u32 = (n: number): xdr.ScVal => nativeToScVal(n, { type: "u32" });
export const str = (s: string): xdr.ScVal => nativeToScVal(s, { type: "string" });
