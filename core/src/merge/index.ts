export * from './types';
export { mergeOrder, type OrderMergeInput, type OrderMergeResult } from './order';
export { mergeSnapshots } from './snapshot';
export { mergeCellData } from './sheet';
export { lowestCommonAncestors, mergeBaseSnapshot } from './base';
export {
  mergeBranch,
  planMerge,
  type MergeBranchOptions,
  type MergeOutcome,
  type MergePlan,
} from './branch';
export {
  planRevert,
  revertCommit,
  type RevertCommitOptions,
  type RevertOptions,
  type RevertOutcome,
  type RevertPlan,
} from './revert';
