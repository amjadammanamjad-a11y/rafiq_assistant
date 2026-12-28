import crypto from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";
import express from "express";
import { convertCurrency, convertUnits, getTime, getWeather, searchWikipedia } from "./public_tools.js";
import { assistantTools, dispatchGitHubWorkflow, integrationStatus, listGitHubRepositories, listGitHubWorkflowRuns, listRenderDeploys, listRenderServices, runReadTool, triggerRenderDeploy } from "./integrations.js";
import { constantTimeEqual, createSessionSigner, normalizeMessages, parseCookies, SYSTEM_INSTRUCTIONS } from "./security.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(here, "..");
const COOKIE_NAME = "rafiq_session";
const model = process.env.OPENAI_MODEL || "gpt-6.3-astra";

function limiter({ windowMs, limit }) {
  const rows = new Map();
  return (req, res, next) => {
    const now = Date.now();
    const key = req.ip || req.socket.remoteAddress || "unknown";
    const current = rows.get(key);
    const entry = !current || current.until <= now ? { count: 0, until: now + windowMs } : current;
    entry.count += 1;
    rows.set(key, entry);
    if (rows.size > 2000) for (const [candidate, value] of rows) if (value.until <= now) rows.delete(candidate);
    if (entry.count > limit) return res.status(429).json({ error: "طلبات كثيرة، استني شوي وجربي مرة ثانية." });
    next();
  };
}

function escapeProviderError(response) {
  const err = new Error("تعذّر الاتصال بخدمة الذكاء الاصطناعي.");
  err.status = response.status;
  return err;
}

async function requestAssistant(messages) {
  if (process.env.OPENAI_ENABLE !== "true") {
    const error = new Error("الذكاء الاصطناعي متوقف افتراضياً حتى ما يصير استخدام أو تكلفة بدون موافقتك. فعّليه بإعداد OPENAI_ENABLE=true بعد الموافقة.");
    error.status = 503;
    throw error;
  }
  if (!process.env.OPENAI_API_KEY) {
    const error = new Error("خدمة الذكاء الاصطناعي مش مهيّأة؛ أضيفي OPENAI_API_KEY على الخادم.");
    error.status = 503;
    throw error;
  }
  let payload = { model, instructions: SYSTEM_INSTRUCTIONS, input: messages, tools: assistantTools, tool_choice: "auto", max_output_tokens: 700, store: false };
  for (let round = 0; round < 4; round += 1) {
    const response = await fetch("https://api.openai.com/v1/responses", {
      method: "POST",
      headers: { Authorization: `Bearer ${process.env.OPENAI_API_KEY}`, "Content-Type": "application/json" },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(25000),
    });
    if (!response.ok) throw escapeProviderError(response);
    const data = await response.json();
    const calls = (data.output || []).filter((item) => item.type === "function_call");
    if (!calls.length) {
      const answer = data.output_text || (data.output || []).flatMap((item) => item.content || []).filter((item) => item.type === "output_text").map((item) => item.text).join("\n");
      return String(answer || "ما وصلني رد واضح، جرّبي تحكيلي مرة ثانية.").slice(0, 8000);
    }
    if (round === 3 || calls.length > 4) break;
    const outputs = [];
    for (const call of calls) {
      let result;
      try { result = await runReadTool(call.name, JSON.parse(call.arguments || "{}")); }
      catch (error) { result = { error: String(error.message || "تعذّر تنفيذ القراءة.") }; }
      outputs.push({ type: "function_call_output", call_id: call.call_id, output: JSON.stringify(result).slice(0, 16000) });
    }
    payload = { model, instructions: SYSTEM_INSTRUCTIONS, input: [...payload.input, ...data.output, ...outputs], tools: assistantTools, tool_choice: "auto", max_output_tokens: 700, store: false };
  }
  return "وصلت للحد الآمن لعدد خطوات قراءة الخدمات في هالرد. احكيلي شو بدك أفحص تحديداً.";
}

