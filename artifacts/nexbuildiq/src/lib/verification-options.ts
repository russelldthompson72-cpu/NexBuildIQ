import type { VerificationInput } from "@workspace/api-client-react";
export type VerificationKind = VerificationInput["kind"];
export const verificationLabels: Record<VerificationKind, string> = {
  syntax: "JS syntax", "node-tests": "Node tests", "python-syntax": "Python syntax",
  "python-tests": "Python unittest", build: "Project build", "project-tests": "Project test script", "browser-tests": "Playwright browser tests",
  startup: "Actual application startup",
};
export const isSyntaxCheck = (kind: VerificationKind) => kind === "syntax" || kind === "python-syntax";
