import { lazy, Suspense, useEffect, useRef, type ReactNode } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ErrorBoundary } from '@/components/error-boundary';
import { Toaster } from '@/components/ui/toaster';
import { TooltipProvider } from '@/components/ui/tooltip';
import { Route, Switch, useLocation, Router as WouterRouter } from 'wouter';
import { useGetSettings, getGetSettingsQueryKey } from '@workspace/api-client-react';
import { ThemeProvider, useTheme } from '@/lib/theme';
import { AppShell } from '@/components/app-shell';
import { Skeleton } from '@/components/ui/skeleton';

const NotFound = lazy(() => import('@/pages/not-found'));
const Dashboard = lazy(() => import('@/pages/dashboard'));
const Templates = lazy(() => import('@/pages/templates'));
const Workspace = lazy(() => import('@/pages/workspace'));
const Archived = lazy(() => import('@/pages/archived'));
const Models = lazy(() => import('@/pages/models'));
const IntelligencePage = lazy(() => import('@/pages/intelligence'));
const SystemPage = lazy(() => import('@/pages/system'));
const SettingsPage = lazy(() => import('@/pages/settings'));

const queryClient = new QueryClient({ defaultOptions: { queries: { refetchOnWindowFocus: false, retry: 1 } } });

function ThemeSync() {
  const { data } = useGetSettings({ query: { queryKey: getGetSettingsQueryKey() } });
  const { setTheme } = useTheme();
  const done = useRef(false);
  useEffect(() => { if (data && !done.current) { done.current = true; setTheme(data.theme); } }, [data, setTheme]);
  return null;
}

function Router() {
  const [loc] = useLocation();
  const bare = loc.startsWith('/projects/');
  return (
    <AppShell bare={bare}>
      <RoutedErrorBoundary>
        <Suspense fallback={<div className="mx-auto max-w-6xl px-5 py-8 md:px-10"><Skeleton className="h-48 rounded-xl" /></div>}>
          <Switch>
            <Route path="/" component={Dashboard} />
            <Route path="/templates" component={Templates} />
            <Route path="/projects/:id" component={Workspace} />
            <Route path="/archived" component={Archived} />
            <Route path="/models" component={Models} />
            <Route path="/intelligence" component={IntelligencePage} />
            <Route path="/system" component={SystemPage} />
            <Route path="/settings" component={SettingsPage} />
            <Route component={NotFound} />
          </Switch>
        </Suspense>
      </RoutedErrorBoundary>
    </AppShell>
  );
}

function RoutedErrorBoundary({ children }: { children: ReactNode }) {
  const [location] = useLocation();
  return <ErrorBoundary resetKey={location}>{children}</ErrorBoundary>;
}

function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <ThemeProvider>
        <TooltipProvider>
          <ThemeSync />
          <WouterRouter base={import.meta.env.BASE_URL.replace(/\/$/, '')}>
            <Router />
          </WouterRouter>
          <Toaster />
        </TooltipProvider>
      </ThemeProvider>
    </QueryClientProvider>
  );
}

export default App;
