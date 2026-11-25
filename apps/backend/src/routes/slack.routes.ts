
import { Router } from "express";
import { requireAuth } from "../middleware/auth";
import { randomBytes } from "crypto";
import { prisma } from "../config/database";
import { redis } from "../config/redis";
import { env } from "../config/env";
import { encryptToken } from "../services/token-encryption";
import { sendSlackNotification } from "../services/slack.service";

const router = Router();
router.use(requireAuth);



const consumeStateScript = `
  local value = redis.call("GET", KEYS[1])
  if value then
    redis.call("DEL", KEYS[1])
  end
  return value
`;

// Start Slack OAuth.
router.get("/connect", async (req, res) => {
  try {
    if (
      !env.SLACK_CLIENT_ID ||
      !env.SLACK_CLIENT_SECRET ||
      !env.SLACK_REDIRECT_URI
    ) {
      res.status(503).json({
        success: false,
        message: "Slack OAuth credentials are not configured",
      });
      return;
    }

    const userId = req.user!.id;
    const state = randomBytes(32).toString("hex");

    await redis.set(
      `slack:oauth:state:${state}`,
      userId,
      "EX",
      600,
      "NX"
    );

    const params = new URLSearchParams({
      client_id: env.SLACK_CLIENT_ID,
      scope: "chat:write,incoming-webhook",
      redirect_uri: env.SLACK_REDIRECT_URI,
      state,
    });

    res.redirect(
      `https://slack.com/oauth/v2/authorize?${params.toString()}`
    );
  } catch (error) {
    console.error("Slack OAuth start failed:", error);

    res.status(500).json({
      success: false,
      message: "Unable to start Slack authorization",
    });
  }
});

// Slack sends the user back here after authorization.
router.get("/callback", async (req, res) => {
  try {
    const state =
      typeof req.query.state === "string" ? req.query.state : "";

    const code =
      typeof req.query.code === "string" ? req.query.code : "";

    const oauthError =
      typeof req.query.error === "string" ? req.query.error : "";

    if (!state) {
      res.status(400).send("Missing OAuth state");
      return;
    }

    const stateKey = `slack:oauth:state:${state}`;

    const userId = await redis.eval(
      consumeStateScript,
      1,
      stateKey
    );

    if (typeof userId !== "string" || !userId) {
      res.status(400).send("Invalid or expired OAuth state. Try again.");
      return;
    }

    if (oauthError) {
      res.status(400).send("Slack authorization was not granted.");
      return;
    }

    if (!code) {
      res.status(400).send("Missing Slack authorization code");
      return;
    }

    if (
      !env.SLACK_CLIENT_ID ||
      !env.SLACK_CLIENT_SECRET ||
      !env.SLACK_REDIRECT_URI
    ) {
      res.status(503).send("Slack OAuth is not configured");
      return;
    }

    const tokenParams = new URLSearchParams({
      client_id: env.SLACK_CLIENT_ID,
      client_secret: env.SLACK_CLIENT_SECRET,
      code,
      redirect_uri: env.SLACK_REDIRECT_URI,
    });

    const tokenResponse = await fetch(
      "https://slack.com/api/oauth.v2.access",
      {
        method: "POST",
        headers: {
          "Content-Type": "application/x-www-form-urlencoded",
        },
        body: tokenParams.toString(),
        signal: AbortSignal.timeout(15000),
      }
    );

    if (!tokenResponse.ok) {
      throw new Error(
        `Slack token exchange returned HTTP ${tokenResponse.status}`
      );
    }

    const tokenData = (await tokenResponse.json()) as {
      ok?: boolean;
      error?: string;
      access_token?: string;
      team?: {
        id?: string;
        name?: string;
      };
      incoming_webhook?: {
        url?: string;
        channel_id?: string;
        channel?: string;
      };
    };

    if (!tokenData.ok || !tokenData.access_token) {
      throw new Error(tokenData.error || "Slack authorization failed");
    }

    const webhookUrl = tokenData.incoming_webhook?.url;
    const channelId = tokenData.incoming_webhook?.channel_id;

    if (!webhookUrl && !channelId) {
      throw new Error(
        "Slack did not return a notification channel. Check incoming-webhook permission."
      );
    }

    if (webhookUrl) {
      const parsedUrl = new URL(webhookUrl);

      if (parsedUrl.hostname !== "hooks.slack.com") {
        throw new Error("Slack returned an unexpected webhook host");
      }
    }

    await prisma.slackConnection.upsert({
      where: { userId },
      update: {
        accessToken: encryptToken(tokenData.access_token),
        webhookUrl: webhookUrl ? encryptToken(webhookUrl) : null,
        teamId: tokenData.team?.id ?? null,
        teamName: tokenData.team?.name ?? null,
        channelId: channelId ?? null,
        connectedAt: new Date(),
      },
      create: {
        userId,
        accessToken: encryptToken(tokenData.access_token),
        webhookUrl: webhookUrl ? encryptToken(webhookUrl) : null,
        teamId: tokenData.team?.id ?? null,
        teamName: tokenData.team?.name ?? null,
        channelId: channelId ?? null,
      },
    });

    res.redirect(`${env.FRONTEND_URL}/?slack=connected`);
  } catch (error) {
    console.error(
      "Slack OAuth callback failed:",
      error instanceof Error ? error.message : "Unknown error"
    );

    res.status(500).send(
      "Unable to complete Slack connection. Check the backend logs."
    );
  }
});

// Check whether the demo user has connected Slack.
router.get("/status", async (req, res) => {
  try {
    const userId = req.user!.id;

    const connection = await prisma.slackConnection.findUnique({
      where: { userId: req.user!.id },
      select: {
        teamName: true,
        channelId: true,
        connectedAt: true,
      },
    });

    res.json({
      success: true,
      connected: Boolean(connection),
      connection,
    });
  } catch (error) {
    console.error("Slack status error:", error);

    res.status(500).json({
      success: false,
      message: "Unable to check Slack connection",
    });
  }
});

// Send a manual test notification.
router.post("/test", async (req, res) => {
  try {
    const userId = req.user!.id;

    const result = await sendSlackNotification(
      userId,
      "ReachFlow test notification: Slack is successfully connected!"
    );

    res.status(result.success ? 200 : 400).json(result);
  } catch (error) {
    console.error("Slack test notification error:", error);

    res.status(500).json({
      success: false,
      message: "Unable to test Slack notification",
    });
  }
});

export default router;



