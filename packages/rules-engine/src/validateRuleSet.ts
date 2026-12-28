import { assertIsoDate } from './dates';
import type { RewardRuleInput } from './types';

export interface RuleOverlap {
  ruleIds: [string, string];
  productId: string;
  priority: number;
  reason: string;
}

/** True if the two rules' [validFrom, validTo] windows share any date. */
function windowsOverlap(a: RewardRuleInput, b: RewardRuleInput): boolean {
  assertIsoDate(a.validFrom, `validateRuleSet: rule ${a.id}.validFrom`);
  assertIsoDate(b.validFrom, `validateRuleSet: rule ${b.id}.validFrom`);
  if (a.validTo !== null) assertIsoDate(a.validTo, `validateRuleSet: rule ${a.id}.validTo`);
  if (b.validTo !== null) assertIsoDate(b.validTo, `validateRuleSet: rule ${b.id}.validTo`);
  const aEnd = a.validTo ?? '9999-12-31';
  const bEnd = b.validTo ?? '9999-12-31';
  return a.validFrom <= bEnd && b.validFrom <= aEnd;
}

function channelsCompatible(a: RewardRuleInput, b: RewardRuleInput): boolean {
  return !a.channel || !b.channel || a.channel === b.channel;
}

/**
 * True if some possible purchase could satisfy both rules' merchant/
 * category match conditions at once, mirroring ruleMatches' own
 * merchant-then-category precedence (a rule with merchantId set never
 * looks at its own categoryId).
 */
function matchConditionsCanCoincide(a: RewardRuleInput, b: RewardRuleInput): boolean {
  const aIsCatchAll = !a.merchantId && !a.categoryId;
  const bIsCatchAll = !b.merchantId && !b.categoryId;
  if (a.merchantId && b.merchantId) return a.merchantId === b.merchantId;
  if (a.categoryId && b.categoryId && !a.merchantId && !b.merchantId) return a.categoryId === b.categoryId;
  if (aIsCatchAll || bIsCatchAll) return true; // a catch-all matches anything the other rule could match
  // One is merchant-specific, the other category-specific (and not a
  // catch-all): a purchase can combine any merchant with any category, so
  // these can always co-match in principle.
  return true;
}

/**
 * Detects genuinely overlapping EARN rules on the same card product: same
 * priority, overlapping validity windows, compatible channels, and match
 * conditions that could both be satisfied by one purchase. Two rules that
 * merely share a priority but can never both match (e.g. different
 * merchants) are NOT reported -- see audit finding A4. EXCLUDE rules are
 * never reported: EXCLUDE always overrides EARN regardless of priority,
 * so an EXCLUDE/EARN or EXCLUDE/EXCLUDE "tie" is never ambiguous.
 *
 * Pure function: callers (e.g. the seed script) decide what to do with a
 * non-empty result (typically: refuse to seed).
 */
export function validateRuleSet(rules: readonly RewardRuleInput[]): RuleOverlap[] {
  const problems: RuleOverlap[] = [];
  const earnByProduct = new Map<string, RewardRuleInput[]>();
  for (const rule of rules) {
    if (rule.kind !== 'EARN') continue;
    const list = earnByProduct.get(rule.productId) ?? [];
    list.push(rule);
    earnByProduct.set(rule.productId, list);
  }

  for (const [productId, list] of earnByProduct) {
    for (let i = 0; i < list.length; i++) {
      for (let j = i + 1; j < list.length; j++) {
        const a = list[i];
        const b = list[j];
        if (a.priority !== b.priority) continue;
        if (!windowsOverlap(a, b)) continue;
        if (!channelsCompatible(a, b)) continue;
        if (!matchConditionsCanCoincide(a, b)) continue;
        problems.push({
          ruleIds: [a.id, b.id],
          productId,
          priority: a.priority,
          reason: `rules "${a.id}" and "${b.id}" share priority ${a.priority} on product ${productId}, have overlapping validity windows and compatible channels, and can both match the same purchase`,
        });
      }
    }
  }

  return problems;
}
