import { convertCurrency, getWeather, searchWikipedia } from "../public_tools.js";

const checks = [
  ["Wikipedia Arabic search", async () => (await searchWikipedia("الأردن")).results.length > 0],
  ["Open-Meteo current weather", async () => Boolean((await getWeather("عمّان")).current?.temperature_2m !== undefined)],
  ["Frankfurter currency rates", async () => Number.isFinite((await convertCurrency(1, "USD", "JOD")).result)],
];

let failed = false;
for (const [label, check] of checks) {
  try {
    if (!(await check())) throw new Error("no usable result");
    console.log(`PASS ${label}`);
  } catch (error) {
    failed = true;
    console.error(`FAIL ${label}: ${error.message}`);
  }
}
if (failed) process.exitCode = 1;
