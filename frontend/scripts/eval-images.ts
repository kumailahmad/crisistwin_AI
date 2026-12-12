/**
 * Image detection evaluation harness. Runs the real vision pipeline (`analyzeImage`) over a
 * labelled dataset and reports measured accuracy, error rates, latency and calibration.
 *
 *   cd frontend
 *   AI_VISION_PROVIDER_ORDER=gemini npm run eval:images -- ../eval/images/manifest.json
 *
 * Dataset format and labelling rules: see eval/README.md. Results are written to
 * eval/results/<timestamp>.json. Nothing is estimated: every number comes from a real call.
 */
import fs from "node:fs";
import path from "node:path";
import { analyzeImage, type DisasterCategory, type ImageAnalysis } from "../src/lib/server/detection";
import { percentile } from "../src/lib/server/intelligence/metrics";

type ExpectedRelevance = "crisis_evidence" | "not_crisis" | "uncertain";

interface ManifestItem {
  file: string;
  group: string;
  expected_relevance: ExpectedRelevance;
  expected_category?: DisasterCategory | null;
  source: string;
  license: string;
}

interface ItemResult {
  file: string;
  group: string;
  expected_relevance: ExpectedRelevance;
  expected_category: DisasterCategory | null;
  predicted_relevance: string | null;
  predicted_category: DisasterCategory | null;
  confidence: number | null;
  provider: string | null;
  model: string | null;
  latency_ms: number | null;
  error: string | null;
}

const MIME: Record<string, "image/jpeg" | "image/png" | "image/webp"> = {
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".png": "image/png",
  ".webp": "image/webp",
};

function ratio(n: number, d: number): number | null {
  return d ? Math.round((n / d) * 1000) / 1000 : null;
}

/** Expected calibration error of the crisis/non-crisis decision over 5 confidence bins. */
function expectedCalibrationError(rows: { confidence: number; correct: boolean }[]): number | null {
  if (!rows.length) return null;
  let ece = 0;
  for (let b = 0; b < 5; b++) {
    const lo = b / 5;
    const hi = (b + 1) / 5;
    const bin = rows.filter((r) => r.confidence >= lo && (b === 4 ? r.confidence <= hi : r.confidence < hi));
    if (!bin.length) continue;
    const acc = bin.filter((r) => r.correct).length / bin.length;
    const conf = bin.reduce((s, r) => s + r.confidence, 0) / bin.length;
    ece += (bin.length / rows.length) * Math.abs(acc - conf);
  }
  return Math.round(ece * 1000) / 1000;
}

async function main(): Promise<void> {
  const manifestPath = path.resolve(process.argv[2] ?? "../eval/images/manifest.json");
  if (!fs.existsSync(manifestPath)) {
    console.error(`Manifest not found: ${manifestPath}. See eval/README.md.`);
    process.exitCode = 1;
    return;
  }
  const baseDir = path.dirname(manifestPath);
  const items = JSON.parse(fs.readFileSync(manifestPath, "utf8")) as ManifestItem[];
  const results: ItemResult[] = [];

  for (const item of items) {
    const ext = path.extname(item.file).toLowerCase();
    const mimeType = MIME[ext];
    const base: Omit<ItemResult, "predicted_relevance" | "predicted_category" | "confidence" | "provider" | "model" | "latency_ms" | "error"> = {
      file: item.file,
      group: item.group,
      expected_relevance: item.expected_relevance,
      expected_category: item.expected_category ?? null,
    };
    if (!mimeType) {
      results.push({ ...base, predicted_relevance: null, predicted_category: null, confidence: null, provider: null, model: null, latency_ms: null, error: `unsupported extension ${ext}` });
      continue;
    }
    try {
      const data = fs.readFileSync(path.join(baseDir, item.file));
      const out: ImageAnalysis = await analyzeImage({ base64: data.toString("base64"), mimeType });
      results.push({
        ...base,
        predicted_relevance: out.relevance,
        predicted_category: out.incident_category,
        confidence: out.confidence,
        provider: out.provider,
        model: out.model,
        latency_ms: out.latency_ms,
        error: null,
      });
      process.stdout.write(".");
    } catch (e) {
      results.push({ ...base, predicted_relevance: null, predicted_category: null, confidence: null, provider: null, model: null, latency_ms: null, error: String(e).slice(0, 300) });
      process.stdout.write("x");
    }
  }
  process.stdout.write("\n");

  const answered = results.filter((r) => r.error === null);
  const labelled = answered.filter((r) => r.expected_relevance !== "uncertain");
  const predictedCrisis = (r: ItemResult) => r.predicted_relevance === "crisis_evidence";
  const actualCrisis = (r: ItemResult) => r.expected_relevance === "crisis_evidence";
  const tp = labelled.filter((r) => actualCrisis(r) && predictedCrisis(r)).length;
  const fp = labelled.filter((r) => !actualCrisis(r) && predictedCrisis(r)).length;
  const fn = labelled.filter((r) => actualCrisis(r) && !predictedCrisis(r)).length;
  const tn = labelled.filter((r) => !actualCrisis(r) && !predictedCrisis(r)).length;
  const categoryScored = labelled.filter((r) => actualCrisis(r) && predictedCrisis(r) && r.expected_category);
  const ambiguous = answered.filter((r) => r.expected_relevance === "uncertain");
  const latencies = answered.map((r) => r.latency_ms ?? 0).sort((a, b) => a - b);

  const report = {
    run_at: new Date().toISOString(),
    manifest: manifestPath,
    providers: Array.from(new Set(answered.map((r) => `${r.provider}/${r.model}`))),
    total_images: results.length,
    failures: results.length - answered.length,
    failure_rate: ratio(results.length - answered.length, results.length),
    crisis_detection: {
      true_positive: tp,
      false_positive: fp,
      false_negative: fn,
      true_negative: tn,
      accuracy: ratio(tp + tn, labelled.length),
      precision: ratio(tp, tp + fp),
      recall: ratio(tp, tp + fn),
      false_positive_rate: ratio(fp, fp + tn),
      false_negative_rate: ratio(fn, fn + tp),
    },
    category_accuracy_on_detected_crises: ratio(
      categoryScored.filter((r) => r.predicted_category === r.expected_category).length,
      categoryScored.length
    ),
    ambiguous_images_flagged_uncertain: ratio(ambiguous.filter((r) => r.predicted_relevance === "uncertain").length, ambiguous.length),
    latency_ms: { p50: percentile(latencies, 0.5), p95: percentile(latencies, 0.95) },
    expected_calibration_error: expectedCalibrationError(
      labelled.map((r) => ({ confidence: r.confidence ?? 0, correct: predictedCrisis(r) === actualCrisis(r) }))
    ),
    per_group: Object.fromEntries(
      Array.from(new Set(results.map((r) => r.group))).map((g) => {
        const rows = results.filter((r) => r.group === g);
        const ok = rows.filter((r) => r.error === null && (r.expected_relevance === "crisis_evidence") === predictedCrisis(r));
        return [g, { images: rows.length, crisis_decision_correct: ok.length }];
      })
    ),
    items: results,
  };

  const outDir = path.resolve(baseDir, "..", "results");
  fs.mkdirSync(outDir, { recursive: true });
  const outFile = path.join(outDir, `${report.run_at.replace(/[:.]/g, "-")}.json`);
  fs.writeFileSync(outFile, JSON.stringify(report, null, 2));
  const { items: _items, ...headline } = report;
  console.log(JSON.stringify(headline, null, 2));
  console.log(`Full results: ${outFile}`);
}

void main();
