export {
  FINDING_STAGES,
  findingIdSchema,
  findingStageSchema,
  findingVerdictSchema,
  formatFindingId,
  isAllowedTransition,
  parseFindingId,
  prefixSchema,
  type FindingStage,
} from "@/shared/findings";

// 28-day measurement window + 3-day Search Console lag.
const REMEASURE_DELAY_DAYS = 31;

/** Versions the rules that turn free reads into a measurement. A re-measure
 *  only compares against a baseline carrying the same version, so change what
 *  a measurement collects or computes and this must move. */
export const RULES_VERSION = "1";

export function remeasureDueAt(liveAt: string) {
  return new Date(
    new Date(liveAt).getTime() + REMEASURE_DELAY_DAYS * 86_400_000,
  ).toISOString();
}
