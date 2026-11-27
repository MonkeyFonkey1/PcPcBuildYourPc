import assert from "node:assert/strict";
import { test } from "node:test";
import { parseApiBaseUrl } from "../src/api/config.ts";

test("uses the local default only for unset or blank configuration", () => {
  for (const value of [undefined, "", "  "]) {
    assert.equal(parseApiBaseUrl(value), "http://localhost:3000");
  }
});

test("normalizes origin casing, default ports and a trailing slash", () => {
  assert.equal(parseApiBaseUrl(" HTTPS://API.Example.COM:443/ "), "https://api.example.com");
  assert.equal(parseApiBaseUrl("http://localhost:3100/"), "http://localhost:3100");
  assert.equal(parseApiBaseUrl("http://[::1]:3100/"), "http://[::1]:3100");
});

test("rejects paths so /api is never accidentally duplicated", () => {
  for (const value of ["https://api.example.com/api", "https://api.example.com/app", "https://api.example.com/a/.."]) {
    assert.throws(() => parseApiBaseUrl(value), /VITE_API_BASE_URL/);
  }
});

test("rejects queries, fragments and credentials without disclosing their values", () => {
  for (const value of [
    "https://api.example.com/?token=private-value",
    "https://api.example.com/#private-value",
    "https://user:private-value@api.example.com",
    "https://user:private-value@",
  ]) {
    assert.throws(() => parseApiBaseUrl(value), (error) => {
      assert.match(error.message, /VITE_API_BASE_URL/);
      assert.ok(!error.message.includes("private-value"));
      return true;
    });
  }
});

test("rejects malformed values and non-HTTP schemes", () => {
  for (const value of ["not-a-url", "/api", "ftp://api.example.com", "null", "https://api.example.com:99999"]) {
    assert.throws(() => parseApiBaseUrl(value), /VITE_API_BASE_URL/);
  }
});

test("rejects URL-parser repairs and wildcard hosts", () => {
  for (const value of ["https:api.example.com", "https:///api.example.com", "https://*.example.com", "https://api.exa\nmple.com", "https://api.example.com\\"]) {
    assert.throws(() => parseApiBaseUrl(value), /VITE_API_BASE_URL/);
  }
});
