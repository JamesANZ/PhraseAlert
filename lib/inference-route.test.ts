import { describe, expect, it } from "vitest";
import {
  conversationalProvidersFromMapping,
  inferenceErrorMessage,
  isSkippableProviderFailure,
  orderProviderAttempts,
  paygDisabledProvider,
  splitModelRoute,
} from "./inference-route";

const KNOWN = [
  "deepinfra",
  "featherless-ai",
  "scaleway",
  "ovhcloud",
  "groq",
  "novita",
  "together",
];

/** Live Hub mapping for Llama 3.3 70B Instruct as of December 2026. */
const CURRENT_LLAMA_MAPPING = {
  "amazon-bedrock": {
    status: "live",
    providerId: "meta-llama/llama-3.3-70b-instruct",
    task: "conversational",
  },
  coreweave: {
    status: "live",
    providerId: "meta-llama/llama-3.3-70b-instruct",
    task: "conversational",
  },
  deepinfra: {
    status: "live",
    providerId: "meta-llama/llama-3.3-70b-instruct",
    task: "conversational",
  },
  parasail: {
    status: "live",
    providerId: "meta-llama/llama-3.3-70b-instruct",
    task: "conversational",
  },
};

const LLAMA_MAPPING = {
  together: {
    status: "live",
    providerId: "meta-llama/Llama-3.3-70B-Instruct-Turbo",
    task: "conversational",
  },
  "featherless-ai": {
    status: "live",
    providerId: "meta-llama/Llama-3.3-70B-Instruct",
    task: "conversational",
  },
  scaleway: {
    status: "live",
    providerId: "llama-3.3-70b-instruct",
    task: "conversational",
  },
  ovhcloud: {
    status: "live",
    providerId: "Meta-Llama-3_3-70B-Instruct",
    task: "conversational",
  },
  groq: {
    status: "error",
    providerId: "llama-3.3-70b-versatile",
    task: "conversational",
  },
  novita: {
    status: "error",
    providerId: "meta-llama/llama-3.3-70b-instruct",
    task: "conversational",
  },
};

describe("conversationalProvidersFromMapping", () => {
  it("keeps live conversational providers in Hub order and drops unhealthy ones", () => {
    expect(conversationalProvidersFromMapping(LLAMA_MAPPING)).toEqual([
      "together",
      "featherless-ai",
      "scaleway",
      "ovhcloud",
    ]);
  });

  it("reads the array mapping shape", () => {
    expect(
      conversationalProvidersFromMapping([
        { provider: "scaleway", status: "live", task: "conversational" },
        { provider: "together", status: "staging", task: "conversational" },
      ]),
    ).toEqual(["scaleway"]);
  });
});

describe("orderProviderAttempts", () => {
  it("tries free-access providers before Together", () => {
    expect(
      orderProviderAttempts(conversationalProvidersFromMapping(LLAMA_MAPPING), {
        knownProviders: KNOWN,
      }),
    ).toEqual(["featherless-ai", "scaleway", "ovhcloud", "together"]);
  });

  it("pins an explicit provider first", () => {
    expect(
      orderProviderAttempts(["together", "featherless-ai"], {
        knownProviders: KNOWN,
        pinned: "together",
      }),
    ).toEqual(["together", "featherless-ai"]);
  });

  it("moves a provider that already refused pay-as-you-go to the end", () => {
    expect(
      orderProviderAttempts(["featherless-ai", "scaleway"], {
        knownProviders: KNOWN,
        blocked: ["featherless-ai"],
      }),
    ).toEqual(["scaleway", "featherless-ai"]);
  });

  it("uses DeepInfra when it is the only live provider this client can call", () => {
    expect(conversationalProvidersFromMapping(CURRENT_LLAMA_MAPPING)).toEqual([
      "amazon-bedrock",
      "coreweave",
      "deepinfra",
      "parasail",
    ]);
    expect(
      orderProviderAttempts(
        conversationalProvidersFromMapping(CURRENT_LLAMA_MAPPING),
        { knownProviders: KNOWN },
      ),
    ).toEqual(["deepinfra"]);
  });
});

describe("splitModelRoute", () => {
  it("leaves a plain model id unchanged", () => {
    expect(splitModelRoute("meta-llama/Llama-3.3-70B-Instruct", KNOWN)).toEqual(
      {
        modelId: "meta-llama/Llama-3.3-70B-Instruct",
        pinnedProvider: null,
      },
    );
  });

  it("pins a provider suffix and ignores router policies", () => {
    expect(
      splitModelRoute("meta-llama/Llama-3.3-70B-Instruct:scaleway", KNOWN),
    ).toEqual({
      modelId: "meta-llama/Llama-3.3-70B-Instruct",
      pinnedProvider: "scaleway",
    });
    expect(
      splitModelRoute("meta-llama/Llama-3.3-70B-Instruct:preferred", KNOWN),
    ).toEqual({
      modelId: "meta-llama/Llama-3.3-70B-Instruct",
      pinnedProvider: null,
    });
  });
});

describe("pay-as-you-go errors", () => {
  it("recognizes the quoted InferenceClient error body", () => {
    const error = new Error(
      JSON.stringify("Pay-as-you-go is not enabled for provider together yet."),
    );
    expect(inferenceErrorMessage(error)).toBe(
      "Pay-as-you-go is not enabled for provider together yet.",
    );
    expect(paygDisabledProvider(error)).toBe("together");
    expect(isSkippableProviderFailure(error)).toBe(true);
  });

  it("skips a down provider and does not skip auth failures", () => {
    expect(isSkippableProviderFailure(new Error("Internal Server Error"))).toBe(
      true,
    );
    expect(isSkippableProviderFailure(new Error("Invalid token"))).toBe(false);
    expect(isSkippableProviderFailure(new Error("Unauthorized"))).toBe(false);
  });
});
