import { Combobox } from '../../components/ui';
import { useListCategoriesQuery, useListMerchantsQuery } from '../purchases/purchasesApi';

export function MerchantPicker({ id, value, onSelect }: { id: string; value: string; onSelect: (id: string) => void }) {
  const { data, isLoading } = useListMerchantsQuery();
  return (
    <Combobox
      id={id}
      items={(data ?? []).map((m) => ({ id: m.id, label: m.name }))}
      value={value}
      onSelect={onSelect}
      loading={isLoading}
      placeholder="Search shops"
      emptyText="No such shop. New shops can be added while recording a purchase."
    />
  );
}

export function CategoryPicker({ id, value, onSelect }: { id: string; value: string; onSelect: (id: string) => void }) {
  const { data, isLoading } = useListCategoriesQuery();
  return (
    <Combobox id={id} items={(data ?? []).map((c) => ({ id: c.id, label: c.name }))} value={value} onSelect={onSelect} loading={isLoading} placeholder="Search categories" />
  );
}

export function CategoryChecklist({ selected, onChange }: { selected: readonly string[]; onChange: (ids: string[]) => void }) {
  const { data, isLoading } = useListCategoriesQuery();
  if (isLoading) return <p className="text-sm text-slate-500">Loading…</p>;
  return (
    <div className="flex flex-wrap gap-1.5">
      {(data ?? []).map((category) => {
        const on = selected.includes(category.id);
        return (
          <button
            key={category.id}
            type="button"
            aria-pressed={on}
            onClick={() => onChange(on ? selected.filter((c) => c !== category.id) : [...selected, category.id])}
            className={
              on
                ? 'rounded-full border border-emerald-600 bg-emerald-600 px-3 py-1 text-xs font-medium text-white'
                : 'rounded-full border border-slate-300 bg-white px-3 py-1 text-xs font-medium text-slate-600 hover:bg-slate-50'
            }
          >
            {category.name}
          </button>
        );
      })}
    </div>
  );
}
