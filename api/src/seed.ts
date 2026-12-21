import bcrypt from "bcryptjs";
import { config } from "./config";
import { Part } from "./models/part";
import { Supplier } from "./models/supplier";
import { User } from "./models/user";

// Loads the demo data once. If users already exist, it does nothing,
// so restarting the containers never duplicates or resets data.
export async function seedIfEmpty(): Promise<void> {
  if ((await User.countDocuments()) > 0) return;

  const passwordHash = await bcrypt.hash(config.SEED_PASSWORD, 10);

  // Four suppliers, one in each state.
  const suppliers = await Supplier.create([
    {
      name: "Aster Castings",
      country: "IN",
      state: "candidate",
      sites: [{ name: "Pune Plant", country: "IN" }],
    },
    {
      name: "Borealis Forge",
      country: "DE",
      state: "approved",
      sites: [{ name: "Stuttgart Works", country: "DE", supplierCode: "SUP-0002-01" }],
    },
    {
      name: "Cobalt Precision",
      country: "JP",
      state: "active",
      sites: [
        { name: "Nagoya Plant", country: "JP", supplierCode: "SUP-0003-01" },
        { name: "Osaka Plant", country: "JP", supplierCode: "SUP-0003-02" },
      ],
    },
    {
      name: "Delta Stampings",
      country: "KR",
      state: "blocked",
      sites: [{ name: "Busan Plant", country: "KR", supplierCode: "SUP-0004-01" }],
    },
  ]);

  await User.create([
    { email: "buyer@portal.test", name: "Bala (Buyer)", role: "buyer", passwordHash },
    { email: "manager@portal.test", name: "Meera (Manager)", role: "manager", passwordHash },
    ...suppliers.map((s) => ({
      email: `${s.name.split(" ")[0].toLowerCase()}@supplier.test`,
      name: `${s.name} user`,
      role: "supplier" as const,
      supplierId: s._id,
      passwordHash,
    })),
  ]);

  await Part.create({ partNumber: "P-1001", name: "Demo part" });

  console.log("Seed data loaded: 2 staff users, 4 suppliers, 1 part");
}
