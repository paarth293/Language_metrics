"use client";

import React from "react";
import { AlertCircle, CheckCircle2, Clock, Landmark, Lock, ShieldAlert, Smartphone } from "lucide-react";
import { Card, CardContent, CardHeader } from "@/components/ui/Card";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { Skeleton } from "@/components/ui/Skeleton";
import { useJsonResource } from "@repo/ui/useResource";
import { fetchWithRefresh } from "@/lib/fetch-with-refresh";

type Status = "NOT_SUBMITTED" | "PENDING_VERIFICATION" | "VERIFIED" | "REJECTED";
type Method = "BANK_TRANSFER" | "UPI";

export interface PaymentDetails {
  status: Status;
  preferredMethod: Method | null;
  accountHolderName: string | null;
  bankName: string | null;
  ifsc: string | null;
  accountNumberMasked: string | null;
  upiIdMasked: string | null;
  rejectionReason: string | null;
  verifiedAt: string | null;
  submittedAt: string | null;
}

const BANNER: Record<Status, { tone: "pending" | "info" | "success" | "danger"; icon: typeof Clock; title: string; body: string }> = {
  NOT_SUBMITTED: {
    tone: "info",
    icon: Landmark,
    title: "Add your payment details",
    body: "Add the bank account or UPI ID where you want to receive your earnings. Our team verifies it before the first payout.",
  },
  PENDING_VERIFICATION: {
    tone: "pending",
    icon: Clock,
    title: "Awaiting verification",
    body: "Our team is checking your details. You will get an email when they are verified. Payouts start once they are.",
  },
  VERIFIED: {
    tone: "success",
    icon: CheckCircle2,
    title: "Verified",
    body: "Your payment details are verified. Payouts are sent here.",
  },
  REJECTED: {
    tone: "danger",
    icon: ShieldAlert,
    title: "Please correct your details",
    body: "We could not verify these details. Update them below and we will check them again.",
  },
};

const FIELD_HELP = "mt-1 text-[12px] text-text-muted";
const ERR = "mt-1 text-[12px] font-medium text-alert";

function Field({ id, label, error, help, children }: { id: string; label: string; error?: string; help?: string; children: React.ReactNode }) {
  return (
    <div>
      <label htmlFor={id} className="mb-1.5 block text-[13px] font-semibold text-text">{label}</label>
      {children}
      {error ? <p id={`${id}-err`} role="alert" className={ERR}>{error}</p> : help ? <p className={FIELD_HELP}>{help}</p> : null}
    </div>
  );
}

/**
 * The teacher's bank/UPI details. Saved details are shown masked and cannot be
 * read back in full. Changing them sends them for re-verification and pauses
 * new payouts until that is done; earlier payouts are unaffected. This form
 * never asks for a PIN, OTP or password.
 */
