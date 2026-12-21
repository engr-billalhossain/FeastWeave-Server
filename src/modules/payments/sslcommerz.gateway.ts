import { z } from "zod";

import type { Env } from "../../config/env.js";
import type { PaymentResult } from "../../db/payments.js";
import type { Transaction } from "../../db/models.js";

export class GatewayError extends Error {}

const providerResponse = z.object({
  status: z.string().optional(),
  APIConnect: z.string().optional(),
  tran_id: z.string().optional(),
  val_id: z.string().optional(),
  amount: z.string().optional(),
  currency: z.string().optional(),
  currency_type: z.string().optional(),
  risk_level: z.union([z.string(), z.number()]).optional(),
  bank_tran_id: z.string().optional(),
  card_type: z.string().optional(),
  card_brand: z.string().optional(),
  element: z
    .array(
      z.object({
        status: z.string().optional(),
        tran_id: z.string().optional(),
        val_id: z.string().optional(),
        amount: z.string().optional(),
        currency: z.string().optional(),
        currency_type: z.string().optional(),
        risk_level: z.union([z.string(), z.number()]).optional(),
        bank_tran_id: z.string().optional(),
        card_type: z.string().optional(),
        card_brand: z.string().optional(),
      }),
    )
    .optional(),
  GatewayPageURL: z.string().optional(),
});

function providerOrigin(environment: Transaction["environment"]) {
  return environment === "sandbox"
    ? "https://sandbox.sslcommerz.com"
    : "https://securepay.sslcommerz.com";
}

function credentials(env: Env) {
  if (!env.SSLCOMMERZ_STORE_ID || !env.SSLCOMMERZ_STORE_PASSWORD) {
    throw new GatewayError("SSLCOMMERZ credentials are not configured.");
  }
  return { storeId: env.SSLCOMMERZ_STORE_ID, storePassword: env.SSLCOMMERZ_STORE_PASSWORD };
}

function amountString(amountMinor: bigint) {
  return `${amountMinor / 100n}.${(amountMinor % 100n).toString().padStart(2, "0")}`;
}

function amountMinor(value: string | undefined) {
  if (!value || !/^\d{1,8}(?:\.\d{1,2})?$/.test(value)) return null;
  const [whole, fraction = ""] = value.split(".");
  return BigInt(whole!) * 100n + BigInt(fraction.padEnd(2, "0"));
}

async function responseJson(response: Response) {
  if (!response.ok) throw new GatewayError("SSLCOMMERZ request failed.");
  try {
    return providerResponse.parse(await response.json());
  } catch {
    throw new GatewayError("SSLCOMMERZ returned an invalid response.");
  }
}

export async function initializeCheckout(
  env: Env,
  input: {
    attempt: Transaction;
    bookingReference: string;
    customerName: string;
    customerEmail: string;
    contact: string;
    venue: string;
  },
) {
  const { storeId, storePassword } = credentials(env);
  const environment = input.attempt.environment;
  if (environment !== env.SSLCOMMERZ_ENVIRONMENT) {
    throw new GatewayError("Payment environment does not match server configuration.");
  }
  const apiOrigin = env.API_PUBLIC_ORIGIN;
  if (!apiOrigin) throw new GatewayError("SSLCOMMERZ callback origin is not configured.");
  const callbackBase = `${apiOrigin}/api/v1/payments/sslcommerz`;
  const form = new URLSearchParams({
    store_id: storeId,
    store_passwd: storePassword,
    total_amount: amountString(input.attempt.amountMinor),
    currency: input.attempt.currency,
    tran_id: input.attempt.merchantTransactionId,
    success_url: `${callbackBase}/success`,
    fail_url: `${callbackBase}/failure`,
    cancel_url: `${callbackBase}/cancel`,
    ipn_url: `${callbackBase}/ipn`,
    cus_name: Array.from(input.customerName).slice(0, 50).join(""),
    cus_email: input.customerEmail,
    cus_phone: input.contact.replace(/[^+0-9]/g, ""),
    cus_add1: Array.from(input.venue).slice(0, 50).join(""),
    cus_city: Array.from(
      input.venue
        .split(",")
        .map((part) => part.trim())
        .filter(Boolean)
        .at(-1) ?? input.venue,
    )
      .slice(0, 50)
      .join(""),
    cus_country: "Bangladesh",
    shipping_method: "NO",
    product_name: `FeastWeave booking ${input.bookingReference}`,
    product_category: "Catering",
    product_profile: "general",
  });
  let response: Response;
  try {
    response = await fetch(`${providerOrigin(environment)}/gwprocess/v4/api.php`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: form,
      redirect: "error",
      signal: AbortSignal.timeout(10_000),
    });
  } catch {
    throw new GatewayError("Could not connect to SSLCOMMERZ.");
  }
  const data = await responseJson(response);
  if (data.status !== "SUCCESS" || !data.GatewayPageURL) {
    throw new GatewayError("SSLCOMMERZ could not create a checkout session.");
  }
  let checkoutUrl: URL;
  try {
    checkoutUrl = new URL(data.GatewayPageURL);
  } catch {
    throw new GatewayError("SSLCOMMERZ returned an invalid checkout URL.");
  }
  if (
    checkoutUrl.origin !== providerOrigin(environment) ||
    checkoutUrl.username ||
    checkoutUrl.password ||
    checkoutUrl.href.length > 4096
  ) {
    throw new GatewayError("SSLCOMMERZ returned an untrusted checkout URL.");
  }
  return checkoutUrl.href;
}

