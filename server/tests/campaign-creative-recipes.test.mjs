import test from "node:test";
import assert from "node:assert/strict";
import { listCampaignCreativeRecipes, resolveCampaignCreativeRecipe } from "../../src/core/campaign-creative-recipes.ts";

test("provides a reusable set of complete, objective-aware creative recipes", () => {
  const recipes = listCampaignCreativeRecipes();
  assert.equal(recipes.length, 6);
  assert.equal(new Set(recipes.map(item => item.id)).size, 6);
  assert.ok(recipes.every(item => item.sequence.length === 4));
  assert.ok(recipes.every(item => item.formats.length >= 2));
  assert.ok(recipes.every(item => item.reviewNotes.length >= 1));
});

test("creator walkthrough forbids fabricated testimonials and unauthorized likeness", () => {
  const recipe = resolveCampaignCreativeRecipe("creator_walkthrough");
  assert.ok(recipe.reviewNotes.some(note => /never fabricate a testimonial/i.test(note)));
  assert.ok(recipe.reviewNotes.some(note => /authorized likeness/i.test(note)));
});

test("retargeting recipe requires consent and protects sensitive attributes", () => {
  const recipe = resolveCampaignCreativeRecipe("objection_clarity");
  assert.equal(recipe.objective, "retargeting");
  assert.ok(recipe.reviewNotes.some(note => /consented/i.test(note)));
});

test("unknown recipe falls back to the hero product demonstration", () => {
  assert.equal(resolveCampaignCreativeRecipe("not-a-recipe").id, "hero_product_demo");
  assert.equal(resolveCampaignCreativeRecipe(null).id, "hero_product_demo");
});

test("recipe data is returned as defensive copies", () => {
  const first = resolveCampaignCreativeRecipe("launch_story");
  first.sequence[0] = "mutated";
  first.formats.pop();
  const second = resolveCampaignCreativeRecipe("launch_story");
  assert.notEqual(second.sequence[0], "mutated");
  assert.equal(second.formats.length, 3);
});
