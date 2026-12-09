import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import { describe, expect, it } from "vitest";
import { precompressAssets } from "./precompress";

describe("precompressAssets", () => {
  it.each([
    ["assets/app.js", true, "x".repeat(4096)],
    ["assets/app.css", true, "a{}".repeat(1024)],
    ["index.html", false, "<p></p>".repeat(1024)],
    ["assets/tiny.js", false, "x"],
    ["fonts/a.woff2", false, "x".repeat(4096)],
  ])("%s gets encoded siblings: %s", (name, encoded, body) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "precompress-"));
    fs.mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
    fs.writeFileSync(path.join(dir, name), body);

    precompressAssets(dir);

    expect(fs.existsSync(path.join(dir, `${name}.br`))).toBe(encoded);
    expect(fs.existsSync(path.join(dir, `${name}.gz`))).toBe(encoded);
    if (encoded) {
      const br = zlib.brotliDecompressSync(fs.readFileSync(path.join(dir, `${name}.br`)));
      const gz = zlib.gunzipSync(fs.readFileSync(path.join(dir, `${name}.gz`)));
      expect(br.toString()).toBe(body);
      expect(gz.toString()).toBe(body);
    }
    fs.rmSync(dir, { recursive: true, force: true });
  });
});
