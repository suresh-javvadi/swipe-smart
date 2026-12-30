import { useState } from 'react';
import type { ReactNode } from 'react';
import { errorMessage } from '../../app/errors';
import { networkLabel } from '../../components/cardNetwork';
import { Badge, Button, Card, ErrorState, InlineError, ListSkeleton, Modal } from '../../components/ui';
import { useChangeProductMutation, useGetProductQuery } from './catalogueApi';
import type { ProductWrite } from './catalogueApi';
import { OfferForm } from './OfferForm';
import { EditProductForm } from './ProductForm';
import { RuleForm } from './RuleForm';
import { CapForm, CapLimitForm, EndForm, ExclusionsForm, PointValueForm } from './SmallForms';
import { capAmount, capSentence, changeSide, changeTitle, dateText, datesText, groupedRuleSentences, isCurrent, offerSentence, pointValueSentence, ruleSentence } from './summary';
import type { Cap, Offer, Product, Rule, VersionStatus } from './types';

type Dialog =
  | { type: 'edit' | 'addRule' | 'exclusions' | 'addCap' | 'addOffer' | 'pointValue' }
  | { type: 'rule'; rule: Rule }
  | { type: 'capLimit'; cap: Cap }
  | { type: 'offer'; offer: Offer }
  | { type: 'end'; path: string; sentence: string }
  | { type: 'confirm'; title: string; text: string; action: string; write: Omit<ProductWrite, 'id'> };

const titles: Record<Exclude<Dialog['type'], 'confirm'>, string> = {
  edit: 'Edit card product',
  addRule: 'Add reward rule',
  rule: 'Change reward rule',
  exclusions: 'Earns nothing on',
  addCap: 'Add cap',
  capLimit: 'Change cap',
  addOffer: 'Add offer',
  offer: 'Change offer',
  pointValue: 'Point value',
  end: 'End',
};

function Section({ title, action, children }: { title: string; action?: ReactNode; children: ReactNode }) {
  return (
    <Card className="p-4">
      <div className="mb-2 flex min-h-8 items-center justify-between gap-3">
        <h2 className="text-sm font-semibold text-slate-900">{title}</h2>
        {action && <div className="-mr-3">{action}</div>}
      </div>
      {children}
    </Card>
  );
}

function StatusBadge({ status }: { status: VersionStatus }) {
  if (status === 'ACTIVE') return null;
  return <Badge tone={status === 'UPCOMING' ? 'info' : 'neutral'}>{status === 'UPCOMING' ? 'Upcoming' : 'Ended'}</Badge>;
}

function Row({ text, note, badge, actions }: { text: string; note?: string; badge?: ReactNode; actions?: ReactNode }) {
  return (
    <li className="flex flex-col gap-1 py-2 first:pt-0 last:pb-0 sm:flex-row sm:items-center sm:justify-between sm:gap-3">
      <div className="min-w-0">
        <p className="text-sm text-slate-800">
          {text} {badge}
        </p>
        {note && <p className="text-xs text-slate-500">{note}</p>}
      </div>
      {actions && <div className="-ml-3 flex shrink-0 sm:-mr-3 sm:ml-0">{actions}</div>}
    </li>
  );
}

const None = ({ children }: { children: ReactNode }) => <p className="text-sm text-slate-500">{children}</p>;

export function ProductDetail({ id, onBack }: { id: string; onBack: () => void }) {
  const { data: product, isLoading, isError, error, refetch } = useGetProductQuery(id);
  return (
    <section className="flex flex-col gap-3">
      <Button variant="ghost" size="sm" className="-ml-3 self-start" onClick={onBack}>
        ← All card products
      </Button>
      {isLoading && <ListSkeleton rows={4} />}
      {isError && !product && <ErrorState message={errorMessage(error)} onRetry={refetch} />}
      {product && <ProductSections product={product} />}
    </section>
  );
}

