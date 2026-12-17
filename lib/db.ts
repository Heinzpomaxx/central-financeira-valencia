import { PrismaClient } from "@/generated/prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";

const globalForPrisma = globalThis as unknown as { prisma?: PrismaClient };

function criarCliente() {
  const adapter = new PrismaPg({ connectionString: process.env.DATABASE_URL! });
  return new PrismaClient({ adapter });
}

export const db: PrismaClient = globalForPrisma.prisma ?? criarCliente();
if (process.env.NODE_ENV !== "production") globalForPrisma.prisma = db;

export type Tx = Parameters<Parameters<PrismaClient["$transaction"]>[0]>[0];
export type DbLike = PrismaClient | Tx;

/**
 * Executa `fn` com uma trava exclusiva no banco para `chave` (vale entre processos).
 * Se `db` já é uma transação, usa a transação em curso; se não, abre uma.
 */
export async function comTrava<T>(db: DbLike, chave: string, fn: (tx: DbLike) => Promise<T>): Promise<T> {
  const rodar = async (tx: DbLike) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${chave}))`;
    return fn(tx);
  };
  if (typeof (db as { $connect?: unknown }).$connect === "function") return (db as PrismaClient).$transaction((tx) => rodar(tx));
  return rodar(db);
}
