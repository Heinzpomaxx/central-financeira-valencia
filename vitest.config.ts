import { defineConfig } from "vitest/config";

/**
 * Os testes rodam num banco SEPARADO (cfv_test por padrão) que é apagado e recriado com dados fictícios.
 * Nunca aponte TEST_DATABASE_URL para o banco de produção.
 */
const urlTeste = process.env.TEST_DATABASE_URL ?? "postgresql://cfv:cfv@localhost:5432/cfv_test";

export default defineConfig({
  resolve: { alias: { "@": import.meta.dirname } },
  test: {
    environment: "node",
    include: ["tests/**/*.test.ts"],
    globalSetup: ["tests/preparar-banco.ts"],
    fileParallelism: false,
    testTimeout: 60_000,
    hookTimeout: 120_000,
    env: { DATABASE_URL: urlTeste, APP_SECRET: "segredo-de-teste-0123456789abcdef0123456789", DEMO: "true", SMTP_HOST: "" },
  },
});
