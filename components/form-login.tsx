"use client";
import { useActionState } from "react";

type Acao = (s: { erro?: string } | undefined, fd: FormData) => Promise<{ erro?: string }>;

export function FormSimples({ acao, children, botao }: { acao: Acao; children: React.ReactNode; botao: string }) {
  const [estado, enviar, pendente] = useActionState(acao, undefined);
  return (
    <form action={enviar} className="space-y-4">
      {children}
      {estado?.erro && <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-900/30 dark:text-red-200">{estado.erro}</p>}
      <button disabled={pendente} className="w-full rounded-lg bg-marinho-700 px-4 py-2.5 font-semibold text-white transition hover:bg-marinho-800 disabled:opacity-60">
        {pendente ? "Aguarde…" : botao}
      </button>
    </form>
  );
}
