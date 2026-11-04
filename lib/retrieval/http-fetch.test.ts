import { afterEach, describe, expect, it, vi } from "vitest";
import { fetchPageText, htmlToText, isPublicHttpUrl } from "./http-fetch";

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("htmlToText", () => {
  it("drops scripts and nav and keeps the article sentence", () => {
    const text = htmlToText(`
      <html><head><style>body{color:red}</style></head>
      <body>
        <nav>Home Fees</nav>
        <script>alert(1)</script>
        <p>From 1 July 2026 the partner visa charge increases.</p>
        <footer>Privacy</footer>
      </body></html>
    `);
    expect(text).toContain(
      "From 1 July 2026 the partner visa charge increases.",
    );
    expect(text).not.toContain("alert");
    expect(text).not.toContain("Privacy");
    expect(text).not.toContain("Home Fees");
  });
});

describe("isPublicHttpUrl", () => {
  it("accepts public https and refuses loopback", () => {
    expect(isPublicHttpUrl("https://immi.homeaffairs.gov.au/fees")).toBe(true);
    expect(isPublicHttpUrl("http://127.0.0.1/secret")).toBe(false);
    expect(isPublicHttpUrl("https://user:pass@example.com/a")).toBe(false);
    expect(isPublicHttpUrl("file:///etc/passwd")).toBe(false);
  });
});

describe("fetchPageText", () => {
  it("reads a bounded response stream", async () => {
    const fetchMock = vi.fn<typeof fetch>(
      async () =>
        new Response("  A   public update  ", {
          headers: { "content-type": "text/plain" },
        }),
    );
    vi.stubGlobal("fetch", fetchMock);

    await expect(fetchPageText("https://example.com/update")).resolves.toBe(
      "A public update",
    );
    expect(fetchMock.mock.calls[0]?.[1]?.signal).toBeInstanceOf(AbortSignal);
  });

  it("cancels the stream as soon as it exceeds one megabyte", async () => {
    const cancelled = vi.fn();
    let pulls = 0;
    const body = new ReadableStream<Uint8Array>({
      pull(controller) {
        controller.enqueue(new Uint8Array(600_000));
        pulls += 1;
      },
      cancel: cancelled,
    });
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          ({
            ok: true,
            headers: new Headers({ "content-type": "text/plain" }),
            body,
          }) as Response,
      ),
    );

    await expect(
      fetchPageText("https://example.com/large"),
    ).resolves.toBeNull();
    expect(cancelled).toHaveBeenCalledTimes(1);
  });
});
