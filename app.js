const $ = (id) => document.getElementById(id);
const conversation = $("conversation");
const chatHistory = loadChatHistory();
let recognition = null;
let listening = false;
let voiceList = [];
let lastAssistantText = "";
let integrationData = null;

function storageGet(key) {
  try { return localStorage.getItem(key); } catch { return null; }
}
function storageSet(key, value) {
  try { localStorage.setItem(key, value); } catch { /* Voice preferences are optional. */ }
}

function loadChatHistory() {
  try {
    const rows = JSON.parse(localStorage.getItem("rafiqChatHistory") || "[]");
    return Array.isArray(rows) ? rows.filter((item) => ["user", "assistant"].includes(item?.role) && typeof item.content === "string").slice(-40) : [];
  } catch { return []; }
}

function persistChatHistory() { storageSet("rafiqChatHistory", JSON.stringify(chatHistory.slice(-40))); }

function renderSavedHistory() {
  if (!chatHistory.length) return;
  conversation.replaceChildren();
  for (const item of chatHistory) addMessage(item.content, item.role, false);
}

async function api(url, options = {}) {
  const headers = new Headers(options.headers || {});
  if (options.body && !headers.has("Content-Type") && !(options.body instanceof FormData)) headers.set("Content-Type", "application/json");
  const response = await fetch(url, { ...options, headers, credentials: "same-origin" });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || `صار خطأ (${response.status}).`);
  return data;
}

function addMessage(text, who = "assistant", scroll = true) {
  const row = document.createElement("div");
  row.className = `message ${who}`;
  if (who === "assistant") {
    const avatar = document.createElement("div");
    avatar.className = "avatar";
    avatar.textContent = "ر";
    row.append(avatar);
    lastAssistantText = text;
  }
  const bubble = document.createElement("div");
  bubble.className = "bubble";
  bubble.textContent = text;
  row.append(bubble);
  if (who === "assistant") {
    const replay = document.createElement("button");
    replay.type = "button";
    replay.className = "speech-replay";
    replay.setAttribute("aria-label", "إعادة سماع هذا الرد");
    replay.title = "إعادة سماع هذا الرد";
    replay.textContent = "🔊";
    replay.addEventListener("click", () => speak(text));
    row.append(replay);
  }
  conversation.append(row);
  if (scroll) conversation.scrollTop = conversation.scrollHeight;
}

