import { CardsPage } from '../features/cards/CardsPage';
import { PurchasesPage } from '../features/purchases/PurchasesPage';

export function App() {
  return (
    <main>
      <h1>SwipeSmart</h1>
      <CardsPage />
      <PurchasesPage />
    </main>
  );
}
