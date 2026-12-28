# Rafiq AI backend

Node.js API for Rafiq. The OpenAI key must be stored as the Render environment variable `OPENAI_API_KEY`; never put it in browser code or GitHub.

- `GET /healthz`
- `POST /api/chat` with `{ "messages": [{"role":"user","content":"..."}] }`

Set `OPENAI_MODEL` to a model available to your API project if needed.