import { isAllowedRepo, parseAllowlist } from "./security.js";
import { convertCurrency, convertUnits, getTime, getWeather, searchWikipedia } from "./public_tools.js";

const githubBase = "https://api.github.com";
const renderBase = "https://api.render.com/v1";
const requestTimeout = 5000;
let pgPoolPromise;

function env() { return process.env; }

async function jsonRequest(url, headers, options = {}) {
  const response = await fetch(url, { ...options, headers, signal: AbortSignal.timeout(requestTimeout) });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(`Provider request failed (${response.status})`);
    error.status = response.status;
    throw error;
  }
  return body;
}

function githubHeaders() {
  if (!env().GITHUB_TOKEN) throw new Error("GitHub غير موصول؛ يلزم GITHUB_TOKEN محدود الصلاحيات.");
  return { Authorization: `Bearer ${env().GITHUB_TOKEN}`, Accept: "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28" };
}

function renderHeaders() {
  if (!env().RENDER_API_KEY) throw new Error("Render غير موصول؛ يلزم RENDER_API_KEY محدود الصلاحيات.");
  return { Authorization: `Bearer ${env().RENDER_API_KEY}`, Accept: "application/json" };
}

const githubRepoPath = (fullName) => String(fullName).split("/").map((part) => encodeURIComponent(part)).join("/");

export function integrationStatus() {
  return {
    ai: { enabled: env().OPENAI_ENABLE === "true", configured: Boolean(env().OPENAI_API_KEY) },
    github: { configured: Boolean(env().GITHUB_TOKEN), workflowReads: Boolean(env().GITHUB_TOKEN && env().GITHUB_ALLOWED_REPOS) },
    render: { configured: Boolean(env().RENDER_API_KEY), deploysEnabled: env().RENDER_ENABLE_DEPLOYS === "true" && Boolean(env().RENDER_DEPLOY_SERVICE_IDS) },
    database: { configured: Boolean(env().DATABASE_URL_READONLY), label: env().DATABASE_LABEL || "قاعدة بيانات للقراءة فقط" },
    actions: { githubDispatchEnabled: env().GITHUB_ENABLE_DISPATCH === "true" && Boolean(env().GITHUB_ALLOWED_REPOS) },
  };
}

export async function listGitHubRepositories() {
  const data = await jsonRequest(`${githubBase}/user/repos?sort=updated&per_page=50&visibility=all&affiliation=owner%2Ccollaborator%2Corganization_member`, githubHeaders());
  return (Array.isArray(data) ? data : []).map((repo) => ({
    fullName: repo.full_name,
    private: Boolean(repo.private),
    defaultBranch: repo.default_branch || "main",
    url: repo.html_url,
    updatedAt: repo.updated_at || null,
  }));
}

export async function listGitHubWorkflowRuns(fullName) {
  const allowlist = parseAllowlist(env().GITHUB_ALLOWED_REPOS);
  if (!isAllowedRepo(fullName, allowlist)) throw new Error("هذا المستودع غير موجود في قائمة السماح للقراءة التفصيلية.");
  const data = await jsonRequest(`${githubBase}/repos/${githubRepoPath(fullName)}/actions/runs?per_page=8`, githubHeaders());
  return (data.workflow_runs || []).map((run) => ({ name: run.name, status: run.status, conclusion: run.conclusion, branch: run.head_branch, createdAt: run.created_at, url: run.html_url }));
}

export async function dispatchGitHubWorkflow({ repository, workflow, ref, confirm }) {
  if (env().GITHUB_ENABLE_DISPATCH !== "true") throw new Error("تشغيل GitHub Actions معطّل افتراضياً. لا يُفعّل إلا بعد إعداد صريح وموافقة المستخدم.");
  const allowlist = parseAllowlist(env().GITHUB_ALLOWED_REPOS);
  if (!isAllowedRepo(repository, allowlist)) throw new Error("المستودع غير مسموح له بتشغيل workflows.");
  if (confirm !== true) throw new Error("يلزم تأكيد صريح قبل تشغيل workflow.");
  if (!/^[A-Za-z0-9_.-]{1,120}(\.yml|\.yaml)?$/.test(String(workflow)) || !/^[A-Za-z0-9_./-]{1,120}$/.test(String(ref))) throw new Error("اسم workflow أو الفرع غير صالح.");
  const response = await fetch(`${githubBase}/repos/${githubRepoPath(repository)}/actions/workflows/${encodeURIComponent(workflow)}/dispatches`, {
    method: "POST", headers: { ...githubHeaders(), "Content-Type": "application/json" }, body: JSON.stringify({ ref }), signal: AbortSignal.timeout(requestTimeout),
  });
  if (response.status !== 204) throw new Error(`GitHub رفض تشغيل workflow (${response.status}).`);
  return { accepted: true, repository, workflow, ref };
}

export async function listRenderServices() {
  const data = await jsonRequest(`${renderBase}/services?limit=50`, renderHeaders());
  return (Array.isArray(data) ? data : []).map((entry) => {
    const service = entry.service || entry;
    return { id: service.id, name: service.name, type: service.type, suspended: service.suspended, url: service.serviceDetails?.url || null, updatedAt: service.updatedAt || null };
  });
}

export async function listRenderDeploys(serviceId) {
  const services = await listRenderServices();
  if (!services.some((service) => service.id === serviceId)) throw new Error("الخدمة غير موجودة أو لا تملك صلاحية قراءتها.");
  const data = await jsonRequest(`${renderBase}/services/${encodeURIComponent(serviceId)}/deploys?limit=8`, renderHeaders());
  return (Array.isArray(data) ? data : []).map((entry) => {
    const deploy = entry.deploy || entry;
    return { id: deploy.id, status: deploy.status, commit: deploy.commit?.id || deploy.commitId || null, createdAt: deploy.createdAt || null, finishedAt: deploy.finishedAt || null };
  });
}

