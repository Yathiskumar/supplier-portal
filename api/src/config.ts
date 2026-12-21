import { z } from "zod";

// All settings come from environment variables. If one is missing or wrong,
// the API stops at start-up with a clear message instead of failing later.
const schema = z.object({
  PORT: z.coerce.number().default(4000),
  MONGO_URL: z.string().min(1),
  JWT_SECRET: z.string().min(16),
  SEED_PASSWORD: z.string().min(8),
});

export const config = schema.parse(process.env);
