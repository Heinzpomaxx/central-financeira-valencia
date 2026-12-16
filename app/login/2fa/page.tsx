import { redirect } from "next/navigation";
import { lerSessao } from "@/lib/auth/sessao";
import { TelaLogin } from "@/components/tela-login";
import { FormSimples } from "@/components/form-login";
import { validar2fa } from "../acoes";

export default async function DoisFatores() {
  const s = await lerSessao();
  if (!s) redirect("/login");
  if (!s.usuario.totpAtivo) redirect("/login/configurar-2fa");
  return (
    <TelaLogin titulo="Verificação em duas etapas" subtitulo="Digite o código de 6 dígitos do seu aplicativo autenticador.">
      <FormSimples acao={validar2fa} botao="Confirmar">
        <input name="codigo" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9 ]{6,7}" required autoFocus className="campo text-center text-2xl tracking-[0.4em]" />
      </FormSimples>
    </TelaLogin>
  );
}
