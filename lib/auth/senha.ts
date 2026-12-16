import { hash, verify } from "@node-rs/argon2";
import { generateSecret, generateURI, verify as verificarTotp } from "otplib";
import { cifrar, decifrar } from "../cripto";

export const hashSenha = (s: string) => hash(s, { memoryCost: 19456, timeCost: 2, parallelism: 1 });
export const conferirSenha = (h: string, s: string) => verify(h, s).catch(() => false);

export function senhaForte(s: string): string | null {
  if (s.length < 10) return "A senha precisa ter pelo menos 10 caracteres.";
  if (!/[a-z]/.test(s) || !/[A-Z]/.test(s) || !/\d/.test(s)) return "Use letras maiúsculas, minúsculas e números.";
  return null;
}

export function novoSegredoTotp() {
  const secret = generateSecret();
  return { secret, cifrado: cifrar(secret) };
}
export function uriTotp(secret: string, email: string) {
  return generateURI({ issuer: "Central Financeira Valência", label: email, secret });
}
export async function conferirTotp(cifrado: string, token: string) {
  const r = await verificarTotp({ secret: decifrar(cifrado), token: token.replace(/\s/g, ""), epochTolerance: 30 } as never);
  return Boolean((r as { valid: boolean }).valid);
}