export function PaymentDetailsPanel() {
  const resource = useJsonResource<{ details: PaymentDetails }>("/api/teachers/payment-details", { staleMs: 15_000 });
  const details = resource.data?.details;

  const [editing, setEditing] = React.useState(false);
  const [method, setMethod] = React.useState<Method>("BANK_TRANSFER");
  const [holder, setHolder] = React.useState("");
  const [bankName, setBankName] = React.useState("");
  const [account, setAccount] = React.useState("");
  const [confirm, setConfirm] = React.useState("");
  const [ifsc, setIfsc] = React.useState("");
  const [upi, setUpi] = React.useState("");
  const [errors, setErrors] = React.useState<Record<string, string>>({});
  const [formError, setFormError] = React.useState<string | null>(null);
  const [saving, setSaving] = React.useState(false);
  const [saved, setSaved] = React.useState<string | null>(null);

  if (resource.isLoading) {
    return (
      <div className="space-y-4" aria-busy="true" aria-label="Loading payment details">
        <Skeleton className="h-24 w-full" />
        <Skeleton className="h-64 w-full" />
      </div>
    );
  }
  if (!details) {
    return (
      <Card>
        <CardContent className="flex flex-col items-center py-12 text-center">
          <AlertCircle className="mb-3 h-8 w-8 text-alert" aria-hidden="true" />
          <p className="text-[15px] font-semibold text-text">We couldn&apos;t load your payment details</p>
          <p className="mb-5 mt-1 text-[13px] text-text-muted">Check your connection and try again.</p>
          <Button variant="outline" onClick={() => void resource.refetch()}>Try again</Button>
        </CardContent>
      </Card>
    );
  }

  const banner = BANNER[details.status];
  const has = details.status !== "NOT_SUBMITTED";
  const showForm = !has || editing;

  function startEditing() {
    setMethod(details?.preferredMethod ?? "BANK_TRANSFER");
    setHolder("");
    setBankName("");
    setAccount("");
    setConfirm("");
    setIfsc("");
    setUpi("");
    setErrors({});
    setFormError(null);
    setSaved(null);
    setEditing(true);
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (saving) return;
    setSaving(true);
    setErrors({});
    setFormError(null);
    setSaved(null);
    const body =
      method === "BANK_TRANSFER"
        ? { preferredMethod: method, bank: { accountHolderName: holder, bankName, accountNumber: account, confirmAccountNumber: confirm, ifsc } }
        : { preferredMethod: method, upi: { upiId: upi } };
    try {
      const res = await fetchWithRefresh("/api/teachers/payment-details", {
        method: "PUT",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const data = (await res.json().catch(() => ({}))) as { message?: string; errors?: Record<string, string>; changed?: boolean };
      if (!res.ok) {
        if (data.errors) setErrors(data.errors);
        setFormError(data.errors?._form ?? data.message ?? "We could not save your details. Please try again.");
        return;
      }
      // The account number and confirmation are cleared the moment they are saved.
      setAccount("");
      setConfirm("");
      setEditing(false);
      setSaved(data.changed === false ? "Nothing changed, so your verification is unaffected." : "Saved. Our team will verify your details and email you.");
      await resource.refetch();
    } catch {
      setFormError("We could not reach the server. Check your connection and try again.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex items-start gap-3 rounded-lg border p-4" data-tone={banner.tone} style={{ background: `var(--status-${banner.tone}-bg)`, borderColor: `var(--status-${banner.tone}-edge)`, color: `var(--status-${banner.tone}-fg)` }} role="status">
        <banner.icon className="mt-0.5 h-5 w-5 shrink-0" aria-hidden="true" />
        <div className="min-w-0">
          <p className="text-[14px] font-bold">{banner.title}</p>
          <p className="mt-0.5 text-[13px]">{banner.body}</p>
          {details.status === "REJECTED" && details.rejectionReason ? <p className="mt-2 text-[13px] font-semibold">Reason: {details.rejectionReason}</p> : null}
        </div>
      </div>
      {saved ? <p role="status" className="text-[13px] font-medium text-[var(--status-success-fg)]">{saved}</p> : null}

      {has ? (
        <Card>
          <CardHeader className="flex flex-row items-center justify-between gap-3 border-b border-border pb-4">
            <h2 className="flex items-center gap-2 text-[18px] font-bold leading-none text-text">
              {details.preferredMethod === "UPI" ? <Smartphone className="h-5 w-5 text-brand" aria-hidden="true" /> : <Landmark className="h-5 w-5 text-brand" aria-hidden="true" />}
              {details.preferredMethod === "UPI" ? "UPI" : "Bank account"}
            </h2>
            {!editing ? <Button variant="outline" size="sm" onClick={startEditing}>Update details</Button> : null}
          </CardHeader>
          <CardContent className="p-5">
            <dl className="grid grid-cols-1 gap-x-8 gap-y-3 text-[14px] sm:grid-cols-2">
              {details.preferredMethod === "BANK_TRANSFER" ? (
                <>
                  <div><dt className="text-[12px] text-text-muted">Account holder</dt><dd className="font-semibold text-text">{details.accountHolderName}</dd></div>
                  <div><dt className="text-[12px] text-text-muted">Bank</dt><dd className="font-semibold text-text">{details.bankName}</dd></div>
                  <div><dt className="text-[12px] text-text-muted">Account number</dt><dd className="lm-figure font-semibold text-text">{details.accountNumberMasked}</dd></div>
                  <div><dt className="text-[12px] text-text-muted">IFSC</dt><dd className="lm-figure font-semibold text-text">{details.ifsc}</dd></div>
                </>
              ) : (
                <div><dt className="text-[12px] text-text-muted">UPI ID</dt><dd className="lm-figure font-semibold text-text">{details.upiIdMasked}</dd></div>
              )}
            </dl>
            <p className="mt-4 flex items-center gap-1.5 text-[12px] text-text-muted"><Lock className="h-3.5 w-3.5" aria-hidden="true" /> Stored encrypted. Only the last digits are shown here.</p>
            {details.status === "VERIFIED" && editing ? (
              <p className="mt-3 text-[12px] font-medium text-[var(--status-warning-fg)]">Saving changes sends your details for verification again, and new payouts wait until they are verified.</p>
            ) : null}
          </CardContent>
        </Card>
      ) : null}

      {showForm ? (
        <Card>
          <CardHeader className="border-b border-border pb-4">
            <h2 className="text-[18px] font-bold leading-none text-text">{has ? "Update payment details" : "Payment details"}</h2>
          </CardHeader>
          <CardContent className="p-5">
            <form onSubmit={submit} noValidate className="space-y-5" aria-describedby={formError ? "pd-form-err" : undefined}>
              <fieldset>
                <legend className="mb-2 text-[13px] font-semibold text-text">Where should we send your earnings?</legend>
                <div className="grid grid-cols-2 gap-2" role="radiogroup">
                  {([
                    ["BANK_TRANSFER", "Bank transfer", Landmark],
                    ["UPI", "UPI", Smartphone],
                  ] as const).map(([value, label, Icon]) => (
                    <label key={value} className={`flex min-h-11 cursor-pointer items-center justify-center gap-2 rounded-md border px-3 text-[14px] font-semibold transition-colors focus-within:ring-2 focus-within:ring-brand/40 ${method === value ? "border-brand bg-brand/10 text-brand" : "border-border text-text-muted hover:bg-surface-inset"}`}>
                      <input type="radio" name="method" value={value} checked={method === value} onChange={() => setMethod(value)} className="sr-only" />
                      <Icon className="h-4 w-4" aria-hidden="true" /> {label}
                    </label>
                  ))}
                </div>
                {errors.preferredMethod ? <p role="alert" className={ERR}>{errors.preferredMethod}</p> : null}
              </fieldset>

              {method === "BANK_TRANSFER" ? (
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <Field id="pd-holder" label="Account holder name" error={errors["bank.accountHolderName"]} help="As it appears at your bank.">
                    <Input id="pd-holder" value={holder} onChange={(e) => setHolder(e.target.value)} autoComplete="name" error={Boolean(errors["bank.accountHolderName"])} aria-describedby={errors["bank.accountHolderName"] ? "pd-holder-err" : undefined} required />
                  </Field>
                  <Field id="pd-bank" label="Bank name" error={errors["bank.bankName"]}>
                    <Input id="pd-bank" value={bankName} onChange={(e) => setBankName(e.target.value)} error={Boolean(errors["bank.bankName"])} aria-describedby={errors["bank.bankName"] ? "pd-bank-err" : undefined} required />
                  </Field>
                  <Field id="pd-account" label="Account number" error={errors["bank.accountNumber"]} help="9 to 18 digits.">
                    <Input id="pd-account" inputMode="numeric" autoComplete="off" value={account} onChange={(e) => setAccount(e.target.value.replace(/[^\d\s]/g, ""))} error={Boolean(errors["bank.accountNumber"])} aria-describedby={errors["bank.accountNumber"] ? "pd-account-err" : undefined} required />
                  </Field>
                  <Field id="pd-confirm" label="Confirm account number" error={errors["bank.confirmAccountNumber"]}>
                    <Input id="pd-confirm" inputMode="numeric" autoComplete="off" value={confirm} onChange={(e) => setConfirm(e.target.value.replace(/[^\d\s]/g, ""))} onPaste={(e) => e.preventDefault()} error={Boolean(errors["bank.confirmAccountNumber"])} aria-describedby={errors["bank.confirmAccountNumber"] ? "pd-confirm-err" : undefined} required />
                  </Field>
                  <div className="sm:col-span-2">
                    <Field id="pd-ifsc" label="IFSC code" error={errors["bank.ifsc"]} help="For example HDFC0001234.">
                      <Input id="pd-ifsc" value={ifsc} onChange={(e) => setIfsc(e.target.value.toUpperCase())} maxLength={11} autoComplete="off" spellCheck={false} className="uppercase sm:max-w-[240px]" error={Boolean(errors["bank.ifsc"])} aria-describedby={errors["bank.ifsc"] ? "pd-ifsc-err" : undefined} required />
                    </Field>
                  </div>
                </div>
              ) : (
                <Field id="pd-upi" label="UPI ID" error={errors["upi.upiId"]} help="For example name@okhdfcbank.">
                  <Input id="pd-upi" value={upi} onChange={(e) => setUpi(e.target.value)} autoComplete="off" spellCheck={false} className="sm:max-w-[360px]" error={Boolean(errors["upi.upiId"])} aria-describedby={errors["upi.upiId"] ? "pd-upi-err" : undefined} required />
                </Field>
              )}

              <p className="flex items-start gap-2 rounded-md bg-surface-inset p-3 text-[12px] text-text-muted">
                <Lock className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                We never ask for your PIN, OTP or password, and no one from Language Metrics will. Your details are stored encrypted and shown masked. A valid format does not prove ownership; our team verifies the account before paying.
              </p>

              {formError ? <p id="pd-form-err" role="alert" className="rounded-md border border-[var(--status-danger-edge)] bg-[var(--status-danger-bg)] p-3 text-[13px] font-medium text-[var(--status-danger-fg)]">{formError}</p> : null}

              <div className="flex flex-wrap justify-end gap-2">
                {has ? <Button type="button" variant="outline" onClick={() => setEditing(false)} disabled={saving}>Cancel</Button> : null}
                <Button type="submit" variant="primary" disabled={saving}>{saving ? "Saving…" : has ? "Save and re-verify" : "Save details"}</Button>
              </div>
            </form>
          </CardContent>
        </Card>
      ) : null}
    </div>
  );
}
