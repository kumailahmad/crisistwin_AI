# Image detection evaluation

This folder holds the labelled dataset and the results of `npm run eval:images` (in `frontend/`).
**No dataset is bundled yet and no evaluation has been run.** Accuracy figures for CrisisTwin's
image detection do not exist until someone runs the harness with real API keys on a real dataset.

## Dataset

Put images in `eval/images/` and describe each one in `eval/images/manifest.json`:

```json
[
  {
    "file": "flood/quetta-street-2024.jpg",
    "group": "flood",
    "expected_relevance": "crisis_evidence",
    "expected_category": "flood",
    "source": "https://commons.wikimedia.org/wiki/File:...",
    "license": "CC BY-SA 4.0"
  },
  {
    "file": "non_crisis/selfie-01.jpg",
    "group": "non_crisis",
    "expected_relevance": "not_crisis",
    "expected_category": null,
    "source": "own photo, consent given",
    "license": "internal"
  }
]
```

Rules:

- Use groups `flood`, `fire`, `landslide`, `structural_damage`, `road_damage`, `non_crisis`, `ambiguous`. Aim for at least 20 images per group so rates are not dominated by one image.
- `expected_relevance`: `crisis_evidence`, `not_crisis` (selfies, pets, food, scenery, screenshots) or `uncertain` (genuinely ambiguous images; scored separately).
- `expected_category` uses the values in `frontend/src/lib/server/detection/taxonomy.ts`.
- Record `source` and `license` for every image. Only use images you are allowed to process. Do not use photos of identifiable private individuals without consent. Never use real citizen submissions without consent.
- Have two people label independently and resolve disagreements before running.

## What is measured

| Metric | Meaning |
|---|---|
| accuracy, precision, recall | crisis vs non-crisis decision on images labelled `crisis_evidence` or `not_crisis` |
| false positive / false negative rate | non-crisis photos accepted as crisis evidence / crisis photos missed |
| category accuracy | on crisis photos the model also called crisis, share with the correct category |
| ambiguous flagged uncertain | share of `uncertain` images the model also called `uncertain` |
| failure rate | provider errors, timeouts or invalid output |
| latency p50 / p95 | per call, from the engine |
| expected calibration error | gap between stated confidence and observed correctness (5 bins) |

Run each provider separately to compare them, e.g. `AI_VISION_PROVIDER_ORDER=gemini npm run eval:images -- ../eval/images/manifest.json`.
Results go to `eval/results/` (git-ignored, because items list file paths and model output).