function showSources(sources = []) {
  if (!Array.isArray(sources) || !sources.length) return;
  const section = document.createElement("div");
  section.className = "source-links";
  for (const source of sources.slice(0, 5)) {
    if (!source?.url || !/^https:\/\//.test(source.url)) continue;
    const link = document.createElement("a");
    link.href = source.url;
    link.target = "_blank";
    link.rel = "noopener noreferrer";
    link.textContent = source.title || "المصدر";
    section.append(link);
  }
  if (section.childElementCount) conversation.append(section);
}

function preferenceVoice(voices) {
  const isArabic = (voice) => /^ar([_-]|$)/i.test(voice.lang);
  const saved = storageGet("rafiqVoiceName");
  const savedVoice = voices.find((voice) => voice.name === saved && isArabic(voice));
  if (savedVoice) return savedVoice;

  const arabic = voices.filter(isArabic);
  const feminineNames = /female|woman|zira|sara|sarah|salma|layla|laila|noura|nora|huda|heba|lina|mariam|fatima|rana|dana|yara|maya|rasha|ruba|dima|maha|amira/i;
  const score = (voice) => {
    const lang = String(voice.lang || "").replace(/_/g, "-").toLowerCase();
    const localeScore = lang === "ar-jo" ? 100 : lang === "ar-ps" ? 80 : lang.startsWith("ar-") ? 55 : 40;
    const genderScore = String(voice.gender || "").toLowerCase() === "female" ? 40 : 0;
    return localeScore + genderScore + (feminineNames.test(voice.name) ? 30 : 0);
  };
  return arabic.sort((a, b) => score(b) - score(a))[0] || null;
}

function loadVoices() {
  if (!("speechSynthesis" in window)) return [];
  voiceList = window.speechSynthesis.getVoices();
  const select = $("voiceSelect");
  const picked = preferenceVoice(voiceList);
  select.replaceChildren(new Option("اختاري صوتاً عربياً", ""));
  for (const voice of voiceList.filter((item) => /^ar([_-]|$)/i.test(item.lang))) {
    const option = new Option(`${voice.name} — ${voice.lang}${voice.default ? " (افتراضي)" : ""}`, voice.name);
    select.add(option);
  }
  select.value = picked?.name || "";
  return voiceList;
}

function speak(text) {
  if (!$("voiceToggle").checked) {
    $("voiceHint").textContent = "القراءة الصوتية مطفّية من الإعدادات.";
    return false;
  }
  if (!("speechSynthesis" in window) || typeof SpeechSynthesisUtterance === "undefined") {
    $("voiceHint").textContent = "متصفحك ما بدعم قراءة الردود بصوت؛ جرّبي Chrome أو Safari المحدّث.";
    return false;
  }
  const voices = window.speechSynthesis.getVoices();
  if (voices.length) voiceList = voices;
  const selected = voiceList.find((voice) => voice.name === $("voiceSelect").value && /^ar([_-]|$)/i.test(voice.lang)) || preferenceVoice(voiceList);
  window.speechSynthesis.cancel();
  const utterance = new SpeechSynthesisUtterance(String(text));
  utterance.lang = selected?.lang || "ar-JO";
  utterance.rate = Number($("rateInput").value || 0.95);
  if (selected) {
    utterance.voice = selected;
    $("voiceHint").textContent = `عم بستخدم الصوت العربي ${selected.name}.`;
  } else {
    $("voiceHint").textContent = "ما ظهر صوت عربي بالقائمة؛ عم أجرّب صوت الجهاز الافتراضي مع ar-JO.";
  }
  utterance.onstart = () => { $("statusLabel").textContent = "رفيق بحكي معك..."; };
  utterance.onend = () => { $("statusLabel").textContent = "جاهزة أسمعك"; };
  utterance.onerror = (event) => {
    $("statusLabel").textContent = "جاهزة أسمعك";
    $("voiceHint").textContent = event.error === "not-allowed" ? "المتصفح منع الصوت؛ اضغطي زر السماعة بجانب الرد." : `تعذّر تشغيل الصوت (${event.error || "خطأ غير معروف"}). جرّبي زر إعادة السماع.`;
  };
  window.speechSynthesis.speak(utterance);
  window.speechSynthesis.resume();
  return true;
}

async function respond(message) {
  try {
    $("statusLabel").textContent = "بفكر وبرد عليك...";
    const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone || "Asia/Amman";
    const result = await api("/api/chat", { method: "POST", body: JSON.stringify({ messages: chatHistory.slice(-16), timeZone }) });
    const answer = result.answer || "ما وصلني رد واضح، جرّبي تحكيلي مرة ثانية.";
    chatHistory.push({ role: "assistant", content: answer });
    persistChatHistory();
    addMessage(answer);
    showSources(result.sources);
    speak(answer);
  } catch (error) {
    addMessage(error.message);
  } finally {
    $("statusLabel").textContent = "جاهزة أسمعك";
  }
}

function submitMessage(message) {
  const clean = String(message || "").trim().slice(0, 4000);
  if (!clean) return;
  addMessage(clean, "user");
  chatHistory.push({ role: "user", content: clean });
  persistChatHistory();
  $("messageInput").value = "";
  respond(clean);
}

function setListening(value, message) {
  listening = value;
  $("micButton").classList.toggle("listening", value);
  $("micButton").setAttribute("aria-label", value ? "إيقاف الاستماع" : "ابدأ التحدث");
  $("listeningState").textContent = message || (value ? "سامعتك، احكي براحتك" : "اضغط واحكي، وأنا بسمعك");
}

function startRecognition() {
  const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SpeechRecognition) {
    $("listeningState").textContent = "متصفحك ما بدعم التعرّف على الصوت؛ اكتبي رسالتك.";
    return;
  }
  recognition = new SpeechRecognition();
  recognition.lang = "ar-JO";
  recognition.interimResults = true;
  recognition.continuous = false;
  let finalText = "";
  let submitted = false;
  recognition.onstart = () => setListening(true);
  recognition.onresult = (event) => {
    let interim = "";
    for (let i = event.resultIndex; i < event.results.length; i += 1) {
      const text = event.results[i][0].transcript.trim();
      if (event.results[i].isFinal && text) finalText = [finalText, text].filter(Boolean).join(" ");
      else interim = [interim, text].filter(Boolean).join(" ");
    }
    $("voiceHint").textContent = finalText || interim || "سامعتك...";
    if (finalText && !submitted) {
      submitted = true;
      const command = finalText.trim();
      setListening(false, "وصلني كلامك، عم ببعتلك إياه...");
      submitMessage(command);
    }
  };
  recognition.onerror = (event) => {
    submitted = true;
    setListening(false, event.error === "not-allowed" ? "اسمحي للمتصفح باستخدام المايك." : event.error === "no-speech" ? "ما وصلني كلام واضح؛ جرّبي احكي مرة ثانية." : "صار خلل بالتعرّف على الصوت؛ جرّبي مرة ثانية.");
  };
  recognition.onend = () => {
    setListening(false);
    if (!submitted && finalText.trim()) {
      submitted = true;
      submitMessage(finalText.trim());
    } else if (!submitted) {
      $("voiceHint").textContent = "ما وصلني كلام؛ اضغطي المايك واحكي مرة ثانية.";
    }
  };
  try { recognition.start(); } catch { setListening(false, "ما قدرت أفتح المايك، جرّبي كمان مرة."); }
}

