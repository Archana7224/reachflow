import express from "express";
import session from "express-session";
import connectPgSimple from "connect-pg-simple";
import { Pool } from "pg";
import passport from "./config/passport";
import authRoutes from "./routes/auth.routes";
import cors from "cors";
import helmet from "helmet";
import slackRoutes from "./routes/slack.routes";
import { syncSentEmails } from "./services/elasticsearch.service";

import { env } from "./config/env";
import { connectDatabase, prisma } from "./config/database";
import { connectRedis, redis } from "./config/redis";
import {
  connectElasticsearch,
  elasticsearch,
} from "./config/elasticsearch";
import emailRoutes from "./routes/email.routes";
import { emailQueue } from "./queue/email.queue";

import { createBullBoard } from "@bull-board/api";
import { BullMQAdapter } from "@bull-board/api/bullMQAdapter";
import { ExpressAdapter } from "@bull-board/express";

const app = express();
app.set("trust proxy", 1);
const PgSession = connectPgSimple(session);
const sessionPool = new Pool({ connectionString: env.DATABASE_URL });

app.use(helmet());
app.use(cors({ origin: env.FRONTEND_URL, credentials: true }));
app.use(express.json());
app.use(session({
  name: "reachflow.sid",
  store: new PgSession({ pool: sessionPool, createTableIfMissing: true }),
  secret: env.SESSION_SECRET,
  resave: false,
  saveUninitialized: false,
  cookie: {
    httpOnly: true,
    secure: env.NODE_ENV === "production",
    sameSite: env.NODE_ENV === "production" ? "none" : "lax",
    maxAge: 7 * 24 * 60 * 60 * 1000,
  },
}));
app.use(passport.initialize());
app.use(passport.session());

app.use("/api/auth", authRoutes);
app.use("/api/emails", emailRoutes);
app.use("/api/slack", slackRoutes);

const serverAdapter = new ExpressAdapter();
serverAdapter.setBasePath("/admin/queues");

createBullBoard({
  queues: [new BullMQAdapter(emailQueue)],
  serverAdapter,
});

app.use("/admin/queues", serverAdapter.getRouter());

app.get("/api/health", async (_req, res) => {
  const checks = {
    server: "ok",
    database: "unknown",
    redis: "unknown",
    elasticsearch: "unknown",
  };

  try {
    await prisma.$queryRaw`SELECT 1`;
    checks.database = "ok";
  } catch {
    checks.database = "error";
  }

  try {
    await redis.ping();
    checks.redis = "ok";
  } catch {
    checks.redis = "error";
  }

  try {
    await elasticsearch.ping();
    checks.elasticsearch = "ok";
  } catch {
    checks.elasticsearch = "error";
  }

  const healthy = Object.values(checks).every(
    (value) => value === "ok"
  );

  res.status(healthy ? 200 : 503).json({
    success: healthy,
    message: healthy ? "ReachFlow API is healthy" : "Service unavailable",
    services: checks,
  });
});

async function startServer() {
  try {
    await connectDatabase();
    await connectRedis();
    await connectElasticsearch();
    await syncSentEmails();

    app.listen(env.PORT, () => {
      console.log(`ReachFlow API running on http://localhost:${env.PORT}`);
      console.log(`Bull Board: http://localhost:${env.PORT}/admin/queues`);
    });
  } catch (error) {
    console.error("Server startup failed:", error);
    process.exit(1);
  }
}

startServer();
