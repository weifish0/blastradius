/** Shared domain types (type-only imports from the backend; erased at build time). */
export type {
  Assessment,
  AssessmentHistoryPoint,
  BlastGraph,
  Evidence,
  FreezeWindow,
  GraphEdge,
  GraphNode,
  McpAuditEntry,
  NodeKind,
  PillarScore,
  Product,
  Severity,
  SourceStatus,
  Verdict,
  Waiver,
  AdrRule,
} from '../../../../src/domain/types';
export type { WaiverValidity } from '../../../../src/domain/waiver';
export type { RegistryEntry, BriefRecord, DemoArtifact } from '../../../../src/persistence/store';
export type { DemoState } from '../../../../src/services/demoSeeder';
export type { ReadinessBoard } from '../../../../src/services/readinessBoard';
export type { BriefResult } from '../../../../src/services/briefService';
export type { ToolResponse } from '../../../../src/services/mcpTools';
export type { CleanupReport } from '../../../../src/services/demoSeeder';

import type { Waiver } from '../../../../src/domain/types';
import type { WaiverValidity } from '../../../../src/domain/waiver';
export type WaiverView = Waiver & { validity: WaiverValidity };
export interface ChainStatus {
  ok: boolean;
  brokenAt?: string;
  length: number;
  head: string;
}
