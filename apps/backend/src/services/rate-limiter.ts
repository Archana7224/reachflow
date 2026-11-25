
import { redis } from "../config/redis";

export interface SendSlotReservation {
  sendAt: number;
  rateLimitedHour: number;
}

const RESERVE_SLOT_SCRIPT = `
-- Reuse an existing reservation if this email already has one.
local existing = redis.call('GET', KEYS[3])

if existing then
  local existingSendAt, existingLimitedHour =
    string.match(existing, "^([^:]+):([^:]+)$")

  if existingSendAt then
    return {
      tonumber(existingSendAt),
      tonumber(existingLimitedHour)
    }
  end

  -- Backward compatibility with older timestamp-only reservations.
  return { tonumber(existing), 0 }
end

-- Use Redis server time so all workers share the same clock.
local now = redis.call('TIME')
local nowMs = (tonumber(now[1]) * 1000)
  + math.floor(tonumber(now[2]) / 1000)

local minDelay = tonumber(ARGV[1])
local hourlyLimit = tonumber(ARGV[2])

local nextAllowed = tonumber(redis.call('GET', KEYS[1]) or '0')
local candidate = math.max(nowMs, nextAllowed)

-- Zero means no hourly quota was exceeded.
local rateLimitedHour = 0

while true do
  local hour = math.floor(candidate / 3600000)
  local quotaKey = KEYS[2] .. ':' .. hour
  local count = tonumber(redis.call('GET', quotaKey) or '0')

  if count < hourlyLimit then
    redis.call('INCR', quotaKey)
    redis.call('EXPIRE', quotaKey, 172800)

    redis.call('SET', KEYS[1], candidate + minDelay, 'EX', 172800)

    -- Store both the reserved timestamp and the hour that was full.
    local reservation = tostring(candidate) .. ':' .. tostring(rateLimitedHour)

    redis.call('SET', KEYS[3], reservation, 'EX', 172800)

    return { candidate, rateLimitedHour }
  end

  -- Remember the first hour where the quota was exhausted.
  if rateLimitedHour == 0 then
    rateLimitedHour = hour
  end

  -- Try the beginning of the next hour.
  candidate = (hour + 1) * 3600000
end
`;

export async function reserveSendSlot(
  emailId: string,
  senderId: string,
  hourlyLimit: number,
  minDelayMs: number
): Promise<SendSlotReservation> {
  const result = await redis.eval(
    RESERVE_SLOT_SCRIPT,
    3,
    `sender:${senderId}:next-send`,
    `sender:${senderId}:hourly`,
    `email:${emailId}:send-slot`,
    String(minDelayMs),
    String(hourlyLimit)
  ) as [number | string, number | string];

  return {
    sendAt: Number(result[0]),
    rateLimitedHour: Number(result[1]),
  };
}
