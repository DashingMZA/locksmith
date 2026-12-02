import { describe, expect, it, vi } from "vitest";
import { join, validEmail } from "./waitlist";

const answer = (status: number) => vi.fn(async () => new Response("{}", { status })) as unknown as typeof fetch;

describe("validEmail", () => {
  it("accepts an address and refuses the rest", () => {
    expect(validEmail("dana@example.com")).toBe(true);
    for (const bad of ["", "dana", "dana@", "dana@example", "da na@example.com", `${"a".repeat(250)}@example.com`])
      expect(validEmail(bad)).toBe(false);
  });
});

describe("join", () => {
  it("posts the trimmed email and reports joined", async () => {
    const send = answer(201);
    expect(await join("  dana@example.com ", "", "https://list.example/join", send)).toBe("joined");
    expect(send).toHaveBeenCalledWith(
      "https://list.example/join",
      expect.objectContaining({ method: "POST", body: JSON.stringify({ email: "dana@example.com", source: "site" }) }),
    );
  });

  it("sends nothing for a bad address, a filled trap or a missing endpoint", async () => {
    const send = answer(201);
    expect(await join("nope", "", "https://list.example/join", send)).toBe("invalid");
    expect(await join("dana@example.com", "bot", "https://list.example/join", send)).toBe("joined");
    expect(await join("dana@example.com", "", "", send)).toBe("closed");
    expect(send).not.toHaveBeenCalled();
  });

  it("names what went wrong", async () => {
    expect(await join("dana@example.com", "", "https://list.example/join", answer(400))).toBe("invalid");
    expect(await join("dana@example.com", "", "https://list.example/join", answer(429))).toBe("busy");
    expect(await join("dana@example.com", "", "https://list.example/join", answer(500))).toBe("failed");
    const down = vi.fn(async () => {
      throw new Error("offline");
    }) as unknown as typeof fetch;
    expect(await join("dana@example.com", "", "https://list.example/join", down)).toBe("failed");
  });
});
