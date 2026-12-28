import type { CapGroupInput, RewardRuleInput } from './types';

export interface RuleShapeProblem {
  ruleId: string;
  reason: string;
}

/**
 * Rejects a RewardRule configuration this engine cannot compute correctly,
 * instead of silently miscalculating it -- see CLAUDE.md's cashback-cap
 * note ("do not assume all banks use the same cap interpretation; keep
 * unsupported configurations rejected"). Pure function: callers (the seed
 * script today, any future rule-admin endpoint later) decide what to do
 * with a non-empty result, typically "refuse to save".
 *
 * The concrete bug this catches: before this check existed, a CASHBACK
 * rule could reference a POINTS-unit capGroup (or vice versa) and
 * capUsed() would silently sum the wrong (always-zero, for that rule)
 * field, so the cap would never trigger. That is caught here as a shape
 * error, not left to be discovered via a wrong cap in production.
 */
export function validateRewardRuleShape(
  rules: readonly RewardRuleInput[],
  capGroupsById: ReadonlyMap<string, CapGroupInput>,
): RuleShapeProblem[] {
  const problems: RuleShapeProblem[] = [];

  for (const rule of rules) {
    if (rule.kind === 'EXCLUDE') continue; // EXCLUDE rules never earn; none of the EARN-only fields below apply

    if (rule.rewardType === 'POINTS') {
      if (rule.cashbackBps !== 0) {
        problems.push({ ruleId: rule.id, reason: 'rewardType is POINTS but cashbackBps is non-zero (unused field must be inert)' });
      }
      if (rule.afterCapBps !== 0) {
        problems.push({ ruleId: rule.id, reason: 'rewardType is POINTS but afterCapBps is non-zero (afterCapBps is CASHBACK-only)' });
      }
    }

    if (rule.rewardType === 'CASHBACK') {
      if (rule.points !== 0) {
        problems.push({ ruleId: rule.id, reason: 'rewardType is CASHBACK but points is non-zero (unused field must be inert)' });
      }
      if (rule.afterCapPoints !== 0) {
        problems.push({ ruleId: rule.id, reason: 'rewardType is CASHBACK but afterCapPoints is non-zero (afterCapPoints is POINTS-only)' });
      }
      if (rule.cashbackBps < 0 || rule.cashbackBps > 10000) {
        problems.push({ ruleId: rule.id, reason: `cashbackBps (${rule.cashbackBps}) must be between 0 and 10000 (0-100%)` });
      }
      if (rule.afterCapBps !== 0 && !rule.capGroupId) {
        problems.push({ ruleId: rule.id, reason: 'afterCapBps is set but capGroupId is null -- afterCapBps is meaningless without a cap' });
      }
    }

    if (rule.capGroupId) {
      const capGroup = capGroupsById.get(rule.capGroupId);
      if (!capGroup) {
        problems.push({ ruleId: rule.id, reason: `capGroupId "${rule.capGroupId}" does not match any known CapGroup` });
      } else {
        const expectedUnit = rule.rewardType === 'CASHBACK' ? 'PAISE' : 'POINTS';
        if (capGroup.unit !== expectedUnit) {
          problems.push({
            ruleId: rule.id,
            reason: `rewardType is ${rule.rewardType} but its capGroup "${capGroup.id}" has unit ${capGroup.unit} (expected ${expectedUnit}) -- capUsed() would silently sum the wrong field`,
          });
        }
      }
    }
  }

  return problems;
}
