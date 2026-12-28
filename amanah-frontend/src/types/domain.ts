export interface ValidationResult {
  valid: boolean;
  error?: string;
}

export interface EmailValidationResult extends ValidationResult {
  email: string;
}

export interface PhoneValidationResult extends ValidationResult {
  phone: string;
}

export interface AuthUser {
  id?: string;
  name?: string;
  email?: string;
  role: 'ADMIN' | 'AGENT';
}

export interface LedgerEntry {
  _id?: string;
  timestamp: string;
  actionType: 'RECEIVED' | 'SPENT';
  target: string;
  amount: number;
  amountMinor?: number | null;
  transactionId: string;
}

export interface AnalyticsSummary {
  totalDonated: number;
  totalSpent: number;
  balance: number;
}
