import { estimateCampaignEconomics, type CampaignEconomicsInput, type CampaignEconomicsEstimate } from "./campaign-economics.ts";

export type CampaignSensitivityScenario = {
  id: "conservative" | "base" | "upside";
  label: string;
  assumption: string;
  clickThroughRatePercent: number;
  conversionRatePercent: number;
  economics: CampaignEconomicsEstimate;
};

const SCENARIO_MULTIPLIERS = [
  { id: "conservative", label: "Conservative", ctr: 0.8, conversion: 0.75, assumption: "CTR −20% · conversion rate −25%" },
  { id: "base", label: "Base case", ctr: 1, conversion: 1, assumption: "Your entered assumptions" },
  { id: "upside", label: "Upside", ctr: 1.2, conversion: 1.25, assumption: "CTR +20% · conversion rate +25%" }
] as const;

/**
 * Builds a transparent low/base/high sensitivity view from user-entered campaign
 * assumptions. These are stress-test scenarios, not forecasts or performance claims.
 * Every scenario retains the same budget, media price and operating-cost assumptions.
 */
export function buildCampaignSensitivityScenarios(
  input: CampaignEconomicsInput
): CampaignSensitivityScenario[] {
  // Validate the complete base input before deriving any scenario.
  estimateCampaignEconomics(input);

  return SCENARIO_MULTIPLIERS.map(scenario => {
    const clickThroughRatePercent = Math.min(100, input.clickThroughRatePercent * scenario.ctr);
    const conversionRatePercent = Math.min(100, input.conversionRatePercent * scenario.conversion);
    const scenarioInput: CampaignEconomicsInput = {
      ...input,
      clickThroughRatePercent,
      conversionRatePercent
    };

    return {
      id: scenario.id,
      label: scenario.label,
      assumption: scenario.assumption,
      clickThroughRatePercent,
      conversionRatePercent,
      economics: estimateCampaignEconomics(scenarioInput)
    };
  });
}