export function createApp({ config = process.env } = {}) {
  if (config.NODE_ENV === "production" && !config.RAFIQ_ACCESS_TOKEN) throw new Error("Set RAFIQ_ACCESS_TOKEN before running Rafiq in production.");
  const app = express();
  app.disable("x-powered-by");
  app.set("trust proxy", config.TRUST_PROXY === undefined ? 1 : Number(config.TRUST_PROXY));
  const configuredToken = config.RAFIQ_ACCESS_TOKEN || "";
  const signer = createSessionSigner(configuredToken || config.SESSION_SECRET || "local-development-session-key");
  const activeSessions = new Map();
  const loginLimit = limiter({ windowMs: 10 * 60 * 1000, limit: 12 });
  const chatLimit = limiter({ windowMs: 60 * 1000, limit: 30 });
  const cookieSecure = config.NODE_ENV === "production";

  app.use((req, res, next) => {
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("X-Frame-Options", "DENY");
    res.setHeader("Referrer-Policy", "no-referrer");
    res.setHeader("Permissions-Policy", "camera=(self), microphone=(self), geolocation=()");
    res.setHeader("Content-Security-Policy", "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; media-src 'self' blob:; connect-src 'self' https://api.openai.com; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'");
    if (cookieSecure) res.setHeader("Strict-Transport-Security", "max-age=15552000; includeSubDomains");
    next();
  });
  app.use(express.json({ limit: "128kb" }));

  const authenticated = (req) => {
    if (!configuredToken) return config.NODE_ENV !== "production";
    const token = parseCookies(req.headers.cookie)[COOKIE_NAME];
    const expiresAt = activeSessions.get(token);
    if (!expiresAt || expiresAt <= Date.now()) { activeSessions.delete(token); return false; }
    return signer.verify(token);
  };
  const requireAuth = (req, res, next) => {
    if (!authenticated(req)) return res.status(401).json({ error: "سجّلي دخولك عشان تكمّلي." });
    next();
  };
  const sameOrigin = (req, res, next) => {
    const origin = req.get("origin");
    if (!origin) return res.status(403).json({ error: "الطلب لازم يجي من واجهة رفيق." });
    try {
      const incoming = new URL(origin);
      const expected = `${req.protocol}://${req.get("host")}`;
      if (incoming.origin !== expected) return res.status(403).json({ error: "مصدر الطلب غير مسموح." });
    } catch { return res.status(403).json({ error: "مصدر الطلب غير صالح." }); }
    next();
  };

  app.get("/healthz", (_req, res) => res.json({ ok: true, service: "rafiq-assistant", version: "3.0.0" }));
  app.get("/api/auth/status", (req, res) => res.json({ loginRequired: Boolean(configuredToken), authenticated: authenticated(req) }));
  app.post("/api/auth/login", loginLimit, (req, res) => {
    if (!configuredToken) return res.json({ ok: true, loginRequired: false });
    if (!constantTimeEqual(req.body?.accessToken, configuredToken)) return res.status(401).json({ error: "رمز الدخول مش صحيح." });
    const maxAge = 12 * 60 * 60 * 1000;
    const session = signer.issue();
    activeSessions.set(session, Date.now() + maxAge);
    for (const [token, expiresAt] of activeSessions) if (expiresAt <= Date.now()) activeSessions.delete(token);
    res.cookie(COOKIE_NAME, session, { httpOnly: true, secure: cookieSecure, sameSite: "strict", path: "/", maxAge });
    res.json({ ok: true, loginRequired: true });
  });
  app.post("/api/auth/logout", requireAuth, sameOrigin, (req, res) => {
    activeSessions.delete(parseCookies(req.headers.cookie)[COOKIE_NAME]);
    res.clearCookie(COOKIE_NAME, { httpOnly: true, secure: cookieSecure, sameSite: "strict", path: "/" });
    res.json({ ok: true });
  });

  app.get("/api/integrations/status", requireAuth, (_req, res) => res.json(integrationStatus()));
  app.get("/api/integrations/overview", requireAuth, async (_req, res) => {
    const result = await Promise.allSettled([listGitHubRepositories(), listRenderServices()]);
    res.json({
      github: result[0].status === "fulfilled" ? { ok: true, repositories: result[0].value } : { ok: false, error: String(result[0].reason?.message || "GitHub غير متاح.") },
      render: result[1].status === "fulfilled" ? { ok: true, services: result[1].value } : { ok: false, error: String(result[1].reason?.message || "Render غير متاح.") },
      status: integrationStatus(),
    });
  });
  app.get("/api/integrations/database", requireAuth, async (_req, res) => {
    try { res.json(await runReadTool("database_overview")); }
    catch (error) { res.status(503).json({ error: String(error.message || "قاعدة البيانات غير متاحة.") }); }
  });
  app.get("/api/tools/time", requireAuth, (req, res) => {
    try { res.json(getTime(String(req.query.timeZone || "Asia/Amman"))); }
    catch (error) { res.status(400).json({ error: error.message }); }
  });
  app.get("/api/tools/search", requireAuth, async (req, res) => {
    try { res.json(await searchWikipedia(String(req.query.q || ""))); }
    catch (error) { res.status(502).json({ error: String(error.message || "تعذّر البحث.") }); }
  });
  app.get("/api/tools/weather", requireAuth, async (req, res) => {
    try { res.json(await getWeather(String(req.query.place || ""))); }
    catch (error) { res.status(502).json({ error: String(error.message || "تعذّر جلب الطقس.") }); }
  });
  app.get("/api/tools/convert", requireAuth, async (req, res) => {
    try {
      const amount = String(req.query.amount || "");
      const from = String(req.query.from || "");
      const to = String(req.query.to || "");
      res.json(/^[A-Za-z]{3}$/.test(from) && /^[A-Za-z]{3}$/.test(to) ? await convertCurrency(amount, from, to) : convertUnits(amount, from, to));
    } catch (error) { res.status(400).json({ error: String(error.message || "تعذّر التحويل.") }); }
  });
  app.get("/api/github/workflows", requireAuth, async (req, res) => {
    try { res.json(await listGitHubWorkflowRuns(String(req.query.repository || ""))); }
    catch (error) { res.status(403).json({ error: String(error.message || "تعذّر قراءة حالة GitHub Actions.") }); }
  });
  app.get("/api/render/deploys", requireAuth, async (req, res) => {
    try { res.json(await listRenderDeploys(String(req.query.serviceId || ""))); }
    catch (error) { res.status(403).json({ error: String(error.message || "تعذّر قراءة عمليات النشر.") }); }
  });
  app.post("/api/github/workflows/dispatch", requireAuth, sameOrigin, async (req, res) => {
    try { res.json(await dispatchGitHubWorkflow({ repository: req.body?.repository, workflow: req.body?.workflow, ref: req.body?.ref, confirm: req.body?.confirm === true })); }
    catch (error) { res.status(403).json({ error: String(error.message || "تعذّر تشغيل workflow.") }); }
  });
  app.post("/api/render/deploy", requireAuth, sameOrigin, async (req, res) => {
    try { res.status(202).json(await triggerRenderDeploy({ serviceId: req.body?.serviceId, confirm: req.body?.confirm === true })); }
    catch (error) { res.status(403).json({ error: String(error.message || "تعذّر بدء النشر.") }); }
  });

  app.post("/api/chat", requireAuth, sameOrigin, chatLimit, async (req, res) => {
    const messages = normalizeMessages(req.body?.messages);
    if (!messages.length) return res.status(400).json({ error: "اكتبي رسالة أول." });
    const prompt = messages.at(-1)?.content?.[0]?.text || "";
    const userZone = String(req.body?.timeZone || "Asia/Amman").slice(0, 80);
    const weatherMatch = prompt.match(/(?:الطقس|طقس|كيف الجو|حالة الجو).*?(?:في|بـ)\s*(.+)$/i);
    const searchMatch = prompt.match(/^(?:ابحث|دور(?:لي)?|فتش(?:لي)?)(?:\s+عن)?\s+(.+)$/i);
    const currencyMatch = prompt.match(/(?:حوّل|حول|كم يساوي)\s*([\d.,]+)\s*([A-Z]{3})\s*(?:إلى|الى|ل|to)\s*([A-Z]{3})/i);
    const conversionMatch = prompt.match(/(?:حوّل|حول|كم يساوي)\s*([\d.,]+)\s*([a-zA-Z]{1,3})\s*(?:إلى|الى|ل|to)\s*([a-zA-Z]{1,3})/i);
    const timeAsked = /(?:الساعة|الوقت|توقيت)/i.test(prompt);
    try {
      if (weatherMatch) {
        const weather = await getWeather(weatherMatch[1].trim());
        const c = weather.current;
        return res.json({ answer: `الجو بـ${weather.place}: الحرارة ${c.temperature_2m}°، والمحسوسة ${c.apparent_temperature}°، والرطوبة ${c.relative_humidity_2m}%، والرياح ${c.wind_speed_10m}. هاي قراءة وقت ${c.time} من ${weather.source}.`, sources: [{ title: `طقس ${weather.place} — ${weather.source}`, url: `https://open-meteo.com/` }] });
      }
      if (searchMatch) {
        const data = await searchWikipedia(searchMatch[1]);
        const sources = data.results.map((item) => ({ title: item.title, url: item.url }));
        const answer = data.results.length ? `لقيتلك نتائج من ${data.source}:\n${data.results.map((item, i) => `${i + 1}. ${item.title}: ${item.snippet}`).join("\n")}\nوقت البحث: ${data.checkedAt}.` : `ما لقيت نتائج واضحة على ويكيبيديا العربية عن ${searchMatch[1]}.`;
        return res.json({ answer, sources });
      }
      if (currencyMatch) {
        const result = await convertCurrency(currencyMatch[1].replace(",", "."), currencyMatch[2], currencyMatch[3]);
        return res.json({ answer: `${result.amount} ${result.from} تقريباً ${result.result} ${result.to}، حسب سعر ${result.date} من ${result.source}.`, sources: [{ title: `أسعار صرف ${result.date} — ${result.source}`, url: "https://frankfurter.dev/" }] });
      }
      if (conversionMatch) {
        const result = convertUnits(conversionMatch[1].replace(",", "."), conversionMatch[2], conversionMatch[3]);
        return res.json({ answer: `${result.amount} ${result.from} تساوي ${result.result} ${result.to}.` });
      }
      if (timeAsked) {
        const zoneMatch = prompt.match(/[A-Za-z_]+\/[A-Za-z_+-]+(?:\/[A-Za-z_+-]+)?/);
        const data = getTime(zoneMatch?.[0] || userZone);
        return res.json({ answer: `هسا الساعة ${data.formatted} حسب ${data.timeZone}.` });
      }
      res.json({ answer: await requestAssistant(messages) });
    }
    catch (error) {
      const status = [401, 403, 429, 503].includes(error.status) ? error.status : 502;
      res.status(status).json({ error: error.status === 503 ? error.message : "صار خلل بالاتصال، جرّبي كمان شوي." });
    }
  });

  app.use("/api", (_req, res) => res.status(404).json({ error: "المسار المطلوب مش موجود." }));
  const files = new Map([["/", "index.html"], ["/index.html", "index.html"], ["/app.js", "app.js"], ["/styles.css", "styles.css"], ["/manifest.webmanifest", "manifest.webmanifest"], ["/sw.js", "sw.js"], ["/icons/icon.svg", "icons/icon.svg"]]);
  app.get("*", (req, res, next) => {
    const file = files.get(req.path);
    if (!file) return next();
    res.setHeader("Cache-Control", file === "index.html" ? "no-cache" : "public, max-age=300");
    res.sendFile(path.join(projectRoot, file));
  });
  app.use((_req, res) => res.status(404).send("مش لاقية الصفحة المطلوبة."));
  app.use((error, _req, res, _next) => {
    if (error.type === "entity.too.large") return res.status(413).json({ error: "الطلب كبير زيادة." });
    if (error.type === "entity.parse.failed") return res.status(400).json({ error: "صيغة الطلب مش سليمة." });
    console.error("Rafiq request failed:", error.message);
    res.status(500).json({ error: "صار خلل داخلي بالخادم." });
  });
  return app;
}

export function startServer() {
  const app = createApp();
  const port = Number(process.env.PORT || 10000);
  return app.listen(port, "0.0.0.0", () => console.log(`Rafiq listening on ${port}`));
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) startServer();
