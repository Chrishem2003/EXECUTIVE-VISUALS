# Batch — Saved brand direction in video generation

The Video Studio now offers an explicit **Apply active brand direction** control when the current project has a usable visual brand kit.

- Adds the active brand name, visual style and validated primary/secondary/accent/background colors to the prompt only when the user leaves the control enabled.
- Uses palette colors as guidance for wardrobe, props, set dressing and lighting accents; preserves the original scene request and natural skin tones.
- Explicitly tells the model not to invent logos, slogans, product labels or readable brand text. Exact identity still requires authorized reference assets.
- Keeps voice, legal footer and prohibited-claim fields out of visual generation instructions.
- Displays the active palette in the Video Studio so the user can see which brand guidance will be applied.
- Does not change provider selection, pricing, approval, credit reservation or execution gates.

The feature is prompt composition, not a guarantee of exact visual consistency. Provider/model capability and final output still require review.

Verification: `npm run verify:brand-video-prompt`; included in product batch 06.
