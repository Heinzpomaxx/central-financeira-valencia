import { execSync } from "node:child_process";

export default function prepararBanco() {
  const url = process.env.TEST_DATABASE_URL ?? "postgresql://cfv:cfv@localhost:5432/cfv_test";
  if (!/test/i.test(url)) throw new Error(`Recusando rodar testes num banco cujo nome não contém "test": ${url}`);
  execSync("npx prisma migrate deploy", { stdio: "inherit", env: { ...process.env, DATABASE_URL: url } });
}
