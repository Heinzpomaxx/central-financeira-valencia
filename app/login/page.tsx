import { redirect } from "next/navigation";
import { lerSessao } from "@/lib/auth/sessao";
import { TelaLogin } from "@/components/tela-login";
import { FormSimples } from "@/components/form-login";
import { entrar } from "./acoes";

export const metadata = { title: "Entrar" };

export default async function Login() {
  const s = await lerSessao();
  if (s && (!s.exige2fa || s.sessao.segundoFator)) redirect("/");
  return (
    <TelaLogin titulo="Entrar" subtitulo="Use seu e-mail corporativo.">
      <FormSimples acao={entrar} botao="Entrar">
        <label className="block"><span className="rotulo">E-mail</span><input name="email" type="email" required autoComplete="username" className="campo" /></label>
        <label className="block"><span className="rotulo">Senha</span><input name="senha" type="password" required autoComplete="current-password" className="campo" /></label>
      </FormSimples>
      {process.env.DEMO === "true" && (
        <div className="mt-6 rounded-lg border border-dashed border-amber-400 bg-amber-50 p-3 text-xs text-amber-900 dark:bg-amber-900/20 dark:text-amber-200">
          <p className="font-bold uppercase tracking-wide">Ambiente de demonstração · dados fictícios</p>
          <p className="mt-1">Senha de todos: <code>Demo@Valencia2026</code></p>
          <p>Sem 2FA: <code>juliana.analista@valencia.exemplo</code>, <code>marcos.assistente@valencia.exemplo</code>, <code>silvia.auditoria@valencia.exemplo</code></p>
          <p>Com 2FA obrigatório: <code>fernanda.gestora@…</code>, <code>carlos.diretoria@…</code>, <code>ana.admin@…</code></p>
        </div>
      )}
    </TelaLogin>
  );
}