function card(title, lines, actionLabel, action) {
  const box = document.createElement("article");
  box.className = "integration-card";
  const heading = document.createElement("h3");
  heading.textContent = title;
  box.append(heading);
  for (const line of lines) {
    const p = document.createElement("p");
    p.textContent = line;
    box.append(p);
  }
  if (actionLabel && action) {
    const button = document.createElement("button");
    button.className = "secondary-button";
    button.type = "button";
    button.textContent = actionLabel;
    button.addEventListener("click", action);
    box.append(button);
  }
  return box;
}

function renderOverview(data) {
  integrationData = data;
  const status = $("integrationStatus");
  const details = $("integrationDetails");
  status.replaceChildren();
  details.replaceChildren();
  const github = data.github || {};
  const render = data.render || {};
  const githubRepos = github.repositories || [];
  const renderServices = render.services || [];
  status.append(card("الذكاء الاصطناعي", [data.status?.ai?.enabled ? "مفعّل بإعداد الخادم" : "متوقف افتراضياً لتجنّب التكلفة"], null, null));
  status.append(card("GitHub", [github.ok ? `${githubRepos.length} مستودع ظاهر` : (github.error || "مش موصول")], github.ok ? "عرض المستودعات" : null, github.ok ? () => showRepositories(githubRepos, data.status?.actions?.githubDispatchEnabled) : null));
  status.append(card("Render", [render.ok ? `${renderServices.length} خدمة ظاهرة` : (render.error || "مش موصول")], render.ok ? "عرض الخدمات" : null, render.ok ? () => showServices(renderServices, data.status?.render?.deploysEnabled) : null));
  status.append(card("قاعدة البيانات", [data.status?.database?.configured ? "موصولة للقراءة فقط" : "أضيفي DATABASE_URL_READONLY بالخادم"], "فحص الجداول", showDatabase));
}

function addIntegrationRow(title, detail, url) {
  const row = document.createElement(url ? "a" : "div");
  row.className = "integration-row";
  if (url) { row.href = url; row.target = "_blank"; row.rel = "noopener noreferrer"; }
  const strong = document.createElement("strong");
  strong.textContent = title;
  row.append(strong, document.createTextNode(detail));
  $("integrationDetails").append(row);
}

