import test from "node:test";
import assert from "node:assert/strict";
import { createApp } from "../server.js";

test("app opens the Arabic chat directly and protects project administration", async (t) => {
  const prior = { OPENAI_ENABLE: process.env.OPENAI_ENABLE, GITHUB_ENABLE_DISPATCH: process.env.GITHUB_ENABLE_DISPATCH, RENDER_ENABLE_DEPLOYS: process.env.RENDER_ENABLE_DEPLOYS };
  process.env.OPENAI_ENABLE = "false";
  process.env.GITHUB_ENABLE_DISPATCH = "false";
  process.env.RENDER_ENABLE_DEPLOYS = "false";
  t.after(() => {
    for (const [key, value] of Object.entries(prior)) value === undefined ? delete process.env[key] : process.env[key] = value;
  });
  const app = createApp({ config: { NODE_ENV: "test", RAFIQ_ACCESS_TOKEN: "test-access-token", TRUST_PROXY: "0" } });
  const server = app.listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const origin = `http://127.0.0.1:${server.address().port}`;
  const request = (path, options = {}) => fetch(origin + path, options);

  const health = await request("/healthz");
  assert.equal(health.status, 200);
  assert.deepEqual(await health.json(), { ok: true, service: "rafiq-assistant", version: "3.0.0" });
  const shell = await request("/");
  assert.equal(shell.status, 200);
  const shellText = await shell.text();
  assert.match(shellText, /<html lang="ar" dir="rtl">/);
  assert.match(shellText, /<main id="appContent">/);
  assert.doesNotMatch(shellText, /loginPanel|accessToken/);
  assert.equal((await request("/manifest.webmanifest")).status, 200);
  assert.equal((await request("/icons/icon.svg")).status, 200);
  assert.equal((await request("/api/integrations/status")).status, 401);
  assert.equal((await request("/backend/server.js")).status, 404);

  const wrongLogin = await request("/api/auth/login", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ accessToken: "wrong" }) });
  assert.equal(wrongLogin.status, 401);
  const login = await request("/api/auth/login", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ accessToken: "test-access-token" }) });
  assert.equal(login.status, 200);
  const cookie = login.headers.get("set-cookie")?.split(";")[0];
  assert.ok(cookie?.startsWith("rafiq_session="));

  const authState = await request("/api/auth/status", { headers: { Cookie: cookie } });
  assert.equal((await authState.json()).authenticated, true);
  const badOrigin = await request("/api/auth/logout", { method: "POST", headers: { Cookie: cookie, Origin: "https://not-rafiq.example", "Content-Type": "application/json" }, body: "{}" });
  assert.equal(badOrigin.status, 403);

  const publicChat = await request("/api/chat", { method: "POST", headers: { Origin: origin, "Content-Type": "application/json" }, body: JSON.stringify({ messages: [{ role: "user", content: "مرحبا" }] }) });
  assert.equal(publicChat.status, 200);
  assert.match((await publicChat.json()).answer, /يا هلا/);
  const chat = await request("/api/chat", { method: "POST", headers: { Cookie: cookie, Origin: origin, "Content-Type": "application/json" }, body: JSON.stringify({ messages: [{ role: "user", content: "مرحبا" }] }) });
  assert.equal(chat.status, 200);
  assert.match((await chat.json()).answer, /يا هلا/);
  const deploy = await request("/api/render/deploy", { method: "POST", headers: { Cookie: cookie, Origin: origin, "Content-Type": "application/json" }, body: JSON.stringify({ serviceId: "srv_test", confirm: true }) });
  assert.equal(deploy.status, 403);
  const dispatch = await request("/api/github/workflows/dispatch", { method: "POST", headers: { Cookie: cookie, Origin: origin, "Content-Type": "application/json" }, body: JSON.stringify({ repository: "owner/repo", workflow: "ci.yml", ref: "main", confirm: true }) });
  assert.equal(dispatch.status, 403);

  const testPrompts = [
    ["كيفك رفيق؟", /كيف يومك/],
    ["شو أخبارك؟", /الحمد لله منيحة/],
    ["شو بتعملي اليوم؟", /اليوم بساعدك/],
    ["كم الساعة هسه؟", /هسّه الساعة/],
    ["مش فاهم عليك، وضّحيلي.", /ولا يهمك/],
    ["احكي معي باللهجة الأردنية.", /بلهجة عمّانية/],
  ];
  for (const [prompt, expected] of testPrompts) {
    const response = await request("/api/chat", { method: "POST", headers: { Origin: origin, "Content-Type": "application/json" }, body: JSON.stringify({ messages: [{ role: "user", content: prompt }] }) });
    assert.equal(response.status, 200, prompt);
    assert.match((await response.json()).answer, expected, prompt);
  }

  const time = await request("/api/tools/time?timeZone=Asia%2FAmman");
  assert.equal(time.status, 200);
  assert.equal((await time.json()).timeZone, "Asia/Amman");
  const conversion = await request("/api/chat", { method: "POST", headers: { Origin: origin, "Content-Type": "application/json" }, body: JSON.stringify({ messages: [{ role: "user", content: "حوّل 2 km إلى mi" }] }) });
  assert.equal(conversion.status, 200);
  assert.match((await conversion.json()).answer, /1\.2427/);

  const logout = await request("/api/auth/logout", { method: "POST", headers: { Cookie: cookie, Origin: origin, "Content-Type": "application/json" }, body: "{}" });
  assert.equal(logout.status, 200);
  assert.equal((await (await request("/api/auth/status", { headers: { Cookie: cookie } })).json()).authenticated, false);
});
