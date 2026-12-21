// SSLCOMMERZ hosted checkout range, in integer BDT minor units.
export const minimumAmount = 1000n;
export const maximumAmount = 50_000_000n;

export function supportsCheckout(total: bigint) {
  return total >= minimumAmount && total <= maximumAmount;
}
