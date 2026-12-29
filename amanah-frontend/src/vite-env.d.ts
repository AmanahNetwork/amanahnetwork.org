/// <reference types="vite/client" />

interface RazorpayOptions {
  key?: string;
  amount?: number;
  currency?: string;
  name?: string;
  description?: string;
  order_id?: string;
  handler?: (response: import('./types/domain').RazorpaySuccessResponse) => void;
  prefill?: { name?: string; email?: string; contact?: string };
  notes?: Record<string, string>;
  theme?: { color?: string };
  modal?: { ondismiss?: () => void };
}

interface Window {
  Razorpay?: new (options: RazorpayOptions) => import('./types/domain').RazorpayInstance;
}