function ProductSections({ product }: { product: Product }) {
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const [showEnded, setShowEnded] = useState(false);
  const [showHistory, setShowHistory] = useState(false);
  const canEdit = !product.isSystem && !product.archivedAt;

  const visible = <T extends { status: VersionStatus }>(rows: readonly T[]) => rows.filter((r) => showEnded || isCurrent(r));
  const earning = visible(product.rules.filter((r) => r.kind === 'EARN'));
  const excluded = visible(product.rules.filter((r) => r.kind === 'EXCLUDE'));
  const offers = visible(product.offers);
  const endedCount = [...product.rules, ...product.offers].filter((r) => r.status === 'ENDED').length;
  const hasPointValue = product.rewardType === 'POINTS';

  const link = (label: string, onClick: () => void) => (
    <Button variant="ghost" size="sm" onClick={onClick}>
      {label}
    </Button>
  );
  const versionActions = (path: string, sentence: string, row: Rule | Offer, onChange: () => void) =>
    canEdit &&
    row.status !== 'ENDED' && (
      <>
        {link('Change', onChange)}
        {row.used
          ? link('End', () => setDialog({ type: 'end', path, sentence }))
          : link('Remove', () =>
              setDialog({ type: 'confirm', title: 'Remove', text: `${sentence} No purchase has used it yet.`, action: 'Remove', write: { path, method: 'DELETE' } }),
            )}
      </>
    );
  const ruleRow = (rule: Rule) => (
    <Row
      key={rule.id}
      text={ruleSentence(rule)}
      note={datesText(rule)}
      badge={<StatusBadge status={rule.status} />}
      actions={versionActions(`/rules/${rule.id}`, ruleSentence(rule), rule, () => setDialog({ type: 'rule', rule }))}
    />
  );
  const list = 'divide-y divide-slate-100';

  return (
    <>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-xl font-semibold tracking-tight text-slate-900 sm:text-2xl">
            {product.bank} {product.name}
          </h1>
          <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
            <Badge tone={product.isSystem ? 'neutral' : 'success'}>{product.isSystem ? 'Built in' : 'Added by you'}</Badge>
            <Badge>{product.rewardType === 'POINTS' ? 'Points' : 'Cashback'}</Badge>
            {product.network && <Badge>{networkLabel(product.network)}</Badge>}
            {product.archivedAt && <Badge tone="warning">Archived</Badge>}
            <span className="text-xs text-slate-500">{product.linkedCards === 1 ? '1 card linked' : `${product.linkedCards} cards linked`}</span>
          </div>
          {product.description && <p className="mt-2 text-sm text-slate-600">{product.description}</p>}
        </div>
        {!product.isSystem && (
          <div className="flex gap-2">
            {canEdit && (
              <Button size="sm" onClick={() => setDialog({ type: 'edit' })}>
                Edit
              </Button>
            )}
            <Button
              size="sm"
              onClick={() =>
                setDialog(
                  product.archivedAt
                    ? { type: 'confirm', title: 'Restore', text: 'It can be chosen for cards again.', action: 'Restore', write: { path: '/restore', method: 'POST' } }
                    : {
                        type: 'confirm',
                        title: 'Archive',
                        text: 'It will no longer be offered for new cards. Cards already using it keep earning.',
                        action: 'Archive',
                        write: { path: '/archive', method: 'POST' },
                      },
                )
              }
            >
              {product.archivedAt ? 'Restore' : 'Archive'}
            </Button>
          </div>
        )}
      </div>

      <Section title="Earns" action={canEdit && link('Add rule', () => setDialog({ type: 'addRule' }))}>
        {earning.length === 0 ? (
          <None>No earning rates yet.</None>
        ) : (
          <ul className={list}>{canEdit || showEnded ? earning.map(ruleRow) : groupedRuleSentences(earning).map((text) => <Row key={text} text={text} />)}</ul>
        )}
      </Section>

      <Section title="Earns nothing on" action={canEdit && link('Edit list', () => setDialog({ type: 'exclusions' }))}>
        {excluded.length === 0 ? (
          <None>Nothing is excluded.</None>
        ) : (
          <div className="flex flex-wrap gap-1.5">
            {excluded.map((rule) => (
              <span key={rule.id} title={datesText(rule)} className="rounded-full bg-slate-100 px-2.5 py-1 text-xs font-medium text-slate-700">
                {rule.merchantName ?? rule.categoryName}
                {rule.channel && ` (${rule.channel.toLowerCase()})`}
                {rule.status === 'UPCOMING' && `, from ${dateText(rule.validFrom)}`}
                {rule.validTo && `, until ${dateText(rule.validTo)}`}
              </span>
            ))}
          </div>
        )}
        {canEdit && excluded.some((r) => r.merchantId && isCurrent(r)) && <ul className={`mt-2 ${list}`}>{excluded.filter((r) => r.merchantId).map(ruleRow)}</ul>}
      </Section>

      <Section title="Caps" action={canEdit && link('Add cap', () => setDialog({ type: 'addCap' }))}>
        {product.caps.length === 0 ? (
          <None>No caps.</None>
        ) : (
          <ul className={list}>
            {product.caps.map((cap) => (
              <Row
                key={cap.id}
                text={capSentence(cap)}
                note={
                  cap.upcomingLimits.map((l) => `${capAmount(cap.unit, l.limit)} from ${dateText(l.validFrom)}`).join(', ') ||
                  (cap.inUse ? undefined : 'Not used by any reward rule')
                }
                actions={
                  canEdit && (
                    <>
                      {link('Change', () => setDialog({ type: 'capLimit', cap }))}
                      {!cap.inUse &&
                        link('Remove', () =>
                          setDialog({ type: 'confirm', title: 'Remove', text: capSentence(cap), action: 'Remove', write: { path: `/caps/${cap.id}`, method: 'DELETE' } }),
                        )}
                    </>
                  )
                }
              />
            ))}
          </ul>
        )}
      </Section>

      <Section title="Offers" action={canEdit && link('Add offer', () => setDialog({ type: 'addOffer' }))}>
        {offers.length === 0 ? (
          <None>No offers.</None>
        ) : (
          <ul className={list}>
            {offers.map((offer) => (
              <Row
                key={offer.id}
                text={offerSentence(offer)}
                note={datesText(offer)}
                badge={<StatusBadge status={offer.status} />}
                actions={versionActions(`/offers/${offer.id}`, offerSentence(offer), offer, () => setDialog({ type: 'offer', offer }))}
              />
            ))}
          </ul>
        )}
      </Section>

      {hasPointValue && (
        <Section title="Point value" action={canEdit && link('Change', () => setDialog({ type: 'pointValue' }))}>
          {product.pointValues.length === 0 ? (
            <None>Not set, so points do not count when cards are compared.</None>
          ) : (
            <ul className={list}>
              {product.pointValues.map((v) => (
                <Row key={v.id} text={pointValueSentence(v.paisePerPoint)} note={`From ${dateText(v.validFrom)}`} />
              ))}
            </ul>
          )}
        </Section>
      )}

      <div className="flex flex-wrap gap-1">
        {endedCount > 0 && link(showEnded ? 'Hide ended' : `Show ended (${endedCount})`, () => setShowEnded(!showEnded))}
        {product.changes.length > 0 && link(showHistory ? 'Hide history' : 'Show history', () => setShowHistory(!showHistory))}
      </div>

      {showHistory && (
        <Section title="History">
          <ol className={list}>
            {product.changes.map((change) => {
              const before = changeSide(change, 'before');
              const after = changeSide(change, 'after');
              return (
                <li key={change.id} className="py-2 text-sm first:pt-0 last:pb-0">
                  <p className="font-medium text-slate-800">{changeTitle(change)}</p>
                  {before && <p className="text-slate-500">Before: {before}</p>}
                  {after && <p className="text-slate-700">{before ? `After: ${after}` : after}</p>}
                  <p className="text-xs text-slate-500">
                    {new Date(change.createdAt).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' })}, {change.changedBy}
                  </p>
                </li>
              );
            })}
          </ol>
        </Section>
      )}

      <Modal open={dialog !== null} onClose={() => setDialog(null)} title={dialog ? (dialog.type === 'confirm' ? dialog.title : titles[dialog.type]) : undefined}>
        {dialog && <DialogBody product={product} dialog={dialog} onDone={() => setDialog(null)} />}
      </Modal>
    </>
  );
}

function DialogBody({ product, dialog, onDone }: { product: Product; dialog: Dialog; onDone: () => void }) {
  const props = { product, onDone };
  switch (dialog.type) {
    case 'edit':
      return <EditProductForm {...props} />;
    case 'addRule':
      return <RuleForm {...props} />;
    case 'rule':
      return <RuleForm {...props} rule={dialog.rule} />;
    case 'exclusions':
      return <ExclusionsForm {...props} />;
    case 'addCap':
      return <CapForm {...props} />;
    case 'capLimit':
      return <CapLimitForm {...props} cap={dialog.cap} />;
    case 'addOffer':
      return <OfferForm {...props} />;
    case 'offer':
      return <OfferForm {...props} offer={dialog.offer} />;
    case 'pointValue':
      return <PointValueForm {...props} />;
    case 'end':
      return <EndForm {...props} path={dialog.path} sentence={dialog.sentence} />;
    case 'confirm':
      return <ConfirmWrite {...props} dialog={dialog} />;
  }
}

function ConfirmWrite({ product, dialog, onDone }: { product: Product; dialog: Extract<Dialog, { type: 'confirm' }>; onDone: () => void }) {
  const [change, { isLoading, error }] = useChangeProductMutation();
  return (
    <div className="flex flex-col gap-3">
      <p className="text-sm text-slate-700">{dialog.text}</p>
      {error && <InlineError message={errorMessage(error)} />}
      <div className="flex gap-2">
        <Button
          variant={dialog.action === 'Remove' ? 'danger' : 'primary'}
          disabled={isLoading}
          onClick={() =>
            void change({ id: product.id, ...dialog.write })
              .unwrap()
              .then(onDone, () => undefined)
          }
        >
          {dialog.action}
        </Button>
        <Button onClick={onDone}>Cancel</Button>
      </div>
    </div>
  );
}
