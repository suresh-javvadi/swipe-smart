import { CardPaymentsPage } from '../features/card-payments/CardPaymentsPage';
import { CardsPage } from '../features/cards/CardsPage';
import { PurchasesPage } from '../features/purchases/PurchasesPage';
import { RefundsPage } from '../features/refunds/RefundsPage';

export function App() {
  return (
    <main>
      <h1>SwipeSmart</h1>
      <CardsPage />
      <PurchasesPage />
      <RefundsPage />
      <CardPaymentsPage />
    </main>
  );
}
