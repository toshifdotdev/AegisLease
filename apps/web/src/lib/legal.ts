import { REFUND_GUARANTEE_DAYS } from "@aegislease/shared";

/**
 * The business behind AegisLease, in one place. Every legal page, the footer, the
 * contact page and security.txt read these. When the business is incorporated, change
 * the entity here and the effective date, and nothing else.
 */
export const LEGAL = {
  /** The person who owns the business. A sole proprietorship has no separate legal entity. */
  ownerName: "Mohd Toshif",
  tradeName: "AegisLease",
  /** How the contracting party is named in the terms. */
  entity: "Mohd Toshif, sole proprietor, trading as AegisLease",
  /** Registered under Udyam (MSME), India. */
  registration: "a sole proprietorship registered in India",
  address: "House No. 89, Makka Wala, Rajpur Road, near DIT, Bhagwantpur, Dehradun, Uttarakhand 248009, India",
  /** India's Consumer Protection (E-Commerce) Rules, 2020 ask for a customer-care phone number. */
  phone: "+91 89797 37466",
  domain: "aegislease.com",
  supportEmail: "support@aegislease.com",
  securityEmail: "security@aegislease.com",
  billingEmail: "billing@aegislease.com",
  governingLaw: "the laws of India",
  courts: "the courts at Dehradun, Uttarakhand, India",
  /** Where the application and its databases run. */
  hostingRegion: "the European Union (AWS Frankfurt, eu-central-1)",
  effectiveDate: "December 10, 2026",
  refundDays: REFUND_GUARANTEE_DAYS,
  /** Dodo refuses refunds after this many days from the payment. */
  refundLimitDays: 30,
} as const;

export const mailto = (address: string) => `mailto:${address}`;
