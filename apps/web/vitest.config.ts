import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

// "@/…" resolves to this app's root, as in tsconfig, so tests can load route modules
const root = fileURLToPath(new URL("./", import.meta.url));
export default defineConfig({ resolve: { alias: [{ find: /^@\//, replacement: root }] }, test: { include: ["tests/**/*.test.ts"] } });
