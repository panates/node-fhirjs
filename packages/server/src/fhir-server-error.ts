/** An issue of an OperationOutcome */
export interface FhirOutcomeIssue {
  /** How bad the issue is */
  severity: 'fatal' | 'error' | 'warning' | 'information';
  /** An IssueType code: 'not-found', 'conflict', 'invalid', 'not-supported' ... */
  code: string;
  /** A text for people that tells what went wrong */
  diagnostics?: string;
  /** FHIRPath expressions of the elements the issue is about */
  expression?: string[];
}

/**
 * An answer other than success: an HTTP status and the issues of the
 * OperationOutcome the server sends. A store throws one to refuse a request
 * (412 for a stale If-Match).
 */
export class FhirServerError extends Error {
  /** The issues of the OperationOutcome */
  readonly issues: FhirOutcomeIssue[];
  /** Headers of the answer: WWW-Authenticate of a 401 */
  headers?: Record<string, string>;

  /**
   * @param status - The HTTP status of the answer
   * @param message - The error message, and the diagnostics of the issue
   *   made when `issues` is not given
   * @param code - The IssueType code of that issue (default 'processing')
   * @param issues - The issues of the OperationOutcome; when not given or
   *   empty, one error issue is made from `code` and `message`
   */
  constructor(
    /** The HTTP status of the answer */
    readonly status: number,
    message: string,
    code = 'processing',
    issues?: FhirOutcomeIssue[],
  ) {
    super(message);
    this.name = 'FhirServerError';
    this.issues = issues?.length
      ? issues
      : [{ severity: 'error', code, diagnostics: message }];
  }

  /** The OperationOutcome resource */
  outcome(): Record<string, any> {
    return { resourceType: 'OperationOutcome', issue: this.issues };
  }
}
