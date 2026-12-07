import "dotenv/config";
import { Prisma } from "@/lib/generated/prisma/client";
import { prisma } from "@/lib/server/prisma";

async function seedPhase6() {
  const wards = [
    { name: "General Ward", code: "GENERAL", location: "Block A", beds: [
      { bedNumber: "101", type: "Standard", dailyRate: 5000 },
      { bedNumber: "102", type: "Standard", dailyRate: 5000 },
      { bedNumber: "103", type: "Standard", dailyRate: 5000 },
    ] },
    { name: "Private Ward", code: "PRIVATE", location: "Block B", beds: [
      { bedNumber: "104", type: "Private", dailyRate: 8000 },
      { bedNumber: "105", type: "Private", dailyRate: 8000 },
    ] },
    { name: "ICU", code: "ICU", location: "Block C", beds: [
      { bedNumber: "201", type: "ICU", dailyRate: 15000 },
      { bedNumber: "202", type: "ICU", dailyRate: 15000 },
    ] },
  ];

  for (const wardSeed of wards) {
    const ward = await prisma.ward.upsert({
      where: { code: wardSeed.code },
      update: { name: wardSeed.name, location: wardSeed.location, active: true },
      create: { name: wardSeed.name, code: wardSeed.code, location: wardSeed.location, active: true },
    });
    for (const bedSeed of wardSeed.beds) {
      await prisma.bed.upsert({
        where: { wardId_bedNumber: { wardId: ward.id, bedNumber: bedSeed.bedNumber } },
        update: { type: bedSeed.type, dailyRate: new Prisma.Decimal(bedSeed.dailyRate) },
        create: {
          wardId: ward.id,
          bedNumber: bedSeed.bedNumber,
          type: bedSeed.type,
          dailyRate: new Prisma.Decimal(bedSeed.dailyRate),
          status: "available",
        },
      });
    }
  }

  const counts = await Promise.all([prisma.ward.count(), prisma.bed.count()]);
  console.log(`Phase 6 additive seed complete: ${counts[0]} wards, ${counts[1]} beds.`);
}

seedPhase6()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
