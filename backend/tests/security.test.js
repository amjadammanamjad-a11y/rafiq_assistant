import test from "node:test";
import assert from "node:assert/strict";
import { constantTimeEqual, createSessionSigner, isAllowedRepo, normalizeMessages, parseAllowlist, parseCookies } from "../security.js";

test("session cookies are signed, expire, and reject tampering", () => {
  const signer = createSessionSigner("a-long-test-secret", 60);
  const token = signer.issue(1_800_000_000_000);
  assert.equal(signer.verify(token, 1_800_000_010_000), true);
  assert.equal(signer.verify(token, 1_800_000_061_000), false);
  assert.equal(signer.verify(`${token}x`, 1_800_000_010_000), false);
  assert.equal(signer.verify("", 1_800_000_010_000), false);
});

test("constant time comparison only accepts identical non-empty values", () => {
  assert.equal(constantTimeEqual("secret", "secret"), true);
  assert.equal(constantTimeEqual("secret", "other"), false);
  assert.equal(constantTimeEqual("", ""), false);
});

test("message normalization limits history, length, and roles", () => {
  const input = Array.from({ length: 20 }, (_, index) => ({ role: index === 0 ? "system" : index % 2 ? "user" : "assistant", content: " x ".repeat(2000) }));
  const result = normalizeMessages(input);
  assert.equal(result.length, 16);
  assert.equal(result[0].role, "assistant");
  assert.equal(result.at(-1).content[0].text.length, 4000);
});

test("repo allowlist rejects malformed and unlisted repositories", () => {
  const allowlist = parseAllowlist("Owner/Repo, bad value,another/project");
  assert.equal(isAllowedRepo("owner/repo", allowlist), true);
  assert.equal(isAllowedRepo("owner/other", allowlist), false);
  assert.equal(isAllowedRepo("owner/repo/extra", allowlist), false);
});

test("cookie parser ignores malformed values and decodes safe values", () => {
  assert.deepEqual(parseCookies("a=hello%20there; broken; rafiq_session=123.sig"), { a: "hello there", rafiq_session: "123.sig" });
});
