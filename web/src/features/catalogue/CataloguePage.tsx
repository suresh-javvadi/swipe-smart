import { useMemo, useState } from 'react';
import { errorMessage } from '../../app/errors';
import { PlusIcon } from '../../components/icons';
import { Badge, BankAvatar, Button, Checkbox, CheckboxLabel, EmptyState, ErrorState, Input, ListSkeleton, Modal, PageHeader, Select } from '../../components/ui';
import { useListProductsQuery } from './catalogueApi';
import { ProductDetail } from './ProductDetail';
import { CreateProductForm } from './ProductForm';

function count(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`;
}

export function CataloguePage() {
  const [openId, setOpenId] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [search, setSearch] = useState('');
  const [bank, setBank] = useState('');
  const [includeArchived, setIncludeArchived] = useState(false);
  const { data: products, isLoading, isError, error, refetch } = useListProductsQuery({ includeArchived });

  const banks = useMemo(() => [...new Set((products ?? []).map((p) => p.bank))], [products]);
  const query = search.trim().toLowerCase();
  const shown = (products ?? []).filter((p) => (!bank || p.bank === bank) && `${p.bank} ${p.name}`.toLowerCase().includes(query));

  if (openId) return <ProductDetail key={openId} id={openId} onBack={() => setOpenId(null)} />;

  return (
    <section className="flex flex-col gap-3">
      <PageHeader
        title="Card catalogue"
        action={
          <Button variant="primary" size="sm" onClick={() => setAdding(true)}>
            <PlusIcon className="h-4 w-4" />
            Add product
          </Button>
        }
      />

      <div className="flex flex-wrap items-center gap-2">
        <Input type="search" aria-label="Search card products" placeholder="Search" value={search} onChange={(e) => setSearch(e.target.value)} className="min-w-40 flex-1" />
        <Select aria-label="Bank" value={bank} onChange={(e) => setBank(e.target.value)} className="max-w-40">
          <option value="">All banks</option>
          {banks.map((b) => (
            <option key={b}>{b}</option>
          ))}
        </Select>
        <CheckboxLabel>
          <Checkbox checked={includeArchived} onChange={(e) => setIncludeArchived(e.target.checked)} />
          Archived
        </CheckboxLabel>
      </div>

      {isLoading && <ListSkeleton rows={4} />}
      {isError && !products && <ErrorState message={`Couldn't load the catalogue: ${errorMessage(error)}`} onRetry={refetch} />}
      {products && shown.length === 0 && <EmptyState title="No card products found" />}

      <ul className="grid grid-cols-1 gap-2 md:grid-cols-2">
        {shown.map((product) => (
          <li key={product.id}>
            <button
              type="button"
              onClick={() => setOpenId(product.id)}
              className="flex w-full items-center gap-3 rounded-xl border border-slate-200 bg-white p-3 text-left shadow-sm transition-colors hover:border-emerald-300 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
            >
              <BankAvatar name={product.bank} />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-semibold text-slate-900">{product.name}</span>
                <span className="block truncate text-xs text-slate-500">
                  {product.bank}, {product.rewardType === 'POINTS' ? 'points' : 'cashback'}
                  {product.activeOffers > 0 && `, ${count(product.activeOffers, 'offer', 'offers')}`}
                </span>
              </span>
              <span className="flex shrink-0 flex-col items-end gap-1">
                {!product.isSystem && <Badge tone="success">Added by you</Badge>}
                {product.archivedAt && <Badge tone="warning">Archived</Badge>}
                {product.linkedCards > 0 && <Badge tone="info">{count(product.linkedCards, 'card', 'cards')}</Badge>}
              </span>
            </button>
          </li>
        ))}
      </ul>

      <Modal open={adding} onClose={() => setAdding(false)} title="Add card product">
        <CreateProductForm onDone={() => setAdding(false)} onCreated={setOpenId} />
      </Modal>
    </section>
  );
}
