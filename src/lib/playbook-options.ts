import type { Purpose } from "./playbook";

/** A kind of message a lead can get now (serializable: built on the server, shown by MessagePanel). */
export interface PurposeOptionData {
  purpose: Purpose;
  canText: boolean;
  canEmail: boolean;
  note: string | null;
  sms: { label: string; body: string }[];
  email: { label: string; subject: string; body: string }[];
  initialIndex?: number;
}
