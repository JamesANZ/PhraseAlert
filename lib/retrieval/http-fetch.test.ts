import { describe, expect, it } from "vitest";
import { htmlToText, isPublicHttpUrl } from "./http-fetch";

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
    expect(text).toContain("From 1 July 2026 the partner visa charge increases.");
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
