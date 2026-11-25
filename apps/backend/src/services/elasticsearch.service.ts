import { elasticsearch } from "../config/elasticsearch";

const INDEX_NAME = "reachflow-emails";

export interface EmailSearchDocument {
  emailId: string;
  recipient: string;
  subject: string;
  body: string;
  senderId: string;
  status: string;
  sentAt: string;
}

export async function indexEmail(document: EmailSearchDocument) {
  await elasticsearch.index({
    index: INDEX_NAME,
    id: document.emailId,
    document,
    refresh: "wait_for",
  });
}

export async function searchEmails(query: string) {
  const result = await elasticsearch.search<EmailSearchDocument>({
    index: INDEX_NAME,
    query: {
      multi_match: {
        query,
        fields: ["recipient", "subject", "body"],
        operator: "and",
      },
    },
    size: 50,
  });

  return result.hits.hits
    .filter((hit) => hit._source !== undefined)
    .map((hit) => hit._source);
}

export async function syncSentEmails() {
  const { prisma } = await import("../config/database");

  const emails = await prisma.email.findMany({
    where: { status: "SENT" },
    select: {
      id: true,
      recipient: true,
      subject: true,
      body: true,
      senderId: true,
      status: true,
      sentAt: true,
    },
  });

  for (const email of emails) {
    await indexEmail({
      emailId: email.id,
      recipient: email.recipient,
      subject: email.subject,
      body: email.body,
      senderId: email.senderId,
      status: email.status,
      sentAt: (email.sentAt ?? new Date()).toISOString(),
    });
  }

  console.log(`[Elasticsearch] Indexed ${emails.length} sent emails`);
}
