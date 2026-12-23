import { test, expect } from "bun:test";
import { parseMeminfo, parseVmStat, readSystemMemory } from "./system";

test("parseVmStat rechnet App + wired + komprimiert", () => {
  const output = `Mach Virtual Memory Statistics: (page size of 16384 bytes)
Pages wired down:                             20.
Pages purgeable:                               5.
Anonymous pages:                             100.
Pages occupied by compressor:                 10.`;
  const total = 1000 * 16384;
  expect(parseVmStat(output, total)).toEqual({
    total,
    used: 125 * 16384,
    available: 875 * 16384,
  });
});

test("parseVmStat liefert null bei unbekannter Ausgabe", () => {
  expect(parseVmStat("", 1024)).toBeNull();
});

test("parseMeminfo liest MemTotal und MemAvailable", () => {
  expect(parseMeminfo("MemTotal:  1000 kB\nMemAvailable:  400 kB\n")).toEqual({
    total: 1000 * 1024,
    used: 600 * 1024,
    available: 400 * 1024,
  });
});

test("readSystemMemory liefert plausible Werte auf dieser Plattform", () => {
  const { total, used, available } = readSystemMemory();
  expect(total).toBeGreaterThan(0);
  expect(used).toBeGreaterThan(0);
  expect(used + available).toBe(total);
});
