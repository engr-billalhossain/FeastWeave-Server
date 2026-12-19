import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { ObjectId } from "mongodb";

import { parseEnv } from "../src/config/env.js";
import type { Transaction } from "../src/db/models.js";
import {
  initializeCheckout,
  queryTransaction,
  validateSuccess,
} from "../src/modules/payments/sslcommerz.gateway.js";

const originalFetch = globalThis.fetch;
const env = parseEnv({
  NODE_ENV: "test",
  SSLCOMMERZ_STORE_ID: "sandbox-store",
  SSLCOMMERZ_STORE_PASSWORD: "sandbox-password",
  API_PUBLIC_ORIGIN: "https://api.example.test",
});

afterEach(() => {
  globalThis.fetch = originalFetch;
});

function attempt(overrides: Partial<Transaction> = {}): Transaction {
  const now = new Date("2026-01-01T00:00:00.000Z");
  return {
    _id: new ObjectId("000000000000000000000123"),
    bookingId: new ObjectId("000000000000000000000456"),
    customerId: new ObjectId("000000000000000000000789"),
    managerId: new ObjectId("000000000000000000000abc"),
    businessId: new ObjectId("000000000000000000000def"),
    merchantTransactionId: "000000000000000000000123",
    provider: "SSLCOMMERZ",
    environment: "sandbox",
    idempotencyKey: "test-key",
    amountMinor: 12500n,
    currency: "BDT",
    status: "Pending",
    phase: "reserved",
    open: true,
    everSettled: false,
    providerReference: null,
    checkoutUrl: null,
    method: null,
    reason: null,
    nextCheckAt: now,
    verifiedAt: null,
    refundedAt: null,
    createdAt: now,
    updatedAt: now,
    version: 1,
    ...overrides,
  };
}

function response(data: unknown) {
  return new Response(JSON.stringify(data), { status: 200 });
}

test("hosted checkout uses the reserved amount and fixed callbacks, and rejects other hosts", async () => {
  const savedForm: URLSearchParams[] = [];
  globalThis.fetch = async (input, init) => {
    assert.equal(String(input), "https://sandbox.sslcommerz.com/gwprocess/v4/api.php");
    savedForm.push(new URLSearchParams(String(init?.body)));
    return response({
      status: "SUCCESS",
      GatewayPageURL:
        "https://sandbox.sslcommerz.com/gwprocess/v4/bankgw/indexhtmlOTP.php?SESSIONKEY=opaque",
    });
  };

  const checkoutUrl = await initializeCheckout(env, {
    attempt: attempt(),
    bookingReference: "FW-1001",
    customerName: "Ava Guest",
    customerEmail: "ava@example.test",
  });
  assert.equal(
    checkoutUrl,
    "https://sandbox.sslcommerz.com/gwprocess/v4/bankgw/indexhtmlOTP.php?SESSIONKEY=opaque",
  );
  assert.equal(savedForm[0]?.get("total_amount"), "125.00");
  assert.equal(savedForm[0]?.get("currency"), "BDT");
  assert.equal(savedForm[0]?.get("tran_id"), attempt().merchantTransactionId);
  assert.equal(
    savedForm[0]?.get("success_url"),
    "https://api.example.test/api/v1/payments/sslcommerz/success",
  );
  assert.equal(
    savedForm[0]?.get("ipn_url"),
    "https://api.example.test/api/v1/payments/sslcommerz/ipn",
  );

  globalThis.fetch = async () =>
    response({
      status: "SUCCESS",
      GatewayPageURL: "https://evil.example/checkout",
    });
  await assert.rejects(
    initializeCheckout(env, {
      attempt: attempt(),
      bookingReference: "FW-1001",
      customerName: "Ava Guest",
      customerEmail: "ava@example.test",
    }),
    /untrusted checkout URL/,
  );
});

test("success evidence must match the provider validation status, transaction, amount and currency", async () => {
  globalThis.fetch = async (input) => {
    const url = new URL(String(input));
    assert.equal(url.pathname, "/validator/api/validationserverAPI.php");
    assert.equal(url.searchParams.get("tran_id"), null);
    assert.equal(url.searchParams.get("val_id"), "validation-1");
    return response({
      status: "VALID",
      val_id: "validation-1",
      tran_id: "000000000000000000000123",
      amount: "125.00",
      currency: "BDT",
      currency_type: "BDT",
      risk_level: "0",
      bank_tran_id: "bank-reference",
      card_type: "VISA",
    });
  };
  const verified = await validateSuccess(env, attempt(), "validation-1");
  assert.equal(verified.status, "Paid");
  if (verified.status === "Paid") {
    assert.equal(verified.amountMinor, 12500n);
    assert.equal(verified.merchantTransactionId, attempt().merchantTransactionId);
    assert.equal(verified.providerReference, "bank-reference");
  }

  globalThis.fetch = async () =>
    response({
      status: "VALID",
      val_id: "validation-1",
      tran_id: "000000000000000000000123",
      amount: "126.00",
      currency: "BDT",
      currency_type: "BDT",
      risk_level: "0",
      bank_tran_id: "bank-reference",
    });
  assert.deepEqual(await validateSuccess(env, attempt(), "validation-1"), { status: "Unknown" });
});

test("transaction query reports failures only when the exact merchant transaction is returned", async () => {
  globalThis.fetch = async (input) => {
    const url = new URL(String(input));
    assert.equal(url.pathname, "/validator/api/merchantTransIDvalidationAPI.php");
    assert.equal(url.searchParams.get("tran_id"), attempt().merchantTransactionId);
    return response({
      APIConnect: "DONE",
      element: [
        {
          status: "FAILED",
          tran_id: "000000000000000000000123",
          amount: "125.00",
          currency: "BDT",
          risk_level: "0",
        },
      ],
    });
  };
  assert.deepEqual(await queryTransaction(env, attempt()), {
    status: "Failed",
    merchantTransactionId: attempt().merchantTransactionId,
    environment: "sandbox",
    amountMinor: 12500n,
    currency: "BDT",
    risk: "clear",
    reason: "failed",
  });

  globalThis.fetch = async () =>
    response({
      APIConnect: "DONE",
      element: [
        {
          status: "FAILED",
          tran_id: "another-transaction",
          amount: "125.00",
          currency: "BDT",
          risk_level: "0",
        },
      ],
    });
  assert.deepEqual(await queryTransaction(env, attempt()), { status: "Unknown" });
});
