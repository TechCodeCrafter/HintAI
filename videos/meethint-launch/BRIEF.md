---
workflow: product-launch-video
flow: automation
storyboard: no
message: "The question you didn't prepare for. Then the line you can say."
destination: youtube
aspect: 1920x1080
language: en
audience: "Engineers and founders who get asked hard questions in the room"
length: 14s
angle: "Fast cuts across the real product: home, create, sources, indexing, live cockpit, a cited answer, then silence."
voice: none
style_preset: blue-professional
---

## Intent

A 14 second product cut. Hard cuts, about a second each, with punch-ins. The sequence is the landing line, Home with a cited sample, create a space, add material, indexing, the live cockpit pushed into the open file, a cited answer, silence, then "Cited answers. Or silence." Music is waiting on the track the user will supply. No generated bed.

## Assets

- assets/fonts/geist-latin.woff2 — brand type, the only typeface.
- The answer text is the Northstar sample comment in src/exporter/retry.ts lines 4–6.

## Customizations

- No voice on this cut. The picture is the product.
- Music slot is empty until the user drops the track. Do not generate a bed.

## Notes

- Background is #0b0d12. Violet is #7047FF and only marks the period and the citation.
- No cartoon, no extra icons, no second headline, no fake customer, no invented metric.
- "lets launch" locked automation and skipped the storyboard review.
