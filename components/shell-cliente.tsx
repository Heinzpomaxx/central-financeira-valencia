"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState, useEffect } from "react";
import {
  Home, LayoutDashboard, FileText, CalendarDays, CheckSquare, Landmark, RefreshCw, Bell, BellRing, BarChart3,
  Database, Settings, ShieldCheck, Activity, Menu, X, Moon, Sun, LogOut, UserCircle,
} from "lucide-react";
import { Marca } from "./marca";

const ICONES = { Home, LayoutDashboard, FileText, CalendarDays, CheckSquare, Landmark, RefreshCw, Bell, BarChart3, Database, Settings, ShieldCheck, Activity };
export type ItemMenu = { href: string; rotulo: string; icone: keyof typeof ICONES; contador?: number; tomContador?: "vermelho" | "azul" };
export type GrupoMenu = { titulo?: string; itens: ItemMenu[] };

function Navegacao({ grupos, aoClicar }: { grupos: GrupoMenu[]; aoClicar?: () => void }) {
  const path = usePathname();
  return (
    <nav className="space-y-5 px-3">
      {grupos.map((g, i) => (
        <div key={i}>
          {g.titulo && <p className="mb-1.5 px-3 text-[10px] font-bold uppercase tracking-[0.18em] text-marinho-300/70">{g.titulo}</p>}
          <ul className="space-y-0.5">
            {g.itens.map((it) => {
              const ativo = it.href === "/" ? path === "/" : path.startsWith(it.href);
              const Icone = ICONES[it.icone];
              return (
                <li key={it.href}>
                  <Link href={it.href} onClick={aoClicar}
                    className={`group flex items-center gap-3 rounded-lg px-3 py-2 text-sm font-semibold transition ${ativo ? "bg-white/12 text-white shadow-inner" : "text-marinho-100/80 hover:bg-white/6 hover:text-white"}`}>
                    <Icone className={`h-4.5 w-4.5 ${ativo ? "text-verde-400" : ""}`} />
                    <span className="flex-1">{it.rotulo}</span>
                    {!!it.contador && <span className={`num rounded-full px-2 text-xs font-bold ${it.tomContador === "vermelho" ? "bg-red-500 text-white" : "bg-white/15 text-white"}`}>{it.contador}</span>}
                  </Link>
                </li>
              );
            })}
          </ul>
        </div>
      ))}
    </nav>
  );
}

export function TrocaTema() {
  const [escuro, setEscuro] = useState(false);
  useEffect(() => setEscuro(document.documentElement.classList.contains("dark")), []);
  return (
    <button type="button" aria-label="Alternar modo claro/escuro" title="Modo claro/escuro"
      onClick={() => { const n = !escuro; setEscuro(n); document.documentElement.classList.toggle("dark", n); localStorage.setItem("tema", n ? "escuro" : "claro"); }}
      className="rounded-lg p-2 text-slate-500 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-marinho-800">
      {escuro ? <Sun className="h-5 w-5" /> : <Moon className="h-5 w-5" />}
    </button>
  );
}

export function Shell({ grupos, usuario, perfil, naoLidas, avisoTopo, acaoSair, children }: {
  grupos: GrupoMenu[]; usuario: string; perfil: string; naoLidas: number; avisoTopo?: React.ReactNode;
  acaoSair: () => Promise<void>; children: React.ReactNode;
}) {
  const [aberto, setAberto] = useState(false);
  const lateral = (
    <div className="flex h-full flex-col bg-marinho-700 dark:bg-marinho-900">
      <div className="flex items-center justify-between px-5 py-5"><Marca /></div>
      <div className="flex-1 overflow-y-auto pb-6"><Navegacao grupos={grupos} aoClicar={() => setAberto(false)} /></div>
      <div className="border-t border-white/10 p-4 text-xs text-marinho-200">
        <p className="font-semibold text-white">{usuario}</p>
        <p>{perfil}</p>
      </div>
    </div>
  );
  return (
    <div className="flex min-h-screen">
      <aside className="no-print fixed inset-y-0 left-0 z-30 hidden w-64 lg:block">{lateral}</aside>
      {aberto && (
        <div className="fixed inset-0 z-40 lg:hidden">
          <div className="absolute inset-0 bg-black/40" onClick={() => setAberto(false)} />
          <div className="absolute inset-y-0 left-0 w-72">{lateral}</div>
        </div>
      )}
      <div className="flex min-w-0 flex-1 flex-col lg:pl-64">
        <header className="no-print sticky top-0 z-20 flex items-center gap-2 border-b border-slate-200 bg-white/85 px-4 py-2.5 backdrop-blur dark:border-marinho-800 dark:bg-marinho-950/85">
          <button className="rounded-lg p-2 lg:hidden" onClick={() => setAberto(!aberto)} aria-label="Menu">{aberto ? <X /> : <Menu />}</button>
          <div className="flex-1" />
          <Link href="/notificacoes" className="relative rounded-lg p-2 text-slate-500 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-marinho-800" aria-label="Notificações">
            {naoLidas ? <BellRing className="h-5 w-5" /> : <Bell className="h-5 w-5" />}
            {!!naoLidas && <span className="num absolute -right-0.5 -top-0.5 rounded-full bg-red-500 px-1.5 text-[11px] font-bold text-white">{naoLidas > 99 ? "99+" : naoLidas}</span>}
          </Link>
          <TrocaTema />
          <Link href="/perfil" className="rounded-lg p-2 text-slate-500 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-marinho-800" aria-label="Meu perfil"><UserCircle className="h-5 w-5" /></Link>
          <form action={acaoSair}><button className="rounded-lg p-2 text-slate-500 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-marinho-800" aria-label="Sair" title="Sair"><LogOut className="h-5 w-5" /></button></form>
        </header>
        {avisoTopo}
        <main className="mx-auto w-full max-w-[1400px] flex-1 p-4 md:p-6">{children}</main>
      </div>
    </div>
  );
}
