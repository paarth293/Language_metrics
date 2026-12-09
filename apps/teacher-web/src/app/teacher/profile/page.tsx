"use client";

import Image from "next/image";

import React, { useEffect, useId, useRef, useState } from "react";
import { Save, Clock, DollarSign, Loader2, AlertCircle, Plus, Trash2, CheckCircle2, FileText, Video, Shield, Edit3, GraduationCap, IdCard, ScrollText, Briefcase } from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { Card, CardContent, CardHeader } from "@/components/ui/Card";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { PageHeader } from "@/components/ui/PageHeader";
import { Skeleton, SkeletonCard } from "@/components/ui/Skeleton";
import { cn } from "@/lib/cn";
import { PLATFORM_COMMISSION_PCT } from "@repo/api-contracts";
import { CURRENCIES, getCurrencyInfo } from "@repo/currency";
import { useJsonResource } from "@repo/ui/useResource";
import { invalidateResource } from "@repo/ui/resource-cache";
import { fetchWithRefresh } from "@/lib/fetch-with-refresh";

const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
// The same constant booking applies server-side, so the preview can't drift.
const COMMISSION_RATE = PLATFORM_COMMISSION_PCT / 100;

/** "04554" → "4554", but "0", "0.5" and "" are left alone. */
const stripLeadingZeros = (value: string) => value.replace(/^0+(?=\d)/, "");
/** A saved rate (minor units) as the text shown in its input; 0 shows the placeholder. */
const rateToText = (minor: number | undefined) => (minor ? String(minor / 100) : "");

const DOC_TYPE_LABELS: Record<string, { label: string; icon: LucideIcon }> = {
  EDUCATION: { label: "Qualification Certificate", icon: GraduationCap },
  ID_PROOF: { label: "ID Proof", icon: IdCard },
  LANGUAGE_CERTIFICATE: { label: "Language Certificate", icon: ScrollText },
  EXPERIENCE_LETTER: { label: "Experience Document", icon: Briefcase },
  OTHER: { label: "Other Document", icon: FileText },
};

const DOC_STATUS_TONES: Record<string, "pending" | "success" | "danger"> = {
  PENDING: "pending",
  APPROVED: "success",
  REJECTED: "danger",
};

const SECTION_ICON_TONES = {
  brand: "bg-brand-subtle text-brand",
  gold: "bg-[var(--status-warning-bg)] text-[var(--status-warning-fg)]",
  success: "bg-[var(--status-success-bg)] text-[var(--status-success-fg)]",
} as const;

/** Card heading: an <h2> (the page title is the <h1>) with a tinted icon tile. */
function SectionTitle({ icon: Icon, tone = "brand", children }: { icon: LucideIcon; tone?: keyof typeof SECTION_ICON_TONES; children: React.ReactNode }) {
  return (
    <h2 className="flex items-center gap-2.5 text-[16px] font-bold leading-none text-text">
      <span className={cn("flex h-8 w-8 shrink-0 items-center justify-center rounded-lg", SECTION_ICON_TONES[tone])}>
        <Icon className="h-4 w-4" aria-hidden="true" />
      </span>
      {children}
    </h2>
  );
}

/** A form control with its label programmatically linked (htmlFor/id), so it has an accessible name. */
function Field({ label, hint, children }: { label: React.ReactNode; hint?: React.ReactNode; children: (id: string) => React.ReactNode }) {
  const id = useId();
  return (
    <div>
      <label htmlFor={id} className="mb-1.5 block text-[12px] font-bold uppercase tracking-[0.06em] text-text-muted">
        {label}
      </label>
      {children(id)}
      {hint}
    </div>
  );
}

type ProfileData = {
  profile: {
    userId: string;
    name: string;
    email: string;
    avatarUrl: string | null;
    bio: string | null;
    language: string | null;
    languages: string[];
    experienceLevel: string;
    status: string;
    demoVideoUrl: string | null;
    rates: Array<{ id: string; type: string; amount: number; currency: string }>;
    availability: Array<{ dayOfWeek: number; startTime: string; endTime: string }>;
    documents: Array<{
      id: string;
      type: string;
      url: string;
      status: string;
      notes: string | null;
      createdAt: string;
    }>;
  };
};

