import { Marca } from "./marca";

export function TelaLogin({ titulo, subtitulo, children }: { titulo: string; subtitulo?: string; children: React.ReactNode }) {
  return (
    <main className="grid min-h-screen lg:grid-cols-[1.1fr_1fr]">
      <div className="relative hidden overflow-hidden bg-marinho-700 p-12 text-white lg:flex lg:flex-col lg:justify-between">
        <div className="absolute -right-24 -top-24 h-96 w-96 rounded-full bg-marinho-600/60" />
        <div className="absolute -bottom-32 -left-16 h-80 w-80 rounded-full bg-verde-500/20" />
        <div className="relative"><Marca /></div>
        <div className="relative max-w-md">
          <h1 className="text-5xl font-bold leading-tight">Nenhuma conta esquecida. Nenhum pagamento em dobro.</h1>
          <p className="mt-4 text-marinho-100">Contas a pagar, aprovações, alertas e conciliação bancária das filiais em um só lugar, vigiados 24 horas por dia.</p>
        </div>
        <p className="relative text-xs text-marinho-200">Transportadora Valência · Guarulhos · Londrina · Maringá · Curitiba · Ponta Grossa</p>
      </div>
      <div className="flex items-center justify-center p-6">
        <div className="w-full max-w-sm">
          <div className="mb-8 lg:hidden"><div className="inline-block rounded-xl bg-marinho-700 p-3"><Marca /></div></div>
          <h2 className="text-3xl font-bold text-marinho-700 dark:text-white">{titulo}</h2>
          {subtitulo && <p className="mb-6 mt-1 text-sm text-slate-500 dark:text-slate-400">{subtitulo}</p>}
          {children}
        </div>
      </div>
    </main>
  );
}