function showRepositories(repositories, dispatchEnabled) {
  const target = $("integrationDetails");
  target.replaceChildren();
  if (!repositories.length) return addIntegrationRow("GitHub", "ما ظهر مستودع بهالطلب.");
  for (const repo of repositories) {
    const row = document.createElement("div");
    row.className = "integration-row";
    const heading = document.createElement("strong");
    const link = document.createElement("a");
    link.href = repo.url;
    link.target = "_blank";
    link.rel = "noopener noreferrer";
    link.textContent = repo.fullName;
    heading.append(link);
    row.append(heading, document.createTextNode(`${repo.private ? "خاص" : "عام"} · الفرع ${repo.defaultBranch}`));
    const check = document.createElement("button");
    check.type = "button";
    check.className = "secondary-button";
    check.textContent = "آخر فحوص Actions";
    check.addEventListener("click", () => showWorkflowRuns(repo.fullName));
    row.append(document.createTextNode(" "), check);
    if (dispatchEnabled) {
      const run = document.createElement("button");
      run.type = "button";
      run.className = "secondary-button";
      run.textContent = "تشغيل workflow";
      run.addEventListener("click", () => dispatchWorkflow(repo.fullName, repo.defaultBranch));
      row.append(document.createTextNode(" "), run);
    }
    target.append(row);
  }
}

async function showWorkflowRuns(repository) {
  try {
    const runs = await api(`/api/github/workflows?repository=${encodeURIComponent(repository)}`);
    $("integrationDetails").replaceChildren();
    if (!runs.length) return addIntegrationRow(repository, "ما في تشغيلات مسجلة.");
    for (const run of runs) addIntegrationRow(run.name || "GitHub Actions", `${run.status}${run.conclusion ? ` · ${run.conclusion}` : ""} · ${run.branch || ""}`, run.url);
  } catch (error) { addIntegrationRow(repository, error.message); }
}

async function dispatchWorkflow(repository, defaultBranch) {
  const workflow = prompt("اسم ملف workflow المسموح، مثل ci.yml:");
  if (!workflow) return;
  const ref = prompt("اسم الفرع اللي بدك تشغّلي عليه:", defaultBranch);
  if (!ref || !confirm(`رح أطلب من GitHub تشغيل ${workflow} على ${repository} (${ref}). ممكن يستهلك دقائق Actions. أكّدي؟`)) return;
  try {
    await api("/api/github/workflows/dispatch", { method: "POST", body: JSON.stringify({ repository, workflow, ref, confirm: true }) });
    addIntegrationRow(repository, `انقبل طلب تشغيل ${workflow}. ما تم دمج أي كود.`);
  } catch (error) { addIntegrationRow(repository, error.message); }
}

function showServices(services, deploysEnabled) {
  const target = $("integrationDetails");
  target.replaceChildren();
  for (const service of services) {
    const row = document.createElement("div");
    row.className = "integration-row";
    const title = document.createElement("strong");
    title.textContent = service.name || service.id;
    row.append(title, document.createTextNode(`${service.type || "service"} · ${service.suspended ? "موقوفة" : "نشطة"}`));
    const statusButton = document.createElement("button");
    statusButton.type = "button";
    statusButton.className = "secondary-button";
    statusButton.textContent = "آخر عمليات النشر";
    statusButton.addEventListener("click", () => showDeploys(service.id));
    row.append(document.createTextNode(" "), statusButton);
    if (deploysEnabled) {
      const deployButton = document.createElement("button");
      deployButton.type = "button";
      deployButton.className = "secondary-button";
      deployButton.textContent = "ابدئي نشر";
      deployButton.addEventListener("click", () => deployService(service));
      row.append(document.createTextNode(" "), deployButton);
    }
    target.append(row);
  }
}

async function showDeploys(serviceId) {
  try {
    const deploys = await api(`/api/render/deploys?serviceId=${encodeURIComponent(serviceId)}`);
    $("integrationDetails").replaceChildren();
    if (!deploys.length) return addIntegrationRow(serviceId, "ما في عمليات نشر ظاهرة.");
    for (const deploy of deploys) addIntegrationRow(deploy.id, `${deploy.status}${deploy.commit ? ` · ${deploy.commit.slice(0, 8)}` : ""} · ${deploy.createdAt || ""}`);
  } catch (error) { addIntegrationRow(serviceId, error.message); }
}

