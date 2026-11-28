export const FLOW_URL = "https://flow.google.com";

export type MediaType = "video" | "image";
export type UpscaleFactor = string;
export type AccountConnectionStatus = "unverified" | "connected" | "needs_reconnect" | "access_unavailable";
export type JobStatus =
  | "created"
  | "configuring"
  | "submitted"
  | "processing"
  | "ready"
  | "upscaling"
  | "downloading"
  | "completed"
  | "failed"
  | "needs_attention"
  | "dry_run";

export interface AccountRecord {
  id: string;
  label: string;
  createdAt: string;
  lastOpenedAt?: string;
  browserMode?: "managed" | "extension" | "attach_cdp";
  cdpUrl?: string;
  browserExecutablePath?: string;
  headlessAfterLogin?: boolean;
  connectionStatus?: AccountConnectionStatus;
  lastValidatedAt?: string;
  lastValidationError?: string;
}

export interface AccountOptions {
  browserMode?: "managed" | "extension" | "attach_cdp";
  cdpUrl?: string;
  browserExecutablePath?: string;
}

export interface TransferredCookie {
  name: string;
  value: string;
  domain: string;
  path?: string;
  hostOnly?: boolean;
  secure?: boolean;
  httpOnly?: boolean;
  sameSite?: "no_restriction" | "lax" | "strict" | "unspecified";
  expirationDate?: number;
}

export interface TransferredBrowserSession {
  cookies: TransferredCookie[];
  browser?: string;
  profile?: string;
  receivedAt: string;
}

export interface AccountsFile {
  version: 1;
  defaultAccountId?: string;
  accounts: AccountRecord[];
}

export interface MediaProbe {
  format?: string;
  durationSeconds?: number;
  width?: number;
  height?: number;
  codec?: string;
  sizeBytes: number;
  sha256: string;
  ffprobeAvailable: boolean;
}

export interface MediaAssetIdentity {
  keys: string[];
}

export interface FlowJob {
  id: string;
  accountId: string;
  mediaType: MediaType;
  status: JobStatus;
  prompt: string;
  flowProject?: string;
  flowProjectUrl?: string;
  model?: string;
  aspectRatio?: string;
  durationSeconds?: number;
  outputs: number;
  upscale: UpscaleFactor;
  availableUpscales?: string[];
  chosenUpscale?: string;
  upscaleSubmitted?: boolean;
  upscaleBaselineMediaKeys?: string[];
  outputDirectory: string;
  downloadRequested?: boolean;
  fileName?: string;
  downloadedFiles?: string[];
  mediaProbe?: MediaProbe[];
  error?: string;
  diagnosticScreenshot?: string;
  creditConfirmationMode?: "auto_approve";
  /** What Flow's settings actually showed as selected right before the prompt was sent. */
  effectiveModel?: string;
  effectiveModelId?: string;
  effectiveAspectRatio?: string;
  effectiveOutputs?: number;
  /** Flow's agent UI has no duration control: the length is requested in the prompt. */
  durationSource?: "prompt_instruction" | "model_default";
  referenceFiles?: string[];
  creditsBefore?: number;
  creditsAfter?: number;
  creditsSpent?: number;
  /** Outputs Flow produced beyond what was requested (should never happen; reported, not hidden). */
  extraOutputsDetected?: number;
  baselineChatCards?: number;
  warnings?: string[];
  /** Selectors that only matched through a fallback strategy during this job. */
  selectorFallbacks?: string[];
  diagnosticBundle?: string;
  baselineMediaCount?: number;
  baselineMediaKeys?: string[];
  generatedAssets?: MediaAssetIdentity[];
  createdAt: string;
  updatedAt: string;
}

export interface GenerationRequest {
  accountId: string;
  mediaType: MediaType;
  prompt: string;
  flowProject?: string;
  model?: string;
  aspectRatio?: string;
  durationSeconds?: number;
  outputs: number;
  referenceFiles: string[];
  upscale: UpscaleFactor;
  outputDirectory: string;
  fileName?: string;
  download: boolean;
  timeoutSeconds: number;
  /** How the agent should use referenceFiles in a video: first frame (image-to-video) or ingredient. */
  referenceMode?: "auto" | "first_frame" | "ingredient";
  /** Credit guard: outputs > 1 is rejected unless the caller states the user asked for it. */
  allowMultipleOutputs?: boolean;
  /** Configure, attach and type everything, then stop before Start generation (no credits spent). */
  dryRun?: boolean;
}

export interface UiCapabilities {
  url: string;
  signedIn: boolean;
  workspaceAvailable: boolean;
  pageKind: "workspace" | "signed_out" | "landing_or_unavailable";
  agentInstruction: string;
  language?: string;
  models?: {
    image: Array<{ id: string; label: string; selected: boolean; note?: string }>;
    video: Array<{ id: string; label: string; selected: boolean; note?: string }>;
  };
  aspectRatiosByMedia?: { image: string[]; video: string[] };
  outputCountsByMedia?: { image: number[]; video: number[] };
  visibleModels: string[];
  visibleAspectRatios: string[];
  visibleDurations: number[];
  /** "prompt": Flow exposes no duration control; durationSeconds is sent to the agent as an instruction. */
  durationControl?: "ui" | "prompt";
  durationHintsByModel?: Record<string, number[]>;
  creditBalance?: number;
  selectorFallbacks?: string[];
  availableUpscales: string[];
  unavailableUpscales?: string[];
  upscaleOptions?: UpscaleOption[];
  pageTextExcerpt: string;
  screenshot?: string;
}

export interface UpscaleOption {
  id: string;
  label: string;
  available: boolean;
  kind: "preview" | "original" | "upscale" | "unknown";
}

export type DoctorStatus = "pass" | "fallback" | "fail" | "skip";

export interface DoctorCheck {
  key: string;
  stage: string;
  purpose: string;
  status: DoctorStatus;
  /** Strategy that matched, or the reason for a skip/failure. */
  detail: string;
  diagnosticBundle?: string;
}

export interface DoctorReport {
  ok: boolean;
  mcpVersion: string;
  accountId: string;
  url: string;
  language: string;
  checkedAt: string;
  summary: { pass: number; fallback: number; fail: number; skip: number };
  creditBalance?: number;
  videoModels?: string[];
  dialogsDismissed: string[];
  otherServerInstances?: number[];
  checks: DoctorCheck[];
  table: string;
}
