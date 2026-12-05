import "dotenv/config";
import { defineConfig } from "prisma/config";

function getPrismaCliUrl() {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) return "";

  const url = new URL(connectionString);
  // Keep a single Neon URL in .env. Prisma CLI schema operations need a direct
  // connection, so derive the direct hostname from Neon's `-pooler` hostname.
  url.hostname = url.hostname.replace(/-pooler(?=\.)/i, "");
  return url.toString();
}

export default defineConfig({
  schema: "prisma/schema.prisma",
  datasource: {
    url: getPrismaCliUrl(),
  },
});
