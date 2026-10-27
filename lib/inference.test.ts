import { beforeEach, describe, expect, it, vi } from "vitest";

const chatCompletion = vi.fn();

vi.mock("@huggingface/inference", () => ({
  InferenceClient: vi.fn(function (this: { chatCompletion: typeof chatCompletion }) {
    this.chatCompletion = chatCompletion;
  }),
  INFERENCE_PROVIDERS: [
    "featherless-ai",
    "scaleway",
    "ovhcloud",
    "groq",
    "novita",
    "together",
  ],
}));

const MAPPING = {
  together: { status: "live", task: "conversational", providerId: "together-id" },
  "featherless-ai": {
    status: "live",
    task: "conversational",
    providerId: "featherless-id",
  },
  scaleway: { status: "live", task: "conversational", providerId: "scaleway-id" },
  groq: { status: "error", task: "conversational", providerId: "groq-id" },
};

function completion(content: string) {
  return {
    choices: [{ message: { content } }],
    usage: { prompt_tokens: 10, completion_tokens: 4 },
  };
}

describe("completeJson provider fallback", () => {
  beforeEach(() => {
    vi.resetModules();
    vi.unstubAllEnvs();
    vi.stubEnv("HUGGINGFACE_API_KEY", "hf_test");
    delete process.env.HF_PROVIDER;
    delete process.env.HF_MODEL;
    chatCompletion.mockReset();
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({
        ok: true,
        json: async () => ({ inferenceProviderMapping: MAPPING }),
      })),
    );
  });

  it("skips Together when pay-as-you-go is off and uses the next live provider", async () => {
    chatCompletion.mockImplementation(
      async (args: { provider?: string }) => {
        if (args.provider === "together") {
          throw new Error(
            JSON.stringify(
              "Pay-as-you-go is not enabled for provider together yet.",
            ),
          );
        }
        return completion('{"ok":true}');
      },
    );

    const { completeJson } = await import("./inference");
    const result = await completeJson("system", "user");

    expect(result.parsed).toEqual({ ok: true });
    expect(chatCompletion).toHaveBeenCalledTimes(1);
    expect(chatCompletion.mock.calls[0]?.[0]).toMatchObject({
      model: "meta-llama/Llama-3.3-70B-Instruct",
      provider: "featherless-ai",
    });
    expect(chatCompletion.mock.calls[0]?.[1]?.signal).toBeInstanceOf(AbortSignal);
  });

  it("continues past a pay-as-you-go refusal from the first free provider", async () => {
    chatCompletion.mockImplementation(
      async (args: { provider?: string }) => {
        if (args.provider === "featherless-ai") {
          throw new Error(
            "Pay-as-you-go is not enabled for provider featherless-ai yet.",
          );
        }
        return completion('{"ok":true}');
      },
    );

    const { completeJson } = await import("./inference");
    await completeJson("system", "user");

    expect(chatCompletion.mock.calls.map((call) => call[0].provider)).toEqual([
      "featherless-ai",
      "scaleway",
    ]);
  });

  it("tries the next provider when the first one is down", async () => {
    chatCompletion.mockImplementation(async (args: { provider?: string }) => {
      if (args.provider === "featherless-ai") {
        throw new Error("Internal Server Error");
      }
      return completion('{"ok":true}');
    });

    const { completeJson } = await import("./inference");
    const result = await completeJson("system", "user");

    expect(result.parsed).toEqual({ ok: true });
    expect(chatCompletion.mock.calls.map((call) => call[0].provider)).toEqual([
      "featherless-ai",
      "scaleway",
    ]);
  });

  it("does not try another provider after an unrelated failure", async () => {
    chatCompletion.mockRejectedValue(new Error("Invalid token"));

    const { completeJson } = await import("./inference");
    await expect(completeJson("system", "user")).rejects.toThrow(
      "Invalid token",
    );
    expect(chatCompletion).toHaveBeenCalledTimes(1);
  });

  it("rejects an unknown HF_PROVIDER instead of silently ignoring it", async () => {
    vi.stubEnv("HF_PROVIDER", "not-a-provider");
    const { completeJson } = await import("./inference");
    await expect(completeJson("system", "user")).rejects.toThrow(
      /HF_PROVIDER "not-a-provider"/,
    );
    expect(chatCompletion).not.toHaveBeenCalled();
  });

  it("honors HF_PROVIDER even when that provider is Together", async () => {
    vi.stubEnv("HF_PROVIDER", "together");
    chatCompletion.mockResolvedValue(completion('{"ok":true}'));

    const { completeJson } = await import("./inference");
    await completeJson("system", "user");

    expect(chatCompletion.mock.calls[0]?.[0]).toMatchObject({
      provider: "together",
    });
  });
});