type AvailabilitySlot = {
  dayOfWeek: number;
  startTime: string;
  endTime: string;
};

/** The profile photo, falling back to the initial when the URL is empty or fails to load. */
function HeroAvatar({ src, name }: { src: string; name: string }) {
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  if (!src || failedSrc === src) {
    return <span className="text-3xl font-bold text-cream" aria-hidden="true">{name[0]?.toUpperCase() ?? "?"}</span>;
  }
  return (
    <Image
      unoptimized
      width={96}
      height={96}
      src={src}
      alt={name}
      onError={() => setFailedSrc(src)}
      className="w-full h-full object-cover"
    />
  );
}

export default function TeacherProfileSettings() {
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  // Profile fields
  const [bio, setBio] = useState("");
  const [avatarUrl, setAvatarUrl] = useState("");
  const [demoVideoUrl, setDemoVideoUrl] = useState("");

  // Rates
  // Held as text so typing never fights the field (a numeric state kept the
  // initial "0" and turned a typed 4554 into "04554"); the numbers are derived.
  const [hourlyRateText, setHourlyRateText] = useState("");
  const [courseRateText, setCourseRateText] = useState("");
  const hourlyRate = Number(hourlyRateText) || 0;
  const courseRate = Number(courseRateText) || 0;
  const [currency, setCurrency] = useState("INR");

  // Availability
  const [availability, setAvailability] = useState<AvailabilitySlot[]>([]);

  // Profile metadata (read-only)
  const [profileName, setProfileName] = useState("");
  const [profileStatus, setProfileStatus] = useState("");
  const [, setProfileLanguage] = useState("");
  const [profileLanguages, setProfileLanguages] = useState<string[]>([]);
  const [profileExperience, setProfileExperience] = useState("");
  const [profileEmail, setProfileEmail] = useState("");
  const [documents, setDocuments] = useState<{ id: string; type: string; status: string; url: string; notes?: string | null; createdAt: string }[]>([]);

  // Cached, so coming back to this page paints the form instead of a
  // skeleton. Focus revalidation is off and there is no poll: a background
  // payload landing mid-edit would reseed the fields and discard whatever the
  // teacher had typed.
  const { data: loaded, isLoading, error: loadError, refetch } = useJsonResource<ProfileData>(
    "/api/teachers/profile",
    { staleMs: 60_000, revalidateOnFocus: false }
  );

  // Seeded once per mount, for the same reason.
  const seeded = useRef(false);
  const applyProfile = (data: ProfileData) => {
      const p = data.profile;

      setProfileName(p.name);
      setProfileEmail(p.email);
      setProfileStatus(p.status);
      setProfileLanguage(p.language || "");
      setProfileLanguages(p.languages || []);
      setProfileExperience(p.experienceLevel);
      setBio(p.bio || "");
      setAvatarUrl(p.avatarUrl || "");
      setDemoVideoUrl(p.demoVideoUrl || "");
      setDocuments(p.documents || []);

      const rates = p.rates || [];
      setHourlyRateText(rateToText(rates.find((r) => r.type === "HOURLY")?.amount));
      setCourseRateText(rateToText(rates.find((r) => r.type === "COURSE")?.amount));
      // Both rates share one currency in this UI; fall back to whichever rate has one set.
      setCurrency(rates.find((r) => r.currency)?.currency || "INR");
      setAvailability(p.availability || []);
  };

  useEffect(() => {
    if (!loaded || seeded.current) return;
    seeded.current = true;
    applyProfile(loaded);
  }, [loaded]);

  const handleSaveProfile = async () => {
    setSaving(true);
    setError(null);
    setSuccessMsg(null);
    try {
      const res = await fetchWithRefresh("/api/teachers/profile", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ bio, avatarUrl, demoVideoUrl }),
      });
      if (!res.ok) throw new Error("Failed to save profile");

      // also save settings so there's one save action for user simplicity here
      await fetchWithRefresh("/api/teachers/settings", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({
          hourlyRate: Math.round(hourlyRate * 100),
          courseRate: Math.round(courseRate * 100),
          currency,
          availability,
          timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
        }),
      });

      // Rates, availability and profile completeness feed the dashboard and
      // the public teacher card too, so mark every teacher key stale. Mounted
      // pages revalidate in place and keep showing what they have.
      invalidateResource("/api/teachers/");

      setSuccessMsg("Profile & Settings saved successfully!");
      setTimeout(() => setSuccessMsg(null), 3000);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unknown error");
    } finally {
      setSaving(false);
    }
  };

  const addSlot = (day: number) => {
    setAvailability([...availability, { dayOfWeek: day, startTime: "09:00", endTime: "17:00" }]);
  };

  const updateSlot = (index: number, field: keyof AvailabilitySlot, value: string) => {
    const updated = [...availability];
    updated[index] = { ...updated[index], [field]: value };
    setAvailability(updated);
  };

  const removeSlot = (index: number) => {
    const updated = [...availability];
    updated.splice(index, 1);
    setAvailability(updated);
  };

  const currencySymbol = getCurrencyInfo(currency).symbol;

  // A skeleton only when the profile has never loaded in this session.
  if (isLoading) {
    return (
      <div className="flex w-full flex-col gap-6 pb-16" aria-busy="true" aria-label="Loading profile">
        <div>
          <Skeleton className="h-8 w-60" />
          <Skeleton className="mt-3 h-5 w-80 max-w-full" />
        </div>
        <SkeletonCard className="h-[220px] sm:h-[168px]" />
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
          <div className="space-y-6 lg:col-span-1">
            <SkeletonCard className="h-[330px]" />
            <SkeletonCard className="h-[420px]" />
          </div>
          <SkeletonCard className="h-[760px] lg:col-span-2" />
        </div>
      </div>
    );
  }

  if (!loaded) {
    return (
      <div className="w-full py-16 text-center">
        <AlertCircle className="mx-auto mb-3 h-10 w-10 text-alert" aria-hidden="true" />
        <p className="font-semibold text-text">Unable to load your profile</p>
        <p className="mt-1 text-[13px] text-text-muted">
          {loadError ? "Check your connection and try again." : ""}
        </p>
        <Button variant="primary" className="mt-5" onClick={() => void refetch()}>Try again</Button>
      </div>
    );
  }

  return (
    <div className="flex w-full flex-col gap-6 pb-16">
      <PageHeader
        title="Profile & Settings"
        description="Manage your public profile, rates, and availability"
        actions={
          <Button onClick={handleSaveProfile} disabled={saving} variant="primary" className="gap-2">
            {saving ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <Save className="h-4 w-4" aria-hidden="true" />}
            Save changes
          </Button>
        }
      />

      {/* Messages — announced to screen readers when they appear */}
      {error && (
        <div role="alert" className="flex items-center gap-3 rounded-xl border border-[var(--status-danger-edge)] bg-[var(--status-danger-bg)] p-4 text-[14px] font-medium text-[var(--status-danger-fg)]">
          <AlertCircle className="h-5 w-5 shrink-0" aria-hidden="true" /> {error}
        </div>
      )}
      {successMsg && (
        <div role="status" className="flex items-center gap-3 rounded-xl border border-[var(--status-success-edge)] bg-[var(--status-success-bg)] p-4 text-[14px] font-medium text-[var(--status-success-fg)]">
          <CheckCircle2 className="h-5 w-5 shrink-0" aria-hidden="true" /> {successMsg}
        </div>
      )}

      {/* ── PROFILE SUMMARY ────────────────────────── */}
      <section aria-label="Profile summary" className="rounded-xl border border-gold/30 bg-navy p-5 text-cream shadow-level-2 sm:p-6">
        <div className="flex flex-col gap-5 sm:flex-row sm:items-start sm:gap-6">
          <div className="flex h-24 w-24 shrink-0 items-center justify-center overflow-hidden rounded-xl bg-cream/10 ring-1 ring-cream/30">
            <HeroAvatar src={avatarUrl} name={profileName} />
          </div>

          <dl className="grid flex-1 grid-cols-2 gap-x-6 gap-y-4 md:grid-cols-4">
            <div className="col-span-2 min-w-0">
              <dt className="text-[12px] font-semibold uppercase tracking-[0.1em] text-cream/75">Name</dt>
              <dd className="mt-0.5 truncate text-[18px] font-bold">{profileName}</dd>
            </div>
            <div className="col-span-2 min-w-0">
              <dt className="text-[12px] font-semibold uppercase tracking-[0.1em] text-cream/75">Email</dt>
              <dd className="mt-1 truncate text-[14px] font-medium">{profileEmail}</dd>
            </div>
            <div>
              <dt className="text-[12px] font-semibold uppercase tracking-[0.1em] text-cream/75">Status</dt>
              <dd className="mt-1">
                <span className="lm-status" data-tone={profileStatus === "APPROVED" ? "success" : profileStatus === "REJECTED" ? "danger" : "pending"}>
                  {profileStatus.replace(/_/g, " ").toLowerCase().replace(/^\w/, (c) => c.toUpperCase())}
                </span>
              </dd>
            </div>
            <div>
              <dt className="text-[12px] font-semibold uppercase tracking-[0.1em] text-cream/75">Experience</dt>
              <dd className="mt-1 text-[14px] font-medium">{profileExperience}</dd>
            </div>
            <div className="col-span-2">
              <dt className="text-[12px] font-semibold uppercase tracking-[0.1em] text-cream/75">Languages</dt>
              <dd className="mt-1 flex flex-wrap gap-1.5">
                {profileLanguages.length > 0 ? (
                  profileLanguages.map((l) => (
                    <span key={l} className="rounded-full border border-cream/35 bg-cream/10 px-2.5 py-0.5 text-[12px] font-semibold text-cream">
                      {l}
                    </span>
                  ))
                ) : (
                  <span className="text-[13px] font-medium italic text-cream/75">Not set</span>
                )}
              </dd>
            </div>
          </dl>
        </div>
      </section>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* ── LEFT COLUMN ────────────────────────────── */}
        <div className="lg:col-span-1 space-y-6">
          {/* Bio */}
          <Card>
            <CardHeader className="border-b border-border pb-4">
              <SectionTitle icon={Edit3}>Bio &amp; avatar</SectionTitle>
            </CardHeader>
            <CardContent className="pt-5 space-y-5">
              <Field label="Avatar URL">
                {(id) => (
                  <Input
                    id={id}
                    type="url"
                    placeholder="https://example.com/avatar.jpg"
                    value={avatarUrl}
                    onChange={(e) => setAvatarUrl(e.target.value)}
                  />
                )}
              </Field>
              <Field
                label="About me"
                hint={<p className="mt-1.5 text-right text-[12px] font-medium text-text-muted">{bio.length}/500</p>}
              >
                {(id) => (
                  <textarea
                    id={id}
                    value={bio}
                    onChange={(e) => setBio(e.target.value)}
                    placeholder="Tell students about your teaching style, experience, and what makes you unique..."
                    rows={5}
                    maxLength={500}
                    className="w-full resize-none rounded-lg border border-border-control bg-surface-inset px-4 py-3 text-[14px] text-text transition-colors placeholder:text-text-muted focus-visible:border-brand focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/35"
                  />
                )}
              </Field>
            </CardContent>
          </Card>

          {/* Pricing */}
          <Card>
            <CardHeader className="border-b border-border pb-4">
              <SectionTitle icon={DollarSign} tone="gold">Pricing</SectionTitle>
            </CardHeader>
            <CardContent className="pt-5 space-y-5">
              <Field
                label="Currency"
                hint={<p className="mt-1.5 text-[12px] text-text-muted">Students see this converted to their own currency at the current exchange rate.</p>}
              >
                {(id) => (
                  <select
                    id={id}
                    value={currency}
                    onChange={(e) => setCurrency(e.target.value)}
                    className="h-11 w-full rounded-lg border border-border-control bg-surface-inset px-3.5 text-[14px] text-text transition-colors focus-visible:border-brand focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/35"
                  >
                    {CURRENCIES.map((c) => (
                      <option key={c.code} value={c.code}>
                        {c.symbol} {c.code} — {c.label}
                      </option>
                    ))}
                  </select>
                )}
              </Field>
              <Field
                label={`Hourly rate (${currencySymbol})`}
                hint={
                  <div className="mt-2.5 space-y-2 rounded-lg border border-border bg-surface-inset p-3.5 text-[13px]">
                    <div className="flex justify-between font-medium">
                      <span className="text-text-muted">Platform fee ({COMMISSION_RATE * 100}%):</span>
                      <span className="text-alert">-{currencySymbol}{(hourlyRate * COMMISSION_RATE).toFixed(0)}</span>
                    </div>
                    <div className="flex justify-between border-t border-border pt-2 font-bold text-text">
                      <span>You earn:</span>
                      <span className="text-trust">{currencySymbol}{(hourlyRate * (1 - COMMISSION_RATE)).toFixed(0)}/hr</span>
                    </div>
                  </div>
                }
              >
                {(id) => (
                  <Input
                    id={id}
                    type="number"
                    min={0}
                    placeholder="0"
                    value={hourlyRateText}
                    onChange={(e) => setHourlyRateText(stripLeadingZeros(e.target.value))}
                  />
                )}
              </Field>
              <Field
                label={`Course rate (${currencySymbol})`}
                hint={
                  <div className="mt-2.5 space-y-2 rounded-lg border border-border bg-surface-inset p-3.5 text-[13px]">
                    <div className="flex justify-between font-medium">
                      <span className="text-text-muted">Platform fee ({COMMISSION_RATE * 100}%):</span>
                      <span className="text-alert">-{currencySymbol}{(courseRate * COMMISSION_RATE).toFixed(0)}</span>
                    </div>
                    <div className="flex justify-between border-t border-border pt-2 font-bold text-text">
                      <span>You earn:</span>
                      <span className="text-trust">{currencySymbol}{(courseRate * (1 - COMMISSION_RATE)).toFixed(0)}/course</span>
                    </div>
                  </div>
                }
              >
                {(id) => (
                  <Input
                    id={id}
                    type="number"
                    min={0}
                    placeholder="0"
                    value={courseRateText}
                    onChange={(e) => setCourseRateText(stripLeadingZeros(e.target.value))}
                  />
                )}
              </Field>
            </CardContent>
          </Card>

          {/* Demo Video */}
          <Card>
            <CardHeader className="border-b border-border pb-4">
              <SectionTitle icon={Video} tone="gold">Intro video</SectionTitle>
            </CardHeader>
            <CardContent className="pt-5 space-y-3">
              <Field label="Video URL">
                {(id) => (
                  <Input
                    id={id}
                    type="url"
                    placeholder="YouTube or Vimeo URL"
                    value={demoVideoUrl}
                    onChange={(e) => setDemoVideoUrl(e.target.value)}
                  />
                )}
              </Field>
              <p className="text-[13px] leading-relaxed text-text-muted">
                A short intro video helps students get to know you and increases booking chances.
              </p>
            </CardContent>
          </Card>
        </div>

        {/* ── RIGHT COLUMN ───────────────────────────── */}
        <div className="lg:col-span-2 space-y-6">

          {/* Availability */}
          <Card className="h-fit">
            <CardHeader className="border-b border-border pb-4">
              <SectionTitle icon={Clock}>Weekly availability</SectionTitle>
            </CardHeader>
            <CardContent className="p-0">
              <div className="divide-y divide-border">
                {DAYS.map((dayName, dayIndex) => {
                  const daySlots = availability.filter((s) => s.dayOfWeek === dayIndex);
                  const isToday = new Date().getDay() === dayIndex;
                  return (
                    <div key={dayIndex} className={`p-4 sm:p-5 ${isToday ? "bg-brand-subtle/60" : ""}`}>
                      <div className="mb-3 flex items-center justify-between">
                        <h3 className={`flex items-center gap-2 text-[14px] font-bold ${isToday ? "text-brand" : "text-text"}`}>
                          {dayName}
                          {isToday && <span className="lm-status" data-tone="info">Today</span>}
                        </h3>
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => addSlot(dayIndex)}
                          aria-label={`Add a time slot on ${dayName}`}
                          className="h-9 text-[13px] font-bold text-brand shadow-none hover:bg-brand-subtle hover:text-brand"
                        >
                          <Plus className="mr-1 h-3.5 w-3.5" aria-hidden="true" /> Add slot
                        </Button>
                      </div>

                      {daySlots.length === 0 ? (
                        <p className="text-[13px] font-medium italic text-text-muted">Unavailable on {dayName}s</p>
                      ) : (
                        <div className="space-y-2.5">
                          {daySlots.map((slot) => {
                            const globalIdx = availability.indexOf(slot);
                            return (
                              <div key={globalIdx} className="flex flex-wrap items-center gap-3">
                                <div className="flex items-center gap-2">
                                  <Input
                                    type="time"
                                    aria-label={`${dayName} slot start time`}
                                    value={slot.startTime}
                                    onChange={(e) => updateSlot(globalIdx, "startTime", e.target.value)}
                                    className="h-10 w-28 text-[13px] font-medium"
                                  />
                                  <span className="text-[12px] font-bold text-text-muted" aria-hidden="true">to</span>
                                  <Input
                                    type="time"
                                    aria-label={`${dayName} slot end time`}
                                    value={slot.endTime}
                                    onChange={(e) => updateSlot(globalIdx, "endTime", e.target.value)}
                                    className="h-10 w-28 text-[13px] font-medium"
                                  />
                                </div>
                                <button
                                  type="button"
                                  onClick={() => removeSlot(globalIdx)}
                                  aria-label={`Remove ${dayName} slot ${slot.startTime} to ${slot.endTime}`}
                                  className="flex h-10 w-10 items-center justify-center rounded-lg border border-transparent text-text-muted transition-colors hover:border-[var(--status-danger-edge)] hover:bg-[var(--status-danger-bg)] hover:text-alert focus-ring"
                                >
                                  <Trash2 className="h-4 w-4" aria-hidden="true" />
                                </button>
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </CardContent>
          </Card>

          {/* Documents */}
          <Card>
            <CardHeader className="border-b border-border pb-4">
              <SectionTitle icon={FileText} tone="success">Documents &amp; verification</SectionTitle>
            </CardHeader>
            <CardContent className="pt-5">
              {documents.length === 0 ? (
                <div className="rounded-xl border border-dashed border-border-strong bg-surface-inset py-12 text-center">
                  <div className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-xl border border-border bg-surface">
                    <Shield className="h-7 w-7 text-text-muted" aria-hidden="true" />
                  </div>
                  <p className="text-[15px] text-text font-bold mb-1">No documents uploaded yet</p>
                  <p className="text-[13px] text-text-muted">Upload your qualifications and ID to get verified.</p>
                </div>
              ) : (
                <div className="space-y-3">
                  {documents.map((doc) => {
                    const typeInfo = DOC_TYPE_LABELS[doc.type] || DOC_TYPE_LABELS.OTHER;
                    const statusTone = DOC_STATUS_TONES[doc.status] || "pending";
                    return (
                      <div key={doc.id} className="flex flex-col gap-4 rounded-lg border border-border bg-surface-inset p-4 sm:flex-row sm:items-center">
                        <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-lg border border-border bg-surface">
                          <typeInfo.icon className="h-6 w-6 text-brand" aria-hidden />
                        </div>
                        <div className="flex-1 min-w-0">
                          <div className="text-[15px] font-bold text-text mb-0.5">{typeInfo.label}</div>
                          <div className="text-[13px] font-medium text-text-muted">
                            Uploaded {new Date(doc.createdAt).toLocaleDateString("en-IN", { month: "short", day: "numeric", year: "numeric" })}
                            {doc.notes && <span className="mt-0.5 block text-alert">Note: {doc.notes}</span>}
                          </div>
                        </div>
                        <div className="flex items-center gap-3 shrink-0">
                          <span className="lm-status" data-tone={statusTone}>
                            {doc.status.charAt(0) + doc.status.slice(1).toLowerCase()}
                          </span>
                          <a
                            href={doc.url}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex min-h-10 items-center rounded-lg bg-brand-subtle px-3.5 text-[13px] font-bold text-brand transition-colors hover:underline focus-ring"
                          >
                            View<span className="sr-only"> {typeInfo.label} (opens in a new tab)</span>
                          </a>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  );
}