async function deployService(service) {
  if (!confirm(`رح أطلب نشر خدمة ${service.name}. هذا الإجراء ممكن يغيّر النسخة الحية أو يسبب تكلفة. تكمّلي؟`)) return;
  try {
    await api("/api/render/deploy", { method: "POST", body: JSON.stringify({ serviceId: service.id, confirm: true }) });
    addIntegrationRow(service.name, "انقبل طلب النشر. ما أرسلت أي طلب قبل تأكيدك.");
  } catch (error) { addIntegrationRow(service.name, error.message); }
}

async function showDatabase() {
  try {
    const data = await api("/api/integrations/database");
    $("integrationDetails").replaceChildren();
    addIntegrationRow(data.label || "قاعدة البيانات", `${data.tables.length} جدول — أسماء فقط، بدون قراءة سجلات أو تعديل.`);
    for (const table of data.tables) addIntegrationRow(`${table.schema}.${table.name}`, "جدول للعرض فقط.");
  } catch (error) { $("integrationDetails").replaceChildren(); addIntegrationRow("قاعدة البيانات", error.message); }
}

async function refreshIntegrations() {
  $("integrationStatus").replaceChildren(document.createTextNode("بفحص الاتصالات..."));
  $("integrationDetails").replaceChildren();
  try { renderOverview(await api("/api/integrations/overview")); }
  catch (error) { $("integrationStatus").replaceChildren(); $("integrationDetails").replaceChildren(); addIntegrationRow("الاتصالات", error.message); }
}

$("chatForm").addEventListener("submit", (event) => { event.preventDefault(); submitMessage($("messageInput").value); });
$("micButton").addEventListener("click", () => listening && recognition ? recognition.stop() : startRecognition());
$("settingsButton").addEventListener("click", () => $("settingsDialog").showModal());
$("voicePlayButton").addEventListener("click", () => lastAssistantText ? speak(lastAssistantText) : ($("voiceHint").textContent = "لسه ما في رد أسمّعك إياه."));
$("voiceStopButton").addEventListener("click", () => { if ("speechSynthesis" in window) window.speechSynthesis.cancel(); $("statusLabel").textContent = "جاهزة أسمعك"; });
$("testVoiceButton").addEventListener("click", () => speak("يا هلا والله، أنا رفيق. جاهزة أسمعك وأساعدك."));
$("voiceSelect").addEventListener("change", () => storageSet("rafiqVoiceName", $("voiceSelect").value));
$("voiceToggle").checked = storageGet("rafiqVoiceEnabled") !== "false";
$("voiceToggle").addEventListener("change", () => storageSet("rafiqVoiceEnabled", String($("voiceToggle").checked)));
$("themeToggle").checked = storageGet("rafiqDarkMode") === "true";
document.documentElement.dataset.theme = $("themeToggle").checked ? "dark" : "light";
$("themeToggle").addEventListener("change", () => {
  document.documentElement.dataset.theme = $("themeToggle").checked ? "dark" : "light";
  storageSet("rafiqDarkMode", String($("themeToggle").checked));
});
$("clearHistoryButton").addEventListener("click", () => {
  if (!confirm("أمسح سجل المحادثة المحفوظ على هالجهاز؟")) return;
  chatHistory.splice(0, chatHistory.length);
  persistChatHistory();
  conversation.replaceChildren();
  addMessage("يا هلا والله! أنا رفيق. شو بتحب أساعدك فيه؟");
});
renderSavedHistory();
if ("speechSynthesis" in window) {
  loadVoices();
  window.speechSynthesis.addEventListener?.("voiceschanged", loadVoices);
  window.speechSynthesis.onvoiceschanged = loadVoices;
} else {
  $("voiceHint").textContent = "متصفحك ما بدعم إخراج الصوت؛ جرّبي Chrome أو Safari المحدّث.";
}
if ("serviceWorker" in navigator && location.protocol.startsWith("http")) window.addEventListener("load", () => navigator.serviceWorker.register("./sw.js").catch(() => {}));
