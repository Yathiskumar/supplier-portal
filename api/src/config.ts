import { z } from "zod";

// All settings come from environment variables. If one is missing or wrong,
// the API stops at start-up with a clear message instead of failing later.
const schema = z.object({
  PORT: z.coerce.number().default(4000),
  MONGO_URL: z.string().min(1),
  JWT_SECRET: z.string().min(16),
  SEED_PASSWORD: z.string().min(8),
  // The Python document service, and the secret the two services share.
  DOC_SERVICE_URL: z.string().url(),
  DOC_SERVICE_TOKEN: z.string().min(16),
  // Where uploaded files are kept on disk.
  FILES_DIR: z.string().min(1),
  // Where the parts' 3D models are. They ship inside the API image.
  MODELS_DIR: z.string().min(1).default("assets/models"),
  // How long the buyer has to review a quote before it escalates to the manager.
  REVIEW_LIMIT_DAYS: z.coerce.number().positive().default(5),
  // Turns on the routes that move the clock forward. Leave it off in a real deployment.
  SIMULATED_CLOCK: z
    .enum(["true", "false"])
    .default("false")
    .transform((v) => v === "true"),
});

export const config = schema.parse(process.env);
