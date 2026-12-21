import mongoose from "mongoose";
import { createApp } from "./app";
import { loadClock } from "./clock";
import { config } from "./config";
import { initModels } from "./db";
import { startWorker } from "./jobs/worker";
import { seedIfEmpty } from "./seed";

async function main() {
  await mongoose.connect(config.MONGO_URL);
  console.log("Connected to MongoDB");

  // Build indexes before the first request, so they never race with a transaction.
  await initModels();

  await seedIfEmpty();
  await loadClock();
  startWorker();

  createApp().listen(config.PORT, () => {
    console.log(`API listening on port ${config.PORT}`);
  });
}

main().catch((err) => {
  console.error("API failed to start:", err);
  process.exit(1);
});
