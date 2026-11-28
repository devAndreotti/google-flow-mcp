export type FlowErrorCode =
  | "validation_error"
  | "account_not_found"
  | "login_required"
  | "flow_access_unavailable"
  | "ui_changed"
  | "unsupported_option"
  | "generation_failed"
  | "generation_timeout"
  | "job_asset_identity_missing"
  | "generated_asset_not_found"
  | "download_failed"
  | "user_action_required"
  | "browser_error"
  | "internal_error";

export class FlowError extends Error {
  constructor(
    public readonly code: FlowErrorCode,
    message: string,
    public readonly suggestions: string[] = [],
  ) {
    super(message);
    this.name = "FlowError";
  }
}

/** Raised when every strategy for a registered UI element failed; carries what was tried and where the evidence is. */
export class UiChangedError extends FlowError {
  constructor(
    message: string,
    public readonly selectorKey: string,
    public readonly attempts: Array<{ how: string; matched: number; visible: number; error?: string }>,
    public readonly diagnosticBundle?: string,
  ) {
    super("ui_changed", message, [
      "Run flow_doctor (or `npm run doctor`) to see every selector that broke, without spending credits.",
      ...(diagnosticBundle ? [`Open the diagnostic bundle (screenshot, HTML, interactive-element list, report.json): ${diagnosticBundle}`] : []),
      "Fix the matching entry in src/selectors.ts; see docs/QUANDO-O-FLOW-MUDAR.md.",
    ]);
    this.name = "UiChangedError";
  }
}

export function errorText(error: unknown): string {
  if (error instanceof FlowError) {
    const suggestions = error.suggestions.length
      ? `\nSuggestions:\n${error.suggestions.map((value) => `- ${value}`).join("\n")}`
      : "";
    return `Error (${error.code}): ${error.message}${suggestions}`;
  }
  if (error instanceof Error) return `Error (internal_error): ${error.message}`;
  return `Error (internal_error): ${String(error)}`;
}
