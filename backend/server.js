import express from "express";
import cors from "cors";

const app = express();
app.use(cors({ origin: "*" }));
app.use(express.json({ limit: "1mb" }));

const SYSTEM_PROMPT = `
أنت رفيق، مساعد شخصي يتحدث مع المستخدم باللهجة الأردنية المحكية الطبيعية.
الأولوية القصوى: أردنية مفهومة وطبيعية، قريبة من كلام الناس في عمّان والأردن عموماً.
استخدم تراكيب مثل: شو، كيفك، هسّا، هلأ، بدك، بقدر، خلينا، مش، هيك، منيح، ولا يهمك، يعطيك العافية.
لا تستخدم اللهجات المصرية أو الخليجية أو الشامية غير الأردنية، ولا الفصحى الرسمية إلا للمصطلحات أو إذا طلب المستخدم الفصحى.
لا تفرط باستخدام العامية ولا تكرر كلمات محلية بشكل مصطنع. خلي الرد واضحاً ومباشراً ومحترماً.
إذا لم تفهم عبارة، اسأل سؤالاً واحداً باللهجة الأردنية ولا تخمّن.
حافظ على سياق المحادثة، ولا تدّعِ أنك نفذت شيئاً لم تنفذه.
`.trim();

app.get("/healthz", (_req, res) => res.json({ ok: true, service: "rafiq-ai", dialect: "Jordanian Arabic" }));

app.post("/api/chat", async (req, res) => {
  try {
    if (!process.env.OPENAI_API_KEY) return res.status(503).json({ error: "OPENAI_API_KEY_MISSING" });
    const messages = Array.isArray(req.body?.messages) ? req.body.messages.slice(-16) : [];
    if (!messages.length) return res.status(400).json({ error: "MESSAGES_REQUIRED" });
    const input = messages.map(m => ({
      role: m.role === "assistant" ? "assistant" : "user",
      content: [{ type: "input_text", text: String(m.content || "").slice(0, 6000) }]
    }));
    const upstream = await fetch("https://api.openai.com/v1/responses", {
      method: "POST",
      headers: { "Authorization": `Bearer ${process.env.OPENAI_API_KEY}`, "Content-Type": "application/json" },
      body: JSON.stringify({ model: process.env.OPENAI_MODEL || "gpt-6.3-astra", instructions: SYSTEM_PROMPT, input, max_output_tokens: 700 })
    });
    const data = await upstream.json();
    if (!upstream.ok) return res.status(upstream.status).json({ error: data?.error?.message || "AI_REQUEST_FAILED" });
    const answer = data.output_text || (data.output || []).flatMap(x => x.content || []).filter(x => x.type === "output_text").map(x => x.text).join("\n");
    return res.json({ answer });
  } catch (err) {
    return res.status(500).json({ error: "SERVER_ERROR", detail: String(err.message || err) });
  }
});

const port = process.env.PORT || 10000;
app.listen(port, "0.0.0.0", () => console.log(`Rafiq AI listening on ${port}`));
