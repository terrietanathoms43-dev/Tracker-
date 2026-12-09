import { describe, expect, it } from "vitest";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import manifest from "../../app/manifest";

describe("Trackwise installation", () => {
  it("launches the existing root route in a standalone window", () => {
    expect(manifest()).toMatchObject({ id: "/", start_url: "/", scope: "/", display: "standalone" });
  });

  it("ships correctly sized PNG icons for browser installation", () => {
    const icons = manifest().icons ?? [];
    for (const size of [192, 512]) {
      const icon = icons.find(entry => entry.sizes === `${size}x${size}`);
      expect(icon).toBeDefined();
      const data = readFileSync(resolve(process.cwd(), "public", "." + icon!.src));
      expect(data.subarray(0, 8)).toEqual(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
      expect(data.readUInt32BE(16)).toBe(size);
      expect(data.readUInt32BE(20)).toBe(size);
    }
    expect(existsSync(resolve(process.cwd(), "app/apple-icon.png"))).toBe(true);
  });
});
