import { useEffect, useState } from 'react';
import { useDispatch, useSelector } from 'react-redux';
import { BagIcon, CardIcon, CatalogueIcon, PaymentIcon, RefundIcon } from '../components/icons';
import { ErrorState } from '../components/ui';
import { AccountMenu } from '../features/auth/AccountMenu';
import { loadSession } from '../features/auth/authApi';
import { LoginPage } from '../features/auth/LoginPage';
import { CardPaymentsPage } from '../features/card-payments/CardPaymentsPage';
import { CardsPage } from '../features/cards/CardsPage';
import { CataloguePage } from '../features/catalogue/CataloguePage';
import { PurchasesPage } from '../features/purchases/PurchasesPage';
import { RefundsPage } from '../features/refunds/RefundsPage';
import type { AppDispatch, RootState } from './store';

type TabId = 'cards' | 'purchases' | 'refunds' | 'payments' | 'catalogue';

const TABS: { id: TabId; label: string; icon: typeof CardIcon }[] = [
  { id: 'purchases', label: 'Purchases', icon: BagIcon },
  { id: 'cards', label: 'Cards', icon: CardIcon },
  { id: 'refunds', label: 'Refunds', icon: RefundIcon },
  { id: 'payments', label: 'Payments', icon: PaymentIcon },
  { id: 'catalogue', label: 'Catalogue', icon: CatalogueIcon },
];

export function App() {
  const dispatch = useDispatch<AppDispatch>();
  const status = useSelector((state: RootState) => state.auth.status);

  useEffect(() => {
    void loadSession(dispatch);
  }, [dispatch]);

  if (status === 'signedIn') return <SignedInApp />;
  if (status === 'signedOut') return <LoginPage />;
  return (
    <main className="mx-auto flex min-h-dvh max-w-sm flex-col justify-center px-4">
      {status === 'failed' && <ErrorState message="Could not reach SwipeSmart." onRetry={() => void loadSession(dispatch)} />}
    </main>
  );
}

function SignedInApp() {
  const [activeTab, setActiveTab] = useState<TabId>('purchases');

  return (
    <div className="flex min-h-dvh bg-slate-50">
      {/* Desktop sidebar */}
      <aside className="hidden w-60 shrink-0 flex-col border-r border-slate-200 bg-white px-4 py-6 md:flex">
        <div className="mb-8 flex items-center gap-2 px-2">
          <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-emerald-600 text-base font-bold text-white">S</div>
          <span className="text-lg font-semibold tracking-tight text-slate-900">SwipeSmart</span>
        </div>
        <nav className="flex flex-1 flex-col gap-1">
          {TABS.map((tab) => {
            const Icon = tab.icon;
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                className={
                  active
                    ? 'flex items-center gap-3 rounded-lg bg-emerald-50 px-3 py-2.5 text-sm font-medium text-emerald-700'
                    : 'flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium text-slate-600 hover:bg-slate-100'
                }
                aria-current={active ? 'page' : undefined}
              >
                <Icon className="h-5 w-5" />
                {tab.label}
              </button>
            );
          })}
        </nav>
        <AccountMenu />
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        {/* Mobile top bar */}
        <header className="flex items-center gap-2 border-b border-slate-200 bg-white px-4 py-3 md:hidden">
          <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-emerald-600 text-sm font-bold text-white">S</div>
          <span className="text-base font-semibold tracking-tight text-slate-900">SwipeSmart</span>
          <AccountMenu className="ml-auto" />
        </header>

        <main className="flex-1 overflow-y-auto px-4 pb-24 pt-6 sm:px-6 md:pb-10 lg:px-10">
          <div className="mx-auto max-w-5xl">
            {activeTab === 'cards' && <CardsPage />}
            {activeTab === 'purchases' && <PurchasesPage onGoToCards={() => setActiveTab('cards')} />}
            {activeTab === 'refunds' && <RefundsPage />}
            {activeTab === 'payments' && <CardPaymentsPage />}
            {activeTab === 'catalogue' && <CataloguePage />}
          </div>
        </main>
      </div>

      {/* Mobile bottom nav */}
      <nav
        className="fixed inset-x-0 bottom-0 z-10 flex border-t border-slate-200 bg-white/95 pb-[env(safe-area-inset-bottom)] backdrop-blur md:hidden"
        aria-label="Primary"
      >
        {TABS.map((tab) => {
          const Icon = tab.icon;
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id)}
              className={
                active
                  ? 'flex flex-1 flex-col items-center gap-0.5 py-2.5 text-emerald-600'
                  : 'flex flex-1 flex-col items-center gap-0.5 py-2.5 text-slate-500'
              }
              aria-current={active ? 'page' : undefined}
            >
              <Icon className="h-5 w-5" />
              <span className="text-[11px] font-medium">{tab.label}</span>
            </button>
          );
        })}
      </nav>
    </div>
  );
}
