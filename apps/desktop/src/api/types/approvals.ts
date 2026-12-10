import type { Instant } from "./common.ts";

export type ActionKind =
  | "post"
  | "send"
  | "merge"
  | "deploy"
  | "create"
  | "other"
  | "payment"
  | "credential"
  | "secret"
  | "account_security"
  | "as_owner"
  | "install_agent"
  | (string & {});

export type ApprovalState = "pending" | "approved" | "rejected" | "used" | "expired" | "withdrawn" | (string & {});
export type DecidedVia = "app" | "slack" | "link" | "webhook" | (string & {});
export type ApprovalDecision = "approve" | "reject";

export interface ApprovalFile {
  name: string;
  size?: number | null;
  sha256: string;
}

export interface Approval {
  id: number;
  agent: string;
  agentName?: string | null;
  kind: ActionKind;
  target: string;
  summary: string;
  text?: string | null;
  files?: ApprovalFile[] | null;
  payloadHash: string;
  approver: string;
  approverName?: string | null;
  approvers?: string[];
  approverNames?: string[];
  waitsOnOwner?: boolean | null;
  amountCents?: number | null;
  amountCurrency?: string | null;
  task?: number | null;
  state: ApprovalState;
  stateReason?: string | null;
  createdAt: Instant;
  expiresAt?: Instant | null;
  decidedAt?: Instant | null;
  decidedBy?: string | null;
  decidedVia?: DecidedVia | null;
  usedAt?: Instant | null;
  usedBy?: string | null;
  imported?: boolean | null;
}

export interface ApprovalsQuery {
  state?: ApprovalState;
  agent?: string;
}

export interface ApprovalsPage {
  approvals: Approval[];
}

export interface ApprovalReply {
  approval: Approval;
}

export interface DecisionRequest {
  decision: ApprovalDecision;
  payloadHash: string;
  reason?: string;
}

export interface ApprovalsEvent {
  id: number;
  status?: string;
  state?: ApprovalState;
  pending?: number;
}
