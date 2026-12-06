export type SeedanceFlashReferenceSelection = Readonly<{
  referenceImageAssetIds: readonly string[];
  referenceVideoAssetIds: readonly string[];
  referenceAudioAssetIds: readonly string[];
}>;

export function normalizeSeedanceFlashReferenceSelection(input?: {
  operation?: string;
  startFrameAssetId?: string;
  referenceImageAssetIds?: string[];
  referenceVideoAssetIds?: string[];
  referenceAudioAssetIds?: string[];
}): SeedanceFlashReferenceSelection;

export function normalizeSeedanceReferenceSelection(input?: {
  model?: "seedance2_5" | "seedance2_5_flash";
  operation?: string;
  sourceVideoAssetId?: string;
  startFrameAssetId?: string;
  referenceImageAssetIds?: string[];
  referenceVideoAssetIds?: string[];
  referenceAudioAssetIds?: string[];
}): SeedanceFlashReferenceSelection;
