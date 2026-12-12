export type VideoWorkflowOperationOption = { id: string; label: string };
export function getVideoWorkflowOperationOptions(provider: string, model: string): VideoWorkflowOperationOption[];
export function validateRunwayRouterVideoSourceInput(input: {
  sourceVideoAssetId?: string;
  rightsConfirmed?: boolean;
  startFrameAssetId?: string;
  endFrameAssetId?: string;
  referenceImageAssetIds?: string[];
  keyframeIndexes?: unknown[];
}): string;

export function validateHappyWanReferenceSelection(input: {
  operation?: string;
  mode?: "reference" | "edit" | "extend";
  sourceVideoAssetId?: string;
  firstFrameAssetId?: string;
  referenceAssetIds?: string[];
  referenceVideoAssetIds?: string[];
  referenceAudioAssetIds?: string[];
}): {
  readonly sourceVideoAssetId: string;
  readonly firstFrameAssetId: string;
  readonly referenceAssetIds: readonly string[];
  readonly referenceVideoAssetIds: readonly string[];
  readonly referenceAudioAssetIds: readonly string[];
};
