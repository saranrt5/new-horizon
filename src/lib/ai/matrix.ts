/**
 * Settings > AI models: one matrix of jobs (fit scoring, tailoring, drafts) by region (US roles, international roles).
 * Each cell names a provider (Auto = the fallback chain) and optionally a model from that provider's live list.
 * Stored in app_settings.model_matrix; before it is first saved, the old per-job columns are read so nothing changes.
 */
import { MODELS, US_GEOGRAPHIES, type Geography } from "../domain";
import { AI_PROVIDERS, GEMINI_HYDROGEN, GEMINI_NEON, type AiProvider, type Route } from "../gemini";
import { openaiModel } from "../openai";

export const MATRIX_JOBS = [
  ["score", "Fit scoring", "Batch, 2 AM and after uploads"],
  ["tailor", "Tailoring", "Batch, cited resumes"],
  ["draft", "Drafts", "Follow-ups, thank-you notes, prep briefs"],
] as const;
export type MatrixJob = (typeof MATRIX_JOBS)[number][0];
export const REGIONS = [
  ["us", "US roles"],
  ["intl", "International roles"],
] as const;
export type Region = (typeof REGIONS)[number][0];

export interface Cell {
  provider: AiProvider;
  /** Null: the provider's default. Always null for Auto. */
  model: string | null;
}
export type Matrix = Record<MatrixJob, Record<Region, Cell>>;

const isProvider = (v: unknown): v is AiProvider => AI_PROVIDERS.includes(v as AiProvider);
const text = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : null);

function cellOf(v: unknown): Cell | null {
  const o = v as { provider?: unknown; model?: unknown } | null;
  if (!o || !isProvider(o.provider)) return null;
  return { provider: o.provider, model: o.provider === "auto" ? null : text(o.model) };
}

/** The saved matrix, cell by cell; a cell never saved follows the old columns (job provider, else the default provider, else Auto). */
export function readMatrix(row: Record<string, unknown> | null | undefined): Matrix {
  const saved = (row?.model_matrix ?? null) as Record<string, Record<string, unknown> | undefined> | null;
  const legacy = (job: MatrixJob): AiProvider => {
    const v = row?.[`${job}_provider`] || row?.ai_provider;
    return isProvider(v) ? v : "auto";
  };
  // The old Claude tailoring picks applied when tailoring ran on Claude only.
  const legacyModel = (job: MatrixJob, region: Region) =>
    job === "tailor" && legacy(job) === "claude" ? text(row?.[region === "us" ? "tailor_model_us" : "tailor_model_other"]) : null;
  const out = {} as Matrix;
  for (const [job] of MATRIX_JOBS) {
    out[job] = {} as Record<Region, Cell>;
    for (const [region] of REGIONS) out[job][region] = cellOf(saved?.[job]?.[region]) ?? { provider: legacy(job), model: legacyModel(job, region) };
  }
  return out;
}

/** US geographies are "us"; every other is "intl". A draft with no role is treated as US; a role with no geography as international. */
export const regionOf = (geo: Geography | null | undefined, job: MatrixJob): Region =>
  geo ? (US_GEOGRAPHIES.includes(geo) ? "us" : "intl") : job === "draft" ? "us" : "intl";

/** The model a provider uses when the cell names none. Auto ends at Claude, so its Claude model is the one priced. */
export function defaultModel(job: MatrixJob, region: Region, provider: AiProvider): string {
  if (provider === "gemini") return process.env.GEMINI_PAID_API_KEY ? GEMINI_NEON : GEMINI_HYDROGEN;
  if (provider === "openai") return openaiModel();
  if (job === "score") return MODELS.us;
  if (job === "draft") return MODELS.otherGeos;
  return region === "us" ? MODELS.us : MODELS.otherGeos;
}

/**
 * Where a role goes for a job. `pin` (Tailor again with a chosen provider) replaces the cell's provider; the cell's model
 * is kept only when the provider is the same. `model` is concrete, for the cap check and labels.
 */
export function routeFor(m: Matrix, job: MatrixJob, geo: Geography | null | undefined, pin?: AiProvider): { route: Route; model: string } {
  const region = regionOf(geo, job);
  const cell = m[job][region];
  const provider = pin ?? cell.provider;
  const chosen = provider === cell.provider && cell.model ? cell.model : undefined;
  return { route: chosen ? { provider, model: chosen } : { provider }, model: chosen ?? defaultModel(job, region, provider) };
}

/**
 * Reads the Settings form (`<job>_<region>_provider`, `<job>_<region>_model`). A model must be in that provider's live list,
 * or be the one already saved in that cell (a list that failed to load never drops a saved choice). Empty = default.
 */
export function parseMatrixForm(get: (k: string) => string, lists: Partial<Record<AiProvider, string[]>>, current: Matrix): Matrix {
  const out = {} as Matrix;
  for (const [job, jobLabel] of MATRIX_JOBS) {
    out[job] = {} as Record<Region, Cell>;
    for (const [region, regionLabel] of REGIONS) {
      const provider = get(`${job}_${region}_provider`);
      if (!isProvider(provider)) throw new Error(`Pick a provider for ${jobLabel}, ${regionLabel}`);
      const model = provider === "auto" ? null : text(get(`${job}_${region}_model`));
      const kept = current[job][region];
      if (model && model.length > 100) throw new Error(`That model name is too long (${jobLabel}, ${regionLabel})`);
      if (model && !lists[provider]?.includes(model) && !(kept.provider === provider && kept.model === model))
        throw new Error(`${model} is not on ${provider === "claude" ? "Claude" : provider === "gemini" ? "Gemini" : "OpenAI"}'s model list (${jobLabel}, ${regionLabel})`);
      out[job][region] = { provider, model };
    }
  }
  return out;
}

/** A row of Auto cells: the matrix before anything is saved. */
export const DEFAULT_ROUTES: Record<Region, Cell> = { us: { provider: "auto", model: null }, intl: { provider: "auto", model: null } };
