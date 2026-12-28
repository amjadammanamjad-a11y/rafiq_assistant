import test from "node:test";
import assert from "node:assert/strict";
import { convertUnits, getTime } from "../public_tools.js";

test("time tool formats Jordan and rejects invalid timezone names", () => {
  const result = getTime("Asia/Amman", new Date("2026-01-02T00:00:00Z"));
  assert.equal(result.timeZone, "Asia/Amman");
  assert.match(result.formatted, /2026|٢٠٢٦/);
  assert.throws(() => getTime("Not/AZone"), /المنطقة الزمنية/);
});

test("unit conversion handles length, mass, temperature, and invalid pairs", () => {
  assert.equal(convertUnits(1, "km", "m").result, 1000);
  assert.equal(convertUnits(10, "kg", "lb").result, 22.0462);
  assert.equal(convertUnits(0, "c", "f").result, 32);
  assert.throws(() => convertUnits(3, "km", "kg"), /ما بقدر أحوّل/);
});
