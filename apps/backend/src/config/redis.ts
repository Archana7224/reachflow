
import IORedis from "ioredis";
import { env } from "./env";

export const redis = new IORedis({
  host: env.REDIS_HOST,
  port: env.REDIS_PORT,
  maxRetriesPerRequest: null,
});

export async function connectRedis() {
  await redis.ping();
  console.log("Redis connected successfully");
}
