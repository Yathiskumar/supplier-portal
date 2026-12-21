import mongoose from "mongoose";
import { createApp } from "./app";
import { config } from "./config";
import { initModels } from "./db";
import { seedIfEmpty } from "./seed";

async function main() {
  await mongoose.connect(config.MONGO_URL);
  console.log("Connected to MongoDB");

  // Build indexes before the first request, so they never race with a transaction.
  await initModels();

  await seedIfEmpty();

  createApp().listen(config.PORT, () => {
    console.log(`API listening on port ${config.PORT}`);
  });
}

main().catch((err) => {
  console.error("API failed to start:", err);
  process.exit(1);
});
