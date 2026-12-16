import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";

function chave(): Buffer {
  const s = process.env.APP_SECRET;
  if (!s || s.length < 32) throw new Error("APP_SECRET ausente ou curto (mínimo 32 caracteres).");
  return createHash("sha256").update(s).digest();
}

/** Criptografa segredos (ex.: semente do 2FA) com AES-256-GCM antes de gravar no banco. */
export function cifrar(texto: string): string {
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", chave(), iv);
  const enc = Buffer.concat([c.update(texto, "utf8"), c.final()]);
  return ["v1", iv.toString("base64"), c.getAuthTag().toString("base64"), enc.toString("base64")].join(".");
}

export function decifrar(pacote: string): string {
  const [v, iv, tag, enc] = pacote.split(".");
  if (v !== "v1") throw new Error("Formato de segredo desconhecido");
  const d = createDecipheriv("aes-256-gcm", chave(), Buffer.from(iv, "base64"));
  d.setAuthTag(Buffer.from(tag, "base64"));
  return Buffer.concat([d.update(Buffer.from(enc, "base64")), d.final()]).toString("utf8");
}

export function sha256(dados: string | Buffer): string {
  return createHash("sha256").update(dados).digest("hex");
}
