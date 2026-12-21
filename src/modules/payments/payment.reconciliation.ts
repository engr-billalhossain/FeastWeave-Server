import { type Db } from "mongodb";

import type { Env } from "../../config/env.js";
import { collection } from "../../db/models.js";
import { applyPaymentResult, type PaymentResult } from "../../db/payments.js";
import type { Transaction } from "../../db/models.js";
import { GatewayError, queryTransaction, validateSuccess } from "./sslcommerz.gateway.js";

export async function verifyAndApply(
  db: Db,
  env: Env,
  attempt: Transaction,
  requestId: string,
  validationId?: string,
) {
  let result: PaymentResult;
  try {
    result = validationId
      ? await validateSuccess(env, attempt, validationId)
      : await queryTransaction(env, attempt);
    if (result.status === "Unknown" && validationId) {
      result = await queryTransaction(env, attempt);
    }
  } catch (error) {
    if (!(error instanceof GatewayError)) throw error;
    result = { status: "Unknown" };
  }
  return applyPaymentResult(db, attempt._id, result, requestId);
}

export async function reconcileDuePayments(db: Db, env: Env) {
  if (!env.SSLCOMMERZ_STORE_ID || !env.SSLCOMMERZ_STORE_PASSWORD) return 0;
  const due = await collection(db, "transactions")
    .find({
      environment: env.SSLCOMMERZ_ENVIRONMENT,
      open: true,
      nextCheckAt: { $lte: new Date() },
    })
    .sort({ nextCheckAt: 1, _id: 1 })
    .limit(20)
    .toArray();
  for (const attempt of due) {
    await verifyAndApply(db, env, attempt, "reconcile-" + attempt._id.toHexString());
  }
  return due.length;
}
