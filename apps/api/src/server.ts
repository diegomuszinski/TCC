import "dotenv/config";
import { createServer } from "./app.js";
import { prisma } from "./services.js";

const port = Number(process.env.PORT ?? 4000);
const server = createServer();
const httpServer = server.listen(port, () => {
  console.log(`Molecular Lab API listening on port ${port}`);
});

async function shutdown() {
  httpServer.close(async () => {
    await prisma.$disconnect();
    process.exit(0);
  });
}

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
