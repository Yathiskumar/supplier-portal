import type { AuthUser } from "../auth/token";
import { COST_FIELDS, type Quote } from "../models/quote";

type QuoteInstance = InstanceType<typeof Quote>;

const COMPONENTS = COST_FIELDS.filter((f) => f !== "totalUnitPrice");

// The value that counts for a field: the buyer's correction if there is one,
// otherwise what the supplier sent.
function effective(field: { extracted?: number | null; corrected?: { value: number } | null }) {
  return field.corrected?.value ?? field.extracted ?? null;
}

// Checks the buyer needs before confirming, worked out from the current values.
export function quoteChecks(quote: QuoteInstance) {
  const openFlags: string[] = COST_FIELDS.filter(
    (f) => quote.fields[f].flag && !quote.fields[f].corrected,
  );
  if (quote.currency.flag && !quote.currency.corrected) openFlags.push("currency");

  const parts = COMPONENTS.map((f) => effective(quote.fields[f]));
  const total = effective(quote.fields.totalUnitPrice);
  const partsSum = parts.every((p) => p !== null)
    ? Math.round(parts.reduce<number>((sum, p) => sum + p!, 0) * 10000) / 10000
    : null;
  // Same tolerance as the document service: 2 cents, or 0.1 percent of the total.
  const totalMatches =
    partsSum === null || total === null
      ? null
      : Math.abs(partsSum - total) <= Math.max(0.02, Math.abs(total) * 0.001);

  return { openFlags, partsSum, total, totalMatches };
}

// What each kind of user gets to see of a quote.
export function quoteFor(quote: QuoteInstance, user: AuthUser) {
  const view = quote.toObject() as Record<string, any>;

  if (user.role === "supplier") {
    // A supplier sees what was read from its file and the flags, so it can
    // upload a better version. The buyer's corrections stay internal.
    for (const name of COST_FIELDS) delete view.fields[name].corrected;
    delete view.currency.corrected;
    delete view.confirmedBy;
    delete view.confirmedAt;
    delete view.escalatedAt;
    return view;
  }
  return { ...view, checks: quoteChecks(quote) };
}