function queryUrl(env: Env, attempt: Transaction, parameter: "val_id" | "tran_id", value: string) {
  if (attempt.environment !== env.SSLCOMMERZ_ENVIRONMENT) {
    throw new GatewayError("Payment environment does not match server configuration.");
  }
  const { storeId, storePassword } = credentials(env);
  const url = new URL(
    "/validator/api/" +
      (parameter === "val_id" ? "validationserverAPI.php" : "merchantTransIDvalidationAPI.php"),
    providerOrigin(attempt.environment),
  );
  url.search = new URLSearchParams({
    [parameter]: value,
    store_id: storeId,
    store_passwd: storePassword,
    format: "json",
  }).toString();
  return url;
}

async function getProviderResult(url: URL) {
  let response: Response;
  try {
    response = await fetch(url, {
      method: "GET",
      redirect: "error",
      signal: AbortSignal.timeout(10_000),
    });
  } catch {
    throw new GatewayError("Could not verify the transaction with SSLCOMMERZ.");
  }
  return responseJson(response);
}

function clearRisk(value: string | number | undefined) {
  return value === "0" || value === 0;
}

function factsMatch(
  response: {
    tran_id?: string;
    amount?: string;
    currency?: string;
    currency_type?: string;
  },
  attempt: Transaction,
) {
  return (
    response.tran_id === attempt.merchantTransactionId &&
    amountMinor(response.amount) === attempt.amountMinor &&
    response.currency === attempt.currency &&
    (response.currency_type === undefined || response.currency_type === attempt.currency)
  );
}

const paymentReference = z.string().trim().min(1).max(160);

export async function validateSuccess(
  env: Env,
  attempt: Transaction,
  validationId: string,
): Promise<PaymentResult> {
  if (!/^[\w.-]{1,50}$/.test(validationId)) return { status: "Unknown" };
  const response = await getProviderResult(queryUrl(env, attempt, "val_id", validationId));
  const reference = paymentReference.safeParse(response.bank_tran_id);
  const method = paymentReference.safeParse(
    response.card_type ?? response.card_brand ?? "SSLCOMMERZ",
  );
  if (
    !["VALID", "VALIDATED"].includes(response.status ?? "") ||
    response.val_id !== validationId ||
    !factsMatch(response, attempt) ||
    !reference.success ||
    !method.success
  ) {
    return { status: "Unknown" };
  }
  return {
    status: "Paid",
    merchantTransactionId: response.tran_id!,
    environment: attempt.environment,
    amountMinor: amountMinor(response.amount!)!,
    currency: response.currency!,
    risk: clearRisk(response.risk_level) ? "clear" : "high",
    providerReference: reference.data,
    method: method.data,
  };
}

export async function queryTransaction(env: Env, attempt: Transaction): Promise<PaymentResult> {
  const data = await getProviderResult(
    queryUrl(env, attempt, "tran_id", attempt.merchantTransactionId),
  );
  const matches = data.element ?? [];
  if (data.APIConnect !== "DONE" || matches.length !== 1) return { status: "Unknown" };
  const response = matches[0]!;
  if (!factsMatch(response, attempt)) {
    return { status: "Unknown" };
  }
  const common = {
    merchantTransactionId: response.tran_id!,
    environment: attempt.environment,
    amountMinor: amountMinor(response.amount!)!,
    currency: response.currency!,
    risk: clearRisk(response.risk_level) ? ("clear" as const) : ("high" as const),
  };
  if (["VALID", "VALIDATED"].includes(response.status ?? "")) {
    if (response.risk_level !== undefined && !clearRisk(response.risk_level))
      return { status: "Unknown" };
    return response.val_id ? validateSuccess(env, attempt, response.val_id) : { status: "Unknown" };
  }
  if (["FAILED", "CANCELLED", "EXPIRED"].includes(response.status ?? "")) {
    const reason =
      response.status === "CANCELLED"
        ? "cancelled"
        : response.status === "EXPIRED"
          ? "expired"
          : "failed";
    return { ...common, status: "Failed", reason };
  }
  return { status: "Unknown" };
}
