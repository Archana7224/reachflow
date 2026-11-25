
import { Worker, DelayedError } from "bullmq";
import { redis } from "../config/redis";
import { prisma } from "../config/database";
import { env } from "../config/env";
import { sendEmail } from "../services/mailer";
import { reserveSendSlot } from "../services/rate-limiter";
import { sendSlackNotification } from "../services/slack.service";
import type { EmailJobData } from "../queue/email.queue";
import { indexEmail } from "../services/elasticsearch.service";

async function notifyHourlyLimit(
    userId: string,
    senderId: string,
    senderEmail: string,
    hourlyLimit: number,
    rateLimitedHour: number
) {
    try {
        // Only one notification per sender per exhausted hour.
        const notificationKey =
            `slack:rate-limit-notified:${senderId}:${rateLimitedHour}`;

        const shouldNotify = await redis.set(
            notificationKey,
            "1",
            "EX",
            172800,
            "NX"
        );

        if (shouldNotify !== "OK") {
            return;
        }

        const nextHour = new Date(
            (rateLimitedHour + 1) * 3600000
        );

        const message = [
            "⚠️ *ReachFlow: Hourly email limit reached*",
            "",
            `Sender: ${senderEmail}`,
            `Hourly limit: ${hourlyLimit} emails`,
            `Next available sending window: ${nextHour.toISOString()}`,
            "",
            "Remaining emails have been automatically rescheduled."
        ].join("\n");

        const result = await sendSlackNotification(userId, message);

        if (result.success) {
            console.log(
                `[Slack] Hourly limit notification sent for ${senderEmail}`
            );
        } else {
            console.warn(
                `[Slack] Notification not delivered: ${result.message}`
            );
        }
    } catch (error) {
        // Slack errors must never stop email processing.
        console.error(
            "[Slack] Rate-limit notification error:",
            error instanceof Error ? error.message : error
        );
    }
}

const worker = new Worker<EmailJobData>(
    "email-sending",
    async (job, token) => {
        const email = await prisma.email.findUnique({
            where: { id: job.data.emailId },
            include: { sender: true },
        });

        if (
            !email ||
            email.status === "SENT" ||
            email.status === "CANCELLED"
        ) {
            return;
        }

        const reservation = await reserveSendSlot(
            email.id,
            email.senderId,
            email.sender.hourlyLimit,
            email.sender.minDelayMs
        );

        const sendAt = reservation.sendAt;

        console.log(
            `[RateLimit] Email: ${email.id} | Sender: ${email.senderId} | ` +
            `Reserved: ${new Date(sendAt).toISOString()} | ` +
            `Current: ${new Date().toISOString()} | ` +
            `Wait: ${sendAt - Date.now()}ms | ` +
            `Quota exhausted: ${reservation.rateLimitedHour > 0}`
        );

        // Notify only when the hourly quota was actually exhausted.
        if (reservation.rateLimitedHour > 0) {
            await notifyHourlyLimit(
                email.sender.userId,
                email.senderId,
                email.sender.email,
                email.sender.hourlyLimit,
                reservation.rateLimitedHour
            );
        }

        // Move the job to its reserved time without failing it.
        if (sendAt > Date.now()) {
            await job.moveToDelayed(sendAt, token);

            console.log(
                `Email ${email.id} rescheduled to ${new Date(sendAt).toISOString()}`
            );

            throw new DelayedError();
        }

        const attemptNumber = email.attempts + 1;

        await prisma.email.update({
            where: { id: email.id },
            data: {
                status: "SENDING",
                attempts: { increment: 1 },
            },
        });

        try {
            const sendStartedAt = new Date();

            console.log(
                `[SMTP START] ${email.recipient} | ${sendStartedAt.toISOString()}`
            );

            const result = await sendEmail(
                email.recipient,
                email.subject,
                email.body
            );

            console.log(
                `[SMTP FINISHED] ${email.recipient} | ${new Date().toISOString()}`
            );

            await prisma.$transaction([
                prisma.email.update({
                    where: { id: email.id },
                    data: {
                        status: "SENT",
                        sentAt: new Date(),
                        messageId: result.messageId,
                        errorMessage: null,
                    },
                }),
                prisma.sendAttempt.create({
                    data: {
                        emailId: email.id,
                        attemptNumber,
                        status: "SENT",
                    },
                }),
            ]);
            try {
                await indexEmail({
                    emailId: email.id,
                    recipient: email.recipient,
                    subject: email.subject,
                    body: email.body,
                    senderId: email.senderId,
                    status: "SENT",
                    sentAt: new Date().toISOString(),
                });
            } catch (indexError) {
                console.error(
                    "[Elasticsearch] Indexing failed:",
                    indexError instanceof Error ? indexError.message : indexError
                );
            }
            console.log(`Email sent: ${email.recipient}`);
        } catch (error) {
            const message =
                error instanceof Error ? error.message : "Unknown email error";

            const maxAttempts = Number(job.opts.attempts ?? 1);
            const finalAttempt = job.attemptsMade + 1 >= maxAttempts;

            await prisma.$transaction([
                prisma.email.update({
                    where: { id: email.id },
                    data: {
                        status: finalAttempt ? "FAILED" : "QUEUED",
                        errorMessage: message,
                    },
                }),
                prisma.sendAttempt.create({
                    data: {
                        emailId: email.id,
                        attemptNumber,
                        status: "FAILED",
                        errorMessage: message,
                    },
                }),
            ]);

            throw error;
        }
    },
    {
        connection: redis,
        concurrency: env.WORKER_CONCURRENCY,
    }
);

worker.on("completed", (job) => {
    console.log(`Email job completed: ${job.id}`);
});

worker.on("failed", (job, error) => {
    console.error(`Email job failed: ${job?.id}`, error.message);
});

worker.on("error", (error) => {
    console.error("Email worker error:", error);
});

console.log(`Email worker started. Concurrency: ${env.WORKER_CONCURRENCY}`);
