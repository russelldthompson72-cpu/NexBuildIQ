import { useState, type ReactNode } from "react";
import { Link, useLocation } from "wouter";
import { LayoutGrid, Boxes, Archive, Cpu, Activity, Settings2, Moon, Sun, Menu, X, BrainCircuit } from "lucide-react";
import { useGetModels, getGetModelsQueryKey } from "@workspace/api-client-react";
import { useTheme } from "@/lib/theme";
import { cn } from "@/lib/utils";

const NAV = [
  { href: "/", label: "Projects", icon: LayoutGrid },
  { href: "/templates", label: "Templates", icon: Boxes },
  { href: "/archived", label: "Archived", icon: Archive },
  { href: "/models", label: "Models", icon: Cpu },
  { href: "/intelligence", label: "AI Intelligence", icon: BrainCircuit },
  { href: "/system", label: "System", icon: Activity },
  { href: "/settings", label: "Settings", icon: Settings2 },
];

export function Logo({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 32 32" className={className} fill="none">
      <defs><linearGradient id="lg" x1="0" y1="0" x2="32" y2="32"><stop stopColor="hsl(214 100% 62%)" /><stop offset="1" stopColor="hsl(266 85% 70%)" /></linearGradient></defs>
      <rect x="1.5" y="1.5" width="29" height="29" rx="8" stroke="url(#lg)" strokeWidth="2" />
      <path d="M9 22V10l7 8 7-8v12" stroke="url(#lg)" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function ModelPill() {
  const { data, isLoading } = useGetModels({ query: { queryKey: getGetModelsQueryKey(), refetchInterval: 60000 } });
  const connected = !!data?.connected;
  return (
    <Link href="/models" data-testid="link-model-status" className="flex items-center gap-2 rounded-md border border-sidebar-border px-2.5 py-2 text-xs hover:bg-sidebar-accent transition-colors">
      <span className={cn("h-2 w-2 rounded-full", isLoading ? "bg-muted-foreground pulse-dot" : connected ? "bg-ok" : "bg-warn")} />
      <span className="text-sidebar-foreground/80 truncate">{isLoading ? "Checking Ollama" : connected ? `Ollama · ${data?.models.length} models` : "Ollama offline"}</span>
    </Link>
  );
}

export function AppShell({ children, bare }: { children: ReactNode; bare?: boolean }) {
  const [loc] = useLocation();
  const { theme, setTheme } = useTheme();
  const [open, setOpen] = useState(false);
  const isDark = theme === "dark" || (theme === "system" && document.documentElement.classList.contains("dark"));

  const nav = (
    <nav className="flex flex-col gap-0.5">
      {NAV.map((n) => {
        const active = n.href === "/" ? loc === "/" || loc.startsWith("/projects") : loc.startsWith(n.href);
        return (
          <Link key={n.href} href={n.href} onClick={() => setOpen(false)} data-testid={`link-nav-${n.label.toLowerCase()}`}
            className={cn("group relative flex items-center gap-3 rounded-md px-3 py-2 text-sm transition-colors",
              active ? "bg-sidebar-accent text-sidebar-accent-foreground" : "text-sidebar-foreground/70 hover:text-sidebar-foreground hover:bg-sidebar-accent/60")}>
            {active && <span className="absolute left-0 top-1.5 bottom-1.5 w-0.5 rounded-full bg-primary" />}
            <n.icon className={cn("h-4 w-4 transition-transform group-hover:scale-110", active && "text-primary")} />
            {n.label}
          </Link>
        );
      })}
    </nav>
  );

  const sidebar = (
    <div className="flex h-full flex-col gap-6 p-4">
      <Link href="/" className="flex items-center gap-2.5 px-1" data-testid="link-home">
        <Logo className="h-7 w-7" />
        <div className="leading-tight">
          <div className="text-[15px] font-semibold tracking-tight">NexBuild<span className="brand-text">IQ</span></div>
          <div className="text-[10px] font-mono uppercase tracking-[0.14em] text-muted-foreground">local workspace</div>
        </div>
      </Link>
      {nav}
      <div className="mt-auto flex flex-col gap-2">
        <ModelPill />
        <button onClick={() => setTheme(isDark ? "light" : "dark")} data-testid="button-toggle-theme"
          className="flex items-center gap-2 rounded-md px-2.5 py-2 text-xs text-sidebar-foreground/70 hover:bg-sidebar-accent transition-colors">
          {isDark ? <Sun className="h-3.5 w-3.5" /> : <Moon className="h-3.5 w-3.5" />}
          {isDark ? "Light mode" : "Dark mode"}
        </button>
      </div>
    </div>
  );

  if (bare) return <div className="h-[100dvh] w-full overflow-hidden">{children}</div>;

  return (
    <div className="flex min-h-[100dvh] w-full">
      <aside className="hidden md:block w-60 shrink-0 border-r border-sidebar-border bg-sidebar sticky top-0 h-[100dvh]">{sidebar}</aside>
      <div className="md:hidden fixed top-0 inset-x-0 z-40 flex items-center justify-between border-b bg-background/85 backdrop-blur px-4 h-14">
        <Link href="/" className="flex items-center gap-2"><Logo className="h-6 w-6" /><span className="font-semibold">NexBuild<span className="brand-text">IQ</span></span></Link>
        <button onClick={() => setOpen(!open)} data-testid="button-mobile-menu" className="p-2">{open ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}</button>
      </div>
      {open && <div className="md:hidden fixed inset-0 top-14 z-30 bg-sidebar rise">{sidebar}</div>}
      <main className="flex-1 min-w-0 pt-14 md:pt-0">{children}</main>
    </div>
  );
}

export function PageHeader({ eyebrow, title, desc, actions }: { eyebrow: string; title: ReactNode; desc?: ReactNode; actions?: ReactNode }) {
  return (
    <div className="relative border-b">
      <div className="absolute inset-0 grid-bg opacity-60 pointer-events-none" />
      <div className="relative mx-auto max-w-6xl px-5 md:px-10 pt-10 pb-8 flex flex-col md:flex-row md:items-end gap-5 justify-between">
        <div className="rise">
          <div className="font-mono text-[11px] uppercase tracking-[0.18em] text-primary mb-3">{eyebrow}</div>
          <h1 className="text-3xl md:text-[40px] font-semibold tracking-[-0.03em] leading-[1.05]">{title}</h1>
          {desc && <p className="mt-3 max-w-xl text-sm text-muted-foreground leading-relaxed">{desc}</p>}
        </div>
        {actions && <div className="flex flex-wrap gap-2 rise" style={{ animationDelay: "80ms" }}>{actions}</div>}
      </div>
    </div>
  );
}
