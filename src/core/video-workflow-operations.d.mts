export type VideoWorkflowOperationOption = { id: string; label: string };
export type RunwayRouterAudioMode = "provider_default" | "reference";
export function getVideoWorkflowOperationOptions(provider: string, model: string): VideoWorkflowOperationOption[];
export function validateRunwayRouterAudioReferenceInput(input?: {
  referenceAudioAssetIds?: string[];
  audioMode?: RunwayRouterAudioMode;
}): { audioMode: RunwayRouterAudioMode; referenceAudioAssetIds: string[] };
export function validateRunwayRouterImageSourceInput(input: {
  startFrameAssetId?: string;
  rightsConfirmed?: boolean;
  referenceImageAssetIds?: string[];
  referenceAudioAssetIds?: string[];
  audioMode?: RunwayRouterAudioMode;
}): {
  startFrameAssetId: string;
  referenceImageAssetIds: string[];
  referenceAudioAssetIds: string[];
  audioMode: RunwayRouterAudioMode;
};
export function validateRunwayRouterVideoSourceInput(input: {
  sourceVideoAssetId?: string;
  rightsConfirmed?: boolean;
  startFrameAssetId?: string;
  endFrameAssetId?: string;
  referenceImageAssetIds?: string[];
  referenceVideoAssetIds?: string[];
  referenceAudioAssetIds?: string[];
  audioMode?: RunwayRouterAudioMode;
  keyframeIndexes?: unknown[];
}): string;
