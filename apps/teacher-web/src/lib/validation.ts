/**
 * src/lib/validation.ts — hand-rolled request-body validators.
 *
 * Mirrors the equivalent module in student-web so the two apps' shared routes
 * can stay byte-identical. Only the validators teacher-web actually uses live
 * here; student-web's copy is larger.
 */

import { isUuid } from "@repo/live-classes/ids";
import { isSupportedCurrency } from "@repo/currency";
import { LANGUAGES } from "@repo/languages";

export type ValidationResult<T> =
  | { ok: true; data: T }
  | { ok: false; errors: string[] };

function ok<T>(data: T): ValidationResult<T> {
  return { ok: true, data };
}

function invalid(errors: string[]): ValidationResult<never> {
  return { ok: false, errors };
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** `{ demo: true }` books the fixed-price demo class; otherwise `rateId` picks one of the teacher's rates. */
export type BookClassBody = { demo: true } | { demo: false; rateId: string };

export function validateBookClass(body: unknown): ValidationResult<BookClassBody> {
  if (!isPlainObject(body)) return invalid(["Request body must be a JSON object."]);
  if (body.demo === true) return ok({ demo: true });

  if (typeof body.rateId !== "string" || body.rateId.trim().length === 0) {
    return invalid(["rateId must be a non-empty string."]);
  }
  if (body.rateId.length > 200) {
    return invalid(["rateId is not valid."]);
  }

  return ok({ demo: false, rateId: body.rateId.trim() });
}

export interface NotificationUpdateBody {
  notificationId?: string;
}

export function validateNotificationUpdate(
  body: unknown
): ValidationResult<NotificationUpdateBody> {
  if (!isPlainObject(body)) return ok({});

  if (body.notificationId === undefined || body.notificationId === null) return ok({});

  if (typeof body.notificationId !== "string" || body.notificationId.trim().length === 0) {
    return invalid(["notificationId must be a non-empty string."]);
  }
  // Notification.id is a @db.Uuid column: any other value makes Prisma throw (a 500).
  if (!isUuid(body.notificationId.trim())) {
    return invalid(["notificationId is not valid."]);
  }

  return ok({ notificationId: body.notificationId.trim() });
}

// ── Profile update ───────────────────────────────────────────────────────

// Every level any taught language uses: CEFR A1–C2 plus HSK, JLPT and TOPIK.
// Only CEFR was accepted before, so a Japanese, Chinese or Korean learner
// could not save the level the profile picker offered them.
const PROFICIENCY_LEVELS = Array.from(
  new Set(LANGUAGES.flatMap((language) => language.levels.map((level) => level.value.toUpperCase())))
);

export interface ProfileUpdate {
  name?: string;
  avatarUrl?: string | null;
  languageToLearn?: string;
  proficiencyLevel?: string;
  preferredCurrency?: string;
}

export function validateProfileUpdate(body: unknown): ValidationResult<ProfileUpdate> {
  if (!isPlainObject(body)) return invalid(["Request body must be a JSON object."]);

  const errors: string[] = [];
  const result: ProfileUpdate = {};

  if (body.name !== undefined) {
    if (typeof body.name !== "string" || body.name.trim().length === 0) {
      errors.push("name must be a non-empty string.");
    } else if (body.name.trim().length > 100) {
      errors.push("name is too long (max 100 characters).");
    } else {
      result.name = body.name.trim();
    }
  }

  if (body.avatarUrl !== undefined) {
    if (body.avatarUrl !== null && typeof body.avatarUrl !== "string") {
      errors.push("avatarUrl must be a string or null.");
    } else if (typeof body.avatarUrl === "string" && body.avatarUrl.length > 2000) {
      errors.push("avatarUrl is too long.");
    } else {
      result.avatarUrl = body.avatarUrl;
    }
  }

  if (body.languageToLearn !== undefined) {
    if (typeof body.languageToLearn !== "string" || body.languageToLearn.trim().length === 0) {
      errors.push("languageToLearn must be a non-empty string.");
    } else if (body.languageToLearn.trim().length > 100) {
      errors.push("languageToLearn is too long (max 100 characters).");
    } else {
      result.languageToLearn = body.languageToLearn.trim();
    }
  }

  if (body.proficiencyLevel !== undefined) {
    if (typeof body.proficiencyLevel !== "string") {
      errors.push("proficiencyLevel must be a string.");
    } else if (!PROFICIENCY_LEVELS.includes(body.proficiencyLevel.toUpperCase())) {
      errors.push("proficiencyLevel is not a recognised level.");
    } else {
      result.proficiencyLevel = body.proficiencyLevel.toUpperCase();
    }
  }

  if (body.preferredCurrency !== undefined) {
    if (typeof body.preferredCurrency !== "string" || !isSupportedCurrency(body.preferredCurrency)) {
      errors.push("preferredCurrency must be one of the supported currency codes.");
    } else {
      result.preferredCurrency = body.preferredCurrency;
    }
  }

  if (errors.length > 0) return invalid(errors);
  if (Object.keys(result).length === 0) {
    return invalid(["No recognized fields to update."]);
  }

  return ok(result);
}

// ── Complaint / support ticket ──────────────────────────────────────────

const COMPLAINT_CATEGORIES = [
  "PAYMENT_ISSUE",
  "CLASS_QUALITY",
  "TEACHER_BEHAVIOR",
  "TECHNICAL_ISSUE",
  "BOOKING_ISSUE",
  "REFUND_REQUEST",
  "ACCOUNT_ISSUE",
  "OTHER",
];

export interface ComplaintBody {
  category: string;
  subject: string;
  description: string;
}

export function validateComplaint(body: unknown): ValidationResult<ComplaintBody> {
  if (!isPlainObject(body)) return invalid(["Request body must be a JSON object."]);

  const errors: string[] = [];

  if (typeof body.category !== "string" || !COMPLAINT_CATEGORIES.includes(body.category)) {
    errors.push(`category must be one of: ${COMPLAINT_CATEGORIES.join(", ")}.`);
  }

  if (typeof body.subject !== "string" || body.subject.trim().length < 3) {
    errors.push("subject must be at least 3 characters.");
  } else if (body.subject.length > 200) {
    errors.push("subject is too long (max 200 characters).");
  }

  if (typeof body.description !== "string" || body.description.trim().length < 3) {
    errors.push("description must be at least 3 characters.");
  } else if (body.description.length > 2000) {
    errors.push("description is too long (max 2000 characters).");
  }

  if (errors.length > 0) return invalid(errors);

  return ok({
    category: body.category as string,
    subject: (body.subject as string).trim(),
    description: (body.description as string).trim(),
  });
}

// ── Device token registration ───────────────────────────────────────────

const DEVICE_PLATFORMS = ["ios", "android", "web"];

export interface DeviceTokenBody {
  token: string;
  platform: string;
}

export function validateDeviceToken(body: unknown): ValidationResult<DeviceTokenBody> {
  if (!isPlainObject(body)) return invalid(["Request body must be a JSON object."]);

  const errors: string[] = [];

  if (typeof body.token !== "string" || body.token.trim().length < 10) {
    errors.push("token must be a string of at least 10 characters.");
  } else if (body.token.length > 4096) {
    errors.push("token is too long.");
  }

  if (typeof body.platform !== "string" || !DEVICE_PLATFORMS.includes(body.platform.toLowerCase())) {
    errors.push(`platform must be one of: ${DEVICE_PLATFORMS.join(", ")}.`);
  }

  if (errors.length > 0) return invalid(errors);

  return ok({
    token: (body.token as string).trim(),
    platform: (body.platform as string).toLowerCase(),
  });
}

// ── Change password ───────────────────────────────────────────────────────
// Added while reviewing the 7 files the file bridge couldn't reach the first
// pass (see docs/audits/error-log.md, Part 4 follow-up). `change-password/route.ts` was
// checking `newPassword.length < 8` inline with no type guard at all, so a
// non-string `newPassword` (e.g. `{}` or `123`) would throw a 500 at
// `.length` instead of a clean 400 — this brings it in line with every other
// mutating route in this app, which all validate through this module.

export interface ChangePasswordBody {
  currentPassword: string;
  newPassword: string;
}

export function validateChangePassword(body: unknown): ValidationResult<ChangePasswordBody> {
  if (!isPlainObject(body)) return invalid(["Request body must be a JSON object."]);

  const errors: string[] = [];

  if (typeof body.currentPassword !== "string" || body.currentPassword.length === 0) {
    errors.push("currentPassword is required.");
  } else if (body.currentPassword.length > 1024) {
    errors.push("currentPassword is too long.");
  }

  if (typeof body.newPassword !== "string") {
    errors.push("newPassword must be a string.");
  } else if (body.newPassword.length < 8) {
    errors.push("New password must be at least 8 characters.");
  } else if (body.newPassword.length > 1024) {
    errors.push("newPassword is too long.");
  }

  if (
    errors.length === 0 &&
    typeof body.currentPassword === "string" &&
    typeof body.newPassword === "string" &&
    body.currentPassword === body.newPassword
  ) {
    errors.push("New password must be different from the current password.");
  }

  if (errors.length > 0) return invalid(errors);

  return ok({
    currentPassword: body.currentPassword as string,
    newPassword: body.newPassword as string,
  });
}

