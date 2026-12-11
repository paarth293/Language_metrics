import { db } from "@/lib/db";
import { hashPassword, verifyPassword } from "@/lib/password";
import { loginSchema, registerStudentSchema, registerTeacherSchema, parseDateOfBirth } from "@/features/auth/validators/auth";
import type { Role, User } from "@/types";
import type { z } from "zod";
import type { RegistrationProof } from "@/lib/registration-verification";

type LoginInput = z.infer<typeof loginSchema>;
type RegisterStudentInput = z.infer<typeof registerStudentSchema>;
type RegisterTeacherInput = z.infer<typeof registerTeacherSchema>;

export class AuthService {
  static async login(
    data: LoginInput
  ): Promise<{ user: User } | { error: "USER_NOT_FOUND" | "INVALID_CREDENTIALS" | "UNVERIFIED_EMAIL" }> {
    // One round trip for just the fields login needs; loading both full
    // profiles took three (≈1.3s against the remote database).
    const [user] = await db.$queryRaw<
      Array<{ id: string; email: string; role: Role; passwordHash: string | null; emailVerified: boolean; name: string | null }>
    >`
      SELECT u.id, u.email, u.role::text AS role, u."passwordHash", u."emailVerified",
             COALESCE(sp.name, tp.name) AS name
        FROM "User" u
        LEFT JOIN "StudentProfile" sp ON sp."userId" = u.id
        LEFT JOIN "TeacherProfile" tp ON tp."userId" = u.id
       WHERE u.email = ${data.email}
       LIMIT 1
    `;
    if (!user) return { error: "USER_NOT_FOUND" };
    if (!user.passwordHash) return { error: "INVALID_CREDENTIALS" };

    // Strict role check: if the login form specified a role, it MUST match the user's role.
    if (data.role && user.role !== data.role) return { error: "INVALID_CREDENTIALS" };

    const isValid = await verifyPassword(data.password, user.passwordHash);
    if (!isValid) return { error: "INVALID_CREDENTIALS" };

    // Email verification enforcement — unverified users cannot receive tokens
    if (!user.emailVerified) {
      return { error: "UNVERIFIED_EMAIL" };
    }

    const name = user.name ?? "User";
    return {
      user: {
        id: user.id,
        name,
        email: user.email,
        role: user.role,
      },
    };
  }

  /**
   * Create a student account. `proof` shows the caller has just verified the
   * email address; without it no account can be created, and no password can
   * be attached to an account that already exists (e.g. one made by Google
   * sign-in). Returns null when the address already has a usable account.
   */
  static async registerStudent(data: RegisterStudentInput, proof: RegistrationProof): Promise<{ user: User } | null> {
    const normalizedEmail = data.email.toLowerCase().trim();
    if (proof.email !== normalizedEmail) return null;

    const [existing, existingAdmin] = await Promise.all([
      db.user.findUnique({
        where: { email: normalizedEmail },
        include: { studentProfile: true }
      }),
      db.adminUser.findUnique({
        where: { email: normalizedEmail },
        select: { userId: true }
      })
    ]);

    if (existingAdmin) return null;
    // An account with a password should sign in; a different role cannot be linked.
    if (existing && (existing.passwordHash || existing.role !== "STUDENT")) return null;

    const passwordHash = await hashPassword(data.password);
    const profile = {
      name: data.name,
      languageToLearn: data.languageToLearn,
      dateOfBirth: parseDateOfBirth(data.dateOfBirth),
      onboardingComplete: true,
    };

    try {
      if (existing) {
        // Add a password to the OAuth account. One nested write, so the user
        // and profile change together; `passwordHash: null` makes a parallel
        // request that got here first win.
        const linked = { ...profile, proficiencyLevel: data.proficiencyLevel?.toUpperCase() || "A1" };
        const user = await db.user.update({
          where: { id: existing.id, passwordHash: null },
          data: {
            passwordHash,
            emailVerified: true,
            ...(existing.studentProfile?.onboardingComplete
              ? {}
              : { studentProfile: { upsert: { create: linked, update: linked } } }),
          },
          include: { studentProfile: true },
        });

        return {
          user: { id: user.id, name: user.studentProfile!.name, email: user.email, role: user.role },
        };
      }

      const user = await db.user.create({
        data: {
          id: crypto.randomUUID(),
          email: normalizedEmail,
          passwordHash,
          role: "STUDENT",
          emailVerified: true,
          studentProfile: {
            create: {
              ...profile,
              proficiencyLevel: data.proficiencyLevel === "advanced" ? "ADVANCED" : data.proficiencyLevel === "intermediate" ? "INTERMEDIATE" : "BEGINNER",
            },
          },
        },
        include: { studentProfile: true },
      });

      return {
        user: { id: user.id, name: user.studentProfile!.name, email: user.email, role: user.role },
      };
    } catch (err: unknown) {
      if (isAccountTaken(err)) return null;
      throw err;
    }
  }

