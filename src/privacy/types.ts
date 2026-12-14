export type PrivacyAction = 'keep' | 'remove' | 'pseudonym' | 'replace';

export interface Decision {
  action: PrivacyAction;
  replacement?: string;
}

export interface ManualTerm {
  value: string;
  category: string;
  decision: Decision;
}

export interface ManualSpan {
  sourceId: string;
  start: number;
  end: number;
  category: string;
  decision: Decision;
  /** When editing a previously reviewed range, reject stale selected text. */
  expected?: string;
}

export interface PrivacyPolicy {
  categories?: Record<string, Decision>;
  overrides?: Record<string, Decision>;
  terms?: ManualTerm[];
  spans?: ManualSpan[];
}

export interface Finding {
  id: string;
  sourceId: string;
  start: number;
  end: number;
  category: string;
  value: string;
  origin: 'local' | 'manual';
  manualDecision?: Decision;
}

export interface CatalogEntry {
  id: string;
  label: string;
  definition: string;
  example: string;
  context: string;
  handling: string;
  support: 'local patterns' | 'manual review';
  coverage: string;
}
