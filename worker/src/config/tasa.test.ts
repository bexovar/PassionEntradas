import { it, expect } from "vitest";
import { ConfigSchema } from "./index.js";

const env = { PE_USER: "test", PE_PASS: "test", SUPABASE_URL: "https://example.org", SUPABASE_SERVICE_ROLE_KEY: "test" };
it("acepta la tasa vacía del ejemplo solo cuando no hay conversión", () => {
  expect(ConfigSchema.parse({ ...env, CONVERT_TO_ARS: "false", EUR_ARS_RATE: "  " }).EUR_ARS_RATE).toBeUndefined();
  expect(ConfigSchema.safeParse({ ...env, CONVERT_TO_ARS: "true", EUR_ARS_RATE: "" }).success).toBe(false);
});
