import assert from "node:assert/strict";
import { test, mock } from "node:test";
import { formatTimestamp } from "../types.ts";

test("formatTimestamp handles UTC+5:30 (India) correctly", () => {
  // For UTC+5:30, getTimezoneOffset returns -330
  const mockDate = {
    getFullYear: () => 2024,
    getMonth: () => 2, // March (0-indexed)
    getDate: () => 15,
    getHours: () => 14,
    getMinutes: () => 30,
    getTimezoneOffset: () => -330, // UTC+5:30
  };
  
  const originalDate = globalThis.Date;
  globalThis.Date = class extends originalDate {
    constructor(arg?: number) {
      super();
      if (arg !== undefined) {
        return mockDate as unknown as Date;
      }
    }
  } as DateConstructor;
  
  try {
    const result = formatTimestamp(Date.now());
    assert.ok(result.includes("(UTC+5:30)"), `Expected UTC+5:30 but got: ${result}`);
  } finally {
    globalThis.Date = originalDate;
  }
});

test("formatTimestamp handles UTC-3:30 (Newfoundland) correctly", () => {
  // For UTC-3:30, getTimezoneOffset returns +210
  const mockDate = {
    getFullYear: () => 2024,
    getMonth: () => 2,
    getDate: () => 15,
    getHours: () => 10,
    getMinutes: () => 0,
    getTimezoneOffset: () => 210, // UTC-3:30
  };
  
  const originalDate = globalThis.Date;
  globalThis.Date = class extends originalDate {
    constructor(arg?: number) {
      super();
      if (arg !== undefined) {
        return mockDate as unknown as Date;
      }
    }
  } as DateConstructor;
  
  try {
    const result = formatTimestamp(Date.now());
    assert.ok(result.includes("(UTC-3:30)"), `Expected UTC-3:30 but got: ${result}`);
  } finally {
    globalThis.Date = originalDate;
  }
});

test("formatTimestamp handles whole hour offsets like UTC-7", () => {
  const mockDate = {
    getFullYear: () => 2024,
    getMonth: () => 2,
    getDate: () => 15,
    getHours: () => 9,
    getMinutes: () => 15,
    getTimezoneOffset: () => 420, // UTC-7
  };
  
  const originalDate = globalThis.Date;
  globalThis.Date = class extends originalDate {
    constructor(arg?: number) {
      super();
      if (arg !== undefined) {
        return mockDate as unknown as Date;
      }
    }
  } as DateConstructor;
  
  try {
    const result = formatTimestamp(Date.now());
    assert.ok(result.includes("(UTC-7)"), `Expected UTC-7 but got: ${result}`);
    assert.ok(!result.includes(":00)"), "Whole hour offsets should not show :00");
  } finally {
    globalThis.Date = originalDate;
  }
});

test("formatTimestamp handles UTC+0 correctly", () => {
  const mockDate = {
    getFullYear: () => 2024,
    getMonth: () => 2,
    getDate: () => 15,
    getHours: () => 12,
    getMinutes: () => 0,
    getTimezoneOffset: () => 0, // UTC+0
  };
  
  const originalDate = globalThis.Date;
  globalThis.Date = class extends originalDate {
    constructor(arg?: number) {
      super();
      if (arg !== undefined) {
        return mockDate as unknown as Date;
      }
    }
  } as DateConstructor;
  
  try {
    const result = formatTimestamp(Date.now());
    assert.ok(result.includes("(UTC+0)"), `Expected UTC+0 but got: ${result}`);
  } finally {
    globalThis.Date = originalDate;
  }
});