  /** Teacher counterpart of registerStudent, with the same proof requirement. */
  static async registerTeacher(data: RegisterTeacherInput, proof: RegistrationProof): Promise<{ user: User } | null> {
    const normalizedEmail = data.email.toLowerCase().trim();
    if (proof.email !== normalizedEmail) return null;

    const [existing, existingAdmin] = await Promise.all([
      db.user.findUnique({
        where: { email: normalizedEmail },
        include: { teacherProfile: true }
      }),
      db.adminUser.findUnique({
        where: { email: normalizedEmail },
        select: { userId: true }
      })
    ]);

    if (existingAdmin) return null;
    if (existing && (existing.passwordHash || existing.role !== "TEACHER")) return null;

    const passwordHash = await hashPassword(data.password);

    // Build document records for the teacher
    const documentsToCreate = [
      {
        type: "EDUCATION" as const,
        url: data.qualificationDocUrl,
        status: "PENDING" as const,
      },
      {
        type: "ID_PROOF" as const,
        url: data.idProofDocUrl,
        status: "PENDING" as const,
      },
      // Only include experience document if provided
      ...(data.experienceDocUrl
        ? [
            {
              type: "EXPERIENCE_LETTER" as const,
              url: data.experienceDocUrl,
              status: "PENDING" as const,
            },
          ]
        : []),
    ];

    const profile = {
      name: data.name,
      experienceLevel: data.experienceType === "experienced" ? ("EXPERIENCED" as const) : ("FRESHER" as const),
      status: "PENDING" as const,
      language: data.language,
      languages: data.languages,
      gender: data.gender,
      dateOfBirth: parseDateOfBirth(data.dateOfBirth),
      bio: data.experienceDescription?.trim() || null,
      onboardingComplete: true,
    };
    const withDocuments = { ...profile, documents: { create: documentsToCreate } };

    try {
      if (existing) {
        // Password, profile and documents are one nested write: all or nothing.
        const user = await db.user.update({
          where: { id: existing.id, passwordHash: null },
          data: {
            passwordHash,
            emailVerified: true,
            teacherProfile: existing.teacherProfile?.onboardingComplete
              ? { update: { documents: { create: documentsToCreate } } }
              : { upsert: { create: withDocuments, update: withDocuments } },
          },
          include: { teacherProfile: true },
        });

        return {
          user: { id: user.id, name: user.teacherProfile!.name, email: user.email, role: user.role },
        };
      }

      const user = await db.user.create({
        data: {
          id: crypto.randomUUID(),
          email: normalizedEmail,
          passwordHash,
          role: "TEACHER",
          emailVerified: true,
          teacherProfile: { create: withDocuments },
        },
        include: { teacherProfile: true },
      });

      return {
        user: { id: user.id, name: user.teacherProfile!.name, email: user.email, role: user.role },
      };
    } catch (err: unknown) {
      if (isAccountTaken(err)) return null;
      throw err;
    }
  }
}

/**
 * Another request took the address first: a unique-constraint violation on
 * create, or (linking) no row left without a password.
 */
function isAccountTaken(err: unknown): boolean {
  const code = typeof err === "object" && err !== null ? (err as { code?: string }).code : undefined;
  return code === "P2002" || code === "P2025" || (err instanceof Error && err.message.includes("Unique constraint"));
}

export default AuthService;
