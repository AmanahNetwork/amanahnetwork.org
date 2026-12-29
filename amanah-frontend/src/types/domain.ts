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
