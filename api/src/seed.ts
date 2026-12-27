import bcrypt from "bcryptjs";
import { Types } from "mongoose";
import { ensureAuditHead } from "./audit/chain";
import { config } from "./config";
import { Part } from "./models/part";
import { Supplier } from "./models/supplier";
import { User } from "./models/user";
import { siteCode } from "./suppliers/service";

// The seeded parts. Both models are Khronos glTF samples, see the README.
const SEED_PART = {
  partNumber: "P-1001",
  name: "Toy car assembly",
  modelFile: "toycar.glb",
  modelCredit: 'Model: "Toy Car" by Guido Odendahl, Khronos glTF Sample Assets, CC0 1.0.',
};
// This one was 11.8 MB and was shrunk with tools/model-optimise.
const OPTIMISED_PART = {
  partNumber: "P-1002",
  name: "Concept car body",
  modelFile: "carconcept-optimised.glb",
  modelOriginalFile: "carconcept.glb",
  modelCredit:
    'Model: "Car Concept" by Eric Chadwick, © 2024 Darmstadt Graphics Group GmbH, Khronos glTF Sample Assets, CC BY 4.0. Simplified and compressed for this portal.',
};

// Loads the demo data once. If users already exist, it does nothing,
// so restarting the containers never duplicates or resets data.
export async function seedIfEmpty(): Promise<void> {
  await ensureAuditHead();
  if ((await User.countDocuments()) > 0) {
    // A database seeded before the 3D model was added gets it now.
    await Part.updateOne({ partNumber: SEED_PART.partNumber, modelFile: { $exists: false } }, { $set: SEED_PART });
    await Part.updateOne({ partNumber: OPTIMISED_PART.partNumber }, { $setOnInsert: OPTIMISED_PART }, { upsert: true });
    return;
  }

  const passwordHash = await bcrypt.hash(config.SEED_PASSWORD, 10);

  // Four suppliers, one in each state. IDs are made first so site codes can use them.
  const [aster, borealis, cobalt, delta] = [0, 1, 2, 3].map(() => new Types.ObjectId());
  const suppliers = await Supplier.create([
    {
      _id: aster,
      name: "Aster Castings",
      country: "IN",
      state: "candidate",
      sites: [{ name: "Pune Plant", country: "IN" }],
    },
    {
      _id: borealis,
      name: "Borealis Forge",
      country: "DE",
      state: "approved",
      sites: [{ name: "Stuttgart Works", country: "DE", supplierCode: siteCode(borealis, 0) }],
    },
    {
      _id: cobalt,
      name: "Cobalt Precision",
      country: "JP",
      state: "active",
      sites: [
        { name: "Nagoya Plant", country: "JP", supplierCode: siteCode(cobalt, 0) },
        { name: "Osaka Plant", country: "JP", supplierCode: siteCode(cobalt, 1) },
      ],
    },
    {
      _id: delta,
      name: "Delta Stampings",
      country: "KR",
      state: "blocked",
      blockedFrom: "approved",
      sites: [{ name: "Busan Plant", country: "KR", supplierCode: siteCode(delta, 0) }],
    },
  ]);

  await User.create([
    { email: "buyer@portal.test", name: "Bala Subramanian", role: "buyer", passwordHash },
    { email: "manager@portal.test", name: "Meera Nair", role: "manager", passwordHash },
    ...suppliers.map((s) => ({
      email: `${s.name.split(" ")[0].toLowerCase()}@supplier.test`,
      name: `${s.name} user`,
      role: "supplier" as const,
      supplierId: s._id,
      passwordHash,
    })),
  ]);

  await Part.create([SEED_PART, OPTIMISED_PART]);

  console.log("Seed data loaded: 2 staff users, 4 suppliers, 2 parts");
}
