
import nodemailer from "nodemailer";
import type { Transporter } from "nodemailer";
import { env } from "../config/env";

let transporterPromise: Promise<Transporter> | null = null;

const wait = (ms: number) =>
  new Promise((resolve) => setTimeout(resolve, ms));

async function createEtherealTransporter(): Promise<Transporter> {
  let lastError: unknown;

  // Retry temporary Ethereal API/network failures.
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      console.log(`Creating Ethereal account (attempt ${attempt}/3)...`);

      const account = await nodemailer.createTestAccount();

      console.log("Ethereal test account created:", account.user);

      return nodemailer.createTransport({
        host: "smtp.ethereal.email",
        port: 587,
        secure: false,
        auth: {
          user: account.user,
          pass: account.pass,
        },
      });
    } catch (error) {
      lastError = error;

      console.error(
        `Ethereal account creation failed (attempt ${attempt}/3):`,
        error
      );

      if (attempt < 3) {
        await wait(attempt * 2000);
      }
    }
  }

  throw lastError instanceof Error
    ? lastError
    : new Error("Unable to create Ethereal test account");
}

async function getTransporter(): Promise<Transporter> {
  if (!transporterPromise) {
    transporterPromise = (async () => {
      if (env.SMTP_HOST && env.SMTP_USER && env.SMTP_PASS) {
        return nodemailer.createTransport({
          host: env.SMTP_HOST,
          port: env.SMTP_PORT,
          secure: env.SMTP_PORT === 465,
          auth: {
            user: env.SMTP_USER,
            pass: env.SMTP_PASS,
          },
        });
      }

      return createEtherealTransporter();
    })().catch((error) => {
      // Allow a future email to retry transporter creation.
      transporterPromise = null;
      throw error;
    });
  }

  return transporterPromise;
}

export async function sendEmail(
  to: string,
  subject: string,
  body: string
) {
  const transporter = await getTransporter();

  const info = await transporter.sendMail({
    from: env.EMAIL_FROM,
    to,
    subject,
    text: body,
    html: body.replace(/\n/g, "<br>"),
  });

  const previewUrl = nodemailer.getTestMessageUrl(info);

  if (previewUrl) {
    console.log(`Ethereal email preview: ${previewUrl}`);
  }

  return {
    messageId: info.messageId,
    previewUrl: previewUrl || null,
  };
}
