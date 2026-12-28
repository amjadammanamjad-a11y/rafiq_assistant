const timeoutMs = 8000;

async function fetchJson(url) {
  const response = await fetch(url, { headers: { Accept: "application/json", "User-Agent": "RafiqAssistant/3.0" }, signal: AbortSignal.timeout(timeoutMs) });
  if (!response.ok) throw new Error(`المصدر الخارجي رجّع خطأ (${response.status}).`);
  return response.json();
}

export function getTime(timeZone = "Asia/Amman", now = new Date()) {
  try {
    const formatter = new Intl.DateTimeFormat("ar-JO", { timeZone, dateStyle: "full", timeStyle: "long", hourCycle: "h23" });
    return { timeZone, formatted: formatter.format(now), checkedAt: now.toISOString() };
  } catch {
    throw new Error("اسم المنطقة الزمنية مش معروف. جرّبي مثلاً Asia/Amman أو Europe/London.");
  }
}

export async function searchWikipedia(query) {
  const q = String(query || "").trim().slice(0, 180);
  if (q.length < 2) throw new Error("اكتبي كلمتين أو أكثر عشان أبحث.");
  const url = new URL("https://ar.wikipedia.org/w/api.php");
  url.search = new URLSearchParams({ action: "query", list: "search", srsearch: q, srlimit: "5", format: "json", origin: "*" }).toString();
  const data = await fetchJson(url);
  return { source: "ويكيبيديا العربية", checkedAt: new Date().toISOString(), results: (data.query?.search || []).map((row) => ({ title: row.title, snippet: String(row.snippet || "").replace(/<[^>]*>/g, " ").replace(/&quot;/g, '"').replace(/&#039;/g, "'").replace(/&amp;/g, "&").replace(/\s+/g, " ").trim(), url: `https://ar.wikipedia.org/wiki/${encodeURIComponent(row.title.replace(/ /g, "_"))}` })) };
}

export async function getWeather(place) {
  const query = String(place || "").trim().slice(0, 100);
  if (query.length < 2) throw new Error("اكتبي اسم مدينة عشان أجيب الطقس.");
  const geoUrl = new URL("https://geocoding-api.open-meteo.com/v1/search");
  geoUrl.search = new URLSearchParams({ name: query, count: "1", language: "ar", format: "json" }).toString();
  const geo = await fetchJson(geoUrl);
  const location = geo.results?.[0];
  if (!location) throw new Error("ما لقيت هالمكان. جرّبي اسم مدينة أوضح.");
  const forecastUrl = new URL("https://api.open-meteo.com/v1/forecast");
  forecastUrl.search = new URLSearchParams({ latitude: location.latitude, longitude: location.longitude, current: "temperature_2m,relative_humidity_2m,apparent_temperature,precipitation,weather_code,wind_speed_10m", timezone: "auto" }).toString();
  const forecast = await fetchJson(forecastUrl);
  return { source: "Open-Meteo", checkedAt: forecast.current?.time || new Date().toISOString(), place: [location.name, location.admin1, location.country].filter(Boolean).join("، "), timezone: forecast.timezone, current: forecast.current, units: forecast.current_units };
}

const units = {
  km: { family: "length", base: 1000, label: "كم" }, m: { family: "length", base: 1, label: "م" }, mi: { family: "length", base: 1609.344, label: "ميل" }, ft: { family: "length", base: 0.3048, label: "قدم" },
  kg: { family: "mass", base: 1, label: "كغم" }, g: { family: "mass", base: 0.001, label: "غم" }, lb: { family: "mass", base: 0.45359237, label: "رطل" },
  c: { family: "temp", label: "°C" }, f: { family: "temp", label: "°F" },
};

export function convertUnits(amount, from, to) {
  const n = Number(amount);
  const source = units[String(from).toLowerCase()];
  const target = units[String(to).toLowerCase()];
  if (!Number.isFinite(n) || Math.abs(n) > 1e12 || !source || !target || source.family !== target.family) throw new Error("ما بقدر أحوّل هالوحدات. المتاح: km, m, mi, ft, kg, g, lb, c, f.");
  let value;
  if (source.family === "temp") value = target.family !== "temp" ? NaN : String(from).toLowerCase() === String(to).toLowerCase() ? n : String(from).toLowerCase() === "c" ? n * 9 / 5 + 32 : (n - 32) * 5 / 9;
  else value = n * source.base / target.base;
  return { amount: n, from: source.label, result: Number(value.toFixed(4)), to: target.label };
}

export async function convertCurrency(amount, from, to) {
  const n = Number(amount);
  const base = String(from || "").toUpperCase();
  const target = String(to || "").toUpperCase();
  if (!Number.isFinite(n) || n < 0 || n > 1e12 || !/^[A-Z]{3}$/.test(base) || !/^[A-Z]{3}$/.test(target)) throw new Error("اكتبي مبلغ ورمزين للعملة من 3 أحرف، مثل 10 USD JOD.");
  if (base === target) return { amount: n, from: base, result: n, to: target, date: new Date().toISOString().slice(0, 10), source: "Frankfurter" };
  const data = await fetchJson(`https://api.frankfurter.dev/v2/rate/${encodeURIComponent(base.toLowerCase())}/${encodeURIComponent(target.toLowerCase())}`);
  if (!Number.isFinite(data.rate)) throw new Error("مصدر أسعار الصرف ما رجّع هالعملة.");
  return { amount: n, from: base, result: Number((n * data.rate).toFixed(4)), to: target, rate: data.rate, date: data.date, source: "Frankfurter" };
}