export async function triggerRenderDeploy({ serviceId, confirm }) {
  const permitted = new Set(String(env().RENDER_DEPLOY_SERVICE_IDS || "").split(",").map((id) => id.trim()).filter(Boolean));
  if (env().RENDER_ENABLE_DEPLOYS !== "true") throw new Error("تشغيل نشر Render معطّل افتراضياً؛ لم يتم بدء أي نشر.");
  if (!permitted.has(serviceId)) throw new Error("الخدمة غير موجودة في قائمة السماح للنشر.");
  if (confirm !== true) throw new Error("يلزم تأكيد صريح قبل بدء النشر.");
  return jsonRequest(`${renderBase}/services/${encodeURIComponent(serviceId)}/deploys`, { ...renderHeaders(), "Content-Type": "application/json" }, { method: "POST", body: JSON.stringify({ clearCache: "do_not_clear" }) });
}

export async function getDatabaseOverview() {
  if (!env().DATABASE_URL_READONLY) throw new Error("قاعدة البيانات غير موصولة؛ عيّن DATABASE_URL_READONLY لحساب قراءة فقط.");
  pgPoolPromise ||= import("pg").then(({ Pool }) => new Pool({ connectionString: env().DATABASE_URL_READONLY, max: 1, connectionTimeoutMillis: 3000, statement_timeout: 3000, query_timeout: 3000 }));
  const pool = await pgPoolPromise;
  const result = await pool.query("SELECT table_schema, table_name FROM information_schema.tables WHERE table_type = 'BASE TABLE' AND table_schema NOT IN ('pg_catalog', 'information_schema') ORDER BY table_schema, table_name LIMIT 100");
  return { label: env().DATABASE_LABEL || "قاعدة البيانات", tables: result.rows.map((row) => ({ schema: row.table_schema, name: row.table_name })) };
}

export async function runReadTool(name, args = {}) {
  switch (name) {
    case "github_list_repositories": return listGitHubRepositories();
    case "github_recent_workflows": return listGitHubWorkflowRuns(String(args.repository || ""));
    case "render_list_services": return listRenderServices();
    case "render_recent_deploys": return listRenderDeploys(String(args.service_id || ""));
    case "database_overview": return getDatabaseOverview();
    case "current_time": return getTime(String(args.time_zone || "Asia/Amman"));
    case "web_search": return searchWikipedia(String(args.query || ""));
    case "weather_current": return getWeather(String(args.place || ""));
    case "convert_value": return /^[A-Z]{3}$/i.test(String(args.from || "")) && /^[A-Z]{3}$/i.test(String(args.to || "")) ? convertCurrency(args.amount, args.from, args.to) : convertUnits(args.amount, args.from, args.to);
    default: throw new Error("أداة غير مسموحة.");
  }
}

export const assistantTools = [
  { type: "function", name: "github_list_repositories", description: "اعرض المستودعات المتاحة في حساب GitHub الموصول. قراءة فقط.", parameters: { type: "object", properties: {}, required: [], additionalProperties: false }, strict: true },
  { type: "function", name: "github_recent_workflows", description: "اعرض آخر تشغيلات Actions لمستودع موجود في قائمة السماح. قراءة فقط.", parameters: { type: "object", properties: { repository: { type: "string" } }, required: ["repository"], additionalProperties: false }, strict: true },
  { type: "function", name: "render_list_services", description: "اعرض خدمات Render التي يراها المفتاح الموصول. قراءة فقط.", parameters: { type: "object", properties: {}, required: [], additionalProperties: false }, strict: true },
  { type: "function", name: "render_recent_deploys", description: "اعرض آخر عمليات نشر لخدمة Render. قراءة فقط.", parameters: { type: "object", properties: { service_id: { type: "string" } }, required: ["service_id"], additionalProperties: false }, strict: true },
  { type: "function", name: "database_overview", description: "اعرض أسماء جداول قاعدة البيانات الموصولة بحساب قراءة فقط، بدون قراءة سجلاتها أو تعديلها.", parameters: { type: "object", properties: {}, required: [], additionalProperties: false }, strict: true },
  { type: "function", name: "current_time", description: "اعرض التاريخ والوقت الحاليين في منطقة IANA الزمنية المطلوبة مثل Asia/Amman أو Europe/London.", parameters: { type: "object", properties: { time_zone: { type: "string" } }, required: ["time_zone"], additionalProperties: false }, strict: true },
  { type: "function", name: "web_search", description: "ابحث في ويكيبيديا العربية وأعد نتائج مع روابطها وتاريخ البحث. لا تعرض البحث كأنه تغطية لكل الويب أو للأخبار العاجلة.", parameters: { type: "object", properties: { query: { type: "string" } }, required: ["query"], additionalProperties: false }, strict: true },
  { type: "function", name: "weather_current", description: "اجلب الطقس الحالي بمدينة من Open-Meteo مع وقت المصدر وموقعه.", parameters: { type: "object", properties: { place: { type: "string" } }, required: ["place"], additionalProperties: false }, strict: true },
  { type: "function", name: "convert_value", description: "حوّل وحدات km/m/mi/ft/kg/g/lb/c/f أو العملات ذات رمز ISO من ثلاثة أحرف. أسعار الصرف تعرض تاريخ المصدر.", parameters: { type: "object", properties: { amount: { type: "number" }, from: { type: "string" }, to: { type: "string" } }, required: ["amount", "from", "to"], additionalProperties: false }, strict: true },
];
