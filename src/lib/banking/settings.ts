import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { HISTORY_OPTIONS } from "./config";

export async function getFinanceSettings() {
  return prisma.financeSettings.upsert({ where: { id: "default" }, update: {}, create: { id: "default" } });
}

export type FinanceSettingsValues = {
  hstRegistered: boolean;
  hstNumber: string | null;
  hstFilingFrequency: "MONTHLY" | "QUARTERLY" | "ANNUAL";
  hstMethod: "REGULAR" | "QUICK";
  hstRate: number;
  quickMethodRate: number;
  fiscalYearStartMonth: number;
  fiscalYearStartDay: number;
  defaultHistoryDays: number;
};

export function serializeFinanceSettings(s: Awaited<ReturnType<typeof getFinanceSettings>>): FinanceSettingsValues {
  return {
    hstRegistered: s.hstRegistered,
    hstNumber: s.hstNumber,
    hstFilingFrequency: s.hstFilingFrequency,
    hstMethod: s.hstMethod,
    hstRate: Number(s.hstRate),
    quickMethodRate: Number(s.quickMethodRate),
    fiscalYearStartMonth: s.fiscalYearStartMonth,
    fiscalYearStartDay: s.fiscalYearStartDay,
    defaultHistoryDays: s.defaultHistoryDays,
  };
}

const pct = z.coerce.number().min(0).max(100);

export const financeSettingsSchema = z.object({
  hstRegistered: z.boolean(),
  hstNumber: z
    .string()
    .trim()
    .max(30)
    .optional()
    .nullable()
    .transform((v) => (v ? v : null)),
  hstFilingFrequency: z.enum(["MONTHLY", "QUARTERLY", "ANNUAL"]),
  hstMethod: z.enum(["REGULAR", "QUICK"]),
  hstRate: pct,
  quickMethodRate: pct,
  fiscalYearStartMonth: z.coerce.number().int().min(1).max(12),
  fiscalYearStartDay: z.coerce.number().int().min(1).max(28),
  defaultHistoryDays: z.coerce
    .number()
    .int()
    .refine((n) => HISTORY_OPTIONS.some((o) => o.days === n), "Pick one of the history options."),
});
