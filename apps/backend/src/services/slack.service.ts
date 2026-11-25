
import { WebClient } from "@slack/web-api";
import { prisma } from "../config/database";
import { decryptToken } from "./token-encryption";

interface SlackSendResult {
  success: boolean;
  message: string;
}

export async function sendSlackNotification(
  userId: string,
  message: string
): Promise<SlackSendResult> {
  try {
    const connection = await prisma.slackConnection.findUnique({
      where: { userId },
    });

    if (!connection) {
      return {
        success: false,
        message: "Slack is not connected",
      };
    }

    // Prefer the encrypted incoming webhook URL.
    if (connection.webhookUrl) {
      const webhookUrl = decryptToken(connection.webhookUrl);
      const parsedUrl = new URL(webhookUrl);

      // Prevent requests to arbitrary hosts.
      if (parsedUrl.hostname !== "hooks.slack.com") {
        throw new Error("Invalid Slack webhook host");
      }

      const response = await fetch(webhookUrl, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ text: message }),
        signal: AbortSignal.timeout(10000),
      });

      if (!response.ok) {
        throw new Error(`Slack webhook returned HTTP ${response.status}`);
      }

      const responseText = await response.text();

      if (responseText.trim() !== "ok") {
        throw new Error("Slack rejected the notification");
      }

      return {
        success: true,
        message: "Slack notification sent",
      };
    }

    // Fallback: use the encrypted bot token.
    if (connection.channelId) {
      const token = decryptToken(connection.accessToken);
      const client = new WebClient(token);

      await client.chat.postMessage({
        channel: connection.channelId,
        text: message,
      });

      return {
        success: true,
        message: "Slack notification sent",
      };
    }

    return {
      success: false,
      message: "Slack connection has no notification channel",
    };
  } catch (error) {
    const errorMessage =
      error instanceof Error ? error.message : "Unknown Slack error";

    // Slack failures must never crash the email worker.
    console.error("Slack notification failed:", errorMessage);

    return {
      success: false,
      message: "Unable to send Slack notification",
    };
  }
}
