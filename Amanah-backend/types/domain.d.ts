export type UserRole = 'ADMIN' | 'AGENT' | 'SYSTEM' | 'DONOR' | 'ANONYMOUS';

export type LedgerActionType = 'RECEIVED' | 'SPENT';

export type AidRequestStatus =
  | 'PENDING'
  | 'UNDER_REVIEW'
  | 'APPROVED'
  | 'DISBURSED'
  | 'REJECTED';

export type TransferStatus = 'PENDING' | 'INITIATED' | 'SETTLED' | 'FAILED';

export interface DonationRecord {
  _id: string;
  donorEmail: string;
  donorName: string;
  mobileNumber: string;
  amount: number;
  amountMinor?: number | null;
  currency: string;
  projectTitle: string;
  orderId: string;
  paymentId: string;
  status: string;
  createdAt?: string;
}

export interface LedgerEntryRecord {
  _id?: string;
  timestamp: string | Date;
  actionType: LedgerActionType;
  target: string;
  amount: number;
  amountMinor?: number | null;
  transactionId: string;
}

export interface TreasuryReserveRecord {
  _id: string;
  currency: string;
  balance: number;
  balanceMinor?: number | null;
  updatedBy?: string | null;
}

export interface TransferAidRecord {
  _id: string;
  orgName: string;
  amount: number;
  amountMinor?: number | null;
  accountNumber: string;
  accountNumberLast4?: string;
  ifscCode: string;
  idempotencyKey: string;
  status: TransferStatus;
  senderEmail: string;
}

export interface AidRequestRecord {
  _id: string;
  beneficiaryEmail: string;
  projectTitle: string;
  amountRequested: number;
  amountRequestedMinor?: number | null;
  justificationQuery: string;
  status: AidRequestStatus;
}

export interface TransitionResult {
  ok: boolean;
  from?: string;
  to?: string;
  role?: string;
  code?: 'INVALID_WORKFLOW' | 'INVALID_FROM_STATE' | 'INVALID_TO_STATE' | 'DISALLOWED_TRANSITION' | 'FORBIDDEN_ROLE';
  error?: string;
}

export interface PaginationMeta {
  page: number;
  limit: number;
  total: number;
  totalPages: number;
}
