export type SeedanceVideoOperation = "text-to-video" | "image-to-video" | "video-to-video";
export interface SeedanceVideoReferenceSelectionInput {
  model: "seedance2_5" | "seedance2_5_flash";
  operation?: SeedanceVideoOperation;
  startFrameAssetId?: string;
  referenceImageAssetIds?: string[];
  referenceVideoAssetIds?: string[];
  referenceAudioAssetIds?: string[];
}
export interface SeedanceVideoReferenceSelection {
  readonly referenceImageAssetIds: readonly string[];
  readonly referenceVideoAssetIds: readonly string[];
  readonly referenceAudioAssetIds: readonly string[];
}
export function normalizeSeedanceVideoReferenceSelection(
  input?: SeedanceVideoReferenceSelectionInput
): SeedanceVideoReferenceSelection;
