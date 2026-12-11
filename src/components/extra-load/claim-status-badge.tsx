import { AlertTriangle, Ban, CheckCircle2, Clock3, CreditCard, RotateCcw, XCircle } from "lucide-react";
import {
  BATCH_STATUS_LABELS,
  CLAIM_STATUS_LABELS,
  type BatchStatus,
  type ClaimStatus,
} from "@/lib/extra-load-claims";

const CLAIM_STYLE: Record<ClaimStatus, { cls: string; icon: typeof CheckCircle2 }> = {
  submitted: { cls: "border-[var(--color-gold)]/45 bg-gold-tint text-gold-text", icon: Clock3 },
  approved: { cls: "border-[var(--color-pine)]/35 bg-pine-tint text-[var(--color-pine)]", icon: CheckCircle2 },
  in_payment: { cls: "border-[var(--color-gold)]/45 bg-gold-tint text-gold-text", icon: CreditCard },
  paid: { cls: "border-[var(--color-pine)]/40 bg-pine-tint text-[var(--color-pine)]", icon: CheckCircle2 },
  rejected: { cls: "border-[var(--color-clay)]/40 bg-clay-tint text-[var(--color-clay)]", icon: XCircle },
  withdrawn: { cls: "border-[var(--color-line)] bg-wash text-ink-2", icon: RotateCcw },
  revoked: { cls: "border-[var(--color-clay)]/40 bg-clay-tint text-[var(--color-clay)]", icon: AlertTriangle },
  closed: { cls: "border-[var(--color-line)] bg-wash text-ink-2", icon: Ban },
};

export function ClaimStatusBadge({ status, claimNumber }: { status: ClaimStatus; claimNumber?: number }) {
  const { cls, icon: Icon } = CLAIM_STYLE[status];
  return (
    <span className={`inline-flex items-center gap-1 rounded-[10px] border px-2 py-0.5 text-[11.5px] font-semibold leading-[17px] ${cls}`}>
      <Icon size={12} strokeWidth={2.1} aria-hidden="true" className="shrink-0" />
      <span>{claimNumber != null ? `Claim #${claimNumber} · ` : ""}{CLAIM_STATUS_LABELS[status]}</span>
    </span>
  );
}

const BATCH_STYLE: Record<BatchStatus, { cls: string; icon: typeof CheckCircle2 }> = {
  prepared: { cls: "border-[var(--color-gold)]/45 bg-gold-tint text-gold-text", icon: Clock3 },
  paid: { cls: "border-[var(--color-pine)]/40 bg-pine-tint text-[var(--color-pine)]", icon: CheckCircle2 },
  cancelled: { cls: "border-[var(--color-clay)]/40 bg-clay-tint text-[var(--color-clay)]", icon: XCircle },
};

export function BatchStatusBadge({ status }: { status: BatchStatus }) {
  const { cls, icon: Icon } = BATCH_STYLE[status];
  return (
    <span className={`inline-flex items-center gap-1 rounded-[10px] border px-2 py-0.5 text-[11.5px] font-semibold leading-[17px] ${cls}`}>
      <Icon size={12} strokeWidth={2.1} aria-hidden="true" className="shrink-0" />
      <span>{BATCH_STATUS_LABELS[status]}</span>
    </span>
  );
}
