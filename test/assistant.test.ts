import assert from "node:assert/strict";
import { test } from "node:test";

import {
  assistantRequest,
  preferenceExclusions,
  preferenceTerms,
  type AssistantPackage,
} from "../src/modules/assistant/assistant.service.js";
import { selectPackageIds } from "../src/modules/assistant/gemini.js";

const offer: AssistantPackage = {
  id: "672400000000000000000001",
  name: "Wedding feast",
  category: "Banquet",
  summary: "Kacchi biryani with cucumber salad",
  cover: null,
  minGuests: 10,
  guestCount: 20,
  unitPriceMinor: 50000,
  totalMinor: 1000000,
  currency: "BDT",
  menu: [
    { name: "Kacchi biryani", foodCategory: "Main" },
    { name: "Cucumber salad", foodCategory: "Side" },
  ],
  detailHref: "/packages/672400000000000000000001",
  preferenceMatchCount: 0,
  preferenceTermCount: 0,
};

test("assistant input is bounded, strict and supports missing context for clarification", () => {
  assert.equal(assistantRequest.safeParse({ message: "Find a package" }).success, true);
  assert.equal(
    assistantRequest.safeParse({
      message: "Find a package",
      eventType: "Wedding",
      guestCount: 20,
      budgetMinor: 1_000_000,
      ignored: "unexpected",
    }).success,
    false,
  );
  assert.equal(
    assistantRequest.safeParse({ message: "x".repeat(701), eventType: "Wedding" }).success,
    false,
  );
  assert.equal(
    assistantRequest.safeParse({
      message: "Find a package",
      eventType: "Wedding",
      guestCount: 100_001,
      budgetMinor: 1_000_000,
    }).success,
    false,
  );
});

test("preference matching normalizes text and ignores generic filler words", () => {
  assert.deepEqual(preferenceTerms("  Vegetarian food with mild spice "), [
    "vegetarian",
    "mild",
    "spice",
  ]);
  assert.deepEqual(preferenceTerms("vegetarian, no beef"), ["vegetarian"]);
  assert.deepEqual(preferenceExclusions("vegetarian, no beef"), ["beef"]);
});

test("Gemini can only choose validated IDs and receives bounded public catalogue context", async () => {
  let outbound = "";
  let outboundUrl = "";
  const selected = await selectPackageIds(
    "test-key",
    "gemini-test",
    {
      eventKeywords: ["wedding"],
      guestCount: 20,
      budgetMinor: 1_000_000,
      preferenceTermCount: 0,
    },
    [offer],
    async (input, init) => {
      outbound = String(init?.body);
      outboundUrl = String(input);
      assert.equal(new Headers(init?.headers).get("x-goog-api-key"), "test-key");
      return Response.json({
        candidates: [
          {
            content: {
              parts: [{ text: JSON.stringify({ packageIds: [offer.id] }) }],
            },
          },
        ],
      });
    },
  );
  assert.deepEqual(selected, [offer.id]);
  assert.doesNotMatch(outboundUrl, /test-key/);
  const request = JSON.parse(outbound) as {
    contents: { parts: { text: string }[] }[];
  };
  const context = JSON.parse(request.contents[0]!.parts[0]!.text) as {
    packages: { estimatedTotalMinor: number }[];
  };
  assert.equal(context.packages[0]?.estimatedTotalMinor, 1_000_000);
  assert.doesNotMatch(request.contents[0]!.parts[0]!.text, /summary|cover|detailHref/);

  await assert.rejects(
    selectPackageIds(
      "test-key",
      "gemini-test",
      {
        eventKeywords: [],
        guestCount: 20,
        budgetMinor: 1_000_000,
        preferenceTermCount: 0,
      },
      [offer],
      async () =>
        Response.json({
          candidates: [
            {
              content: {
                parts: [
                  {
                    text: JSON.stringify({ packageIds: ["672400000000000000000002"] }),
                  },
                ],
              },
            },
          ],
        }),
    ),
    /unknown package ID/,
  );
});
