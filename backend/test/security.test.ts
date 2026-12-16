import { test } from "node:test";
import assert from "node:assert/strict";
import {
  hashPassword,
  verifyPassword,
  canTransition,
  escapeHtml,
  phoneSchema,
  passwordSchema,
} from "../src/security";

test("scrypt uses individual salts and verifies passwords", async () => {
  const first = await hashPassword("test-password-123");
  assert.notEqual(first, await hashPassword("test-password-123"));
  assert.equal(await verifyPassword("test-password-123", first), true);
  assert.equal(await verifyPassword("incorrect", first), false);
  assert.equal(await verifyPassword("test-password-123", "invalid"), false);
});
test("roles have different status transition rules", () => {
  assert.equal(canTransition("client", "Новая", "Отменена"), true);
  assert.equal(canTransition("client", "В работе", "Отменена"), false);
  assert.equal(canTransition("master", "Принята", "В работе"), true);
  assert.equal(canTransition("master", "Новая", "Принята"), false);
  assert.equal(canTransition("master", "Завершена", "В работе"), false);
  assert.equal(canTransition("manager", "В работе", "Отменена"), true);
});
test("validation and output escaping", () => {
  assert.equal(phoneSchema.safeParse("12345").success, false);
  assert.equal(phoneSchema.safeParse("+7 (999) 123-45-67").success, true);
  assert.equal(passwordSchema.safeParse("short").success, false);
  assert.equal(
    escapeHtml('<script>"&</script>'),
    "&lt;script&gt;&quot;&amp;&lt;/script&gt;",
  );
});
