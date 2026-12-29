interface ValidationResult {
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
  _id?: string;
  email?: string;
  name?: string;
  role?: string;
}

export interface AuthContextValue {
  user: AuthUser | null;
  isAuthenticated: boolean;
  vaultUnlocked: boolean;
  gatePassed: boolean;
  isCheckingSession: boolean;
  markGatePassed: () => void;
  markVaultUnlocked: (unlockedUser?: AuthUser | null) => void;
  markLoggedIn: (loggedInUser: AuthUser | null) => void;
  resetAuth: () => void;
  endSession: () => Promise<void>;
  refreshSession: () => Promise<boolean>;
}

export interface CookiePreferences {
  essential: boolean;
  analytics: boolean;
  functional: boolean;
  marketing: boolean;
}

export interface ApiErrorShape {
  message?: string;
  code?: string;
  response?: {
    status?: number;
    data?: {
      error?: string;
      message?: string;
      status?: string;
      stepUpRequired?: boolean;
      [key: string]: unknown;
    };
  };
}

export interface TransferFormData {
  orgName: string;
  address: string;
  ciaNumber: string;
  email: string;
  accountNumber: string;
  ifscCode: string;
  amount: string;
}

export interface RazorpaySuccessResponse {
  razorpay_order_id: string;
  razorpay_payment_id: string;
  razorpay_signature: string;
}

export interface RazorpayInstance {
  open: () => void;
  on: (
    event: string,
    handler: (response: { error?: { description?: string; code?: string; reason?: string } }) => void
  ) => void;
}
