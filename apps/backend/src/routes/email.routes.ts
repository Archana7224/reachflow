import { EmailStatus } from "@prisma/client";
import { Router, type Request } from "express";
import { requireAuth } from "../middleware/auth";
import { z } from "zod";
import { prisma } from "../config/database";
import { emailQueue } from "../queue/email.queue";
import { searchEmails } from "../services/elasticsearch.service";

const router = Router();
router.use(requireAuth);



const scheduleSchema = z.object({
  senderEmail: z.string().email(),
  senderName: z.string().optional(),
  recipients: z.array(z.string().email()).min(1).max(500),
  subject: z.string().min(1).max(500),
  body: z.string().min(1),
  scheduledAt: z.string().datetime().optional(),
  hourlyLimit: z.number().int().min(1).max(10000).optional(),
  minDelayMs: z.number().int().min(0).max(3600000).optional(),
});

const paginationSchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  q: z.string().trim().max(200).optional(),
});

async function getAuthenticatedUser(req: Request) {
  const userId = req.user?.id;

  if (!userId) {
    return null;
  }

  return prisma.user.findUnique({
    where: { id: userId },
  });
}

// GET /api/emails/campaigns
router.get("/campaigns", async (req, res) => {
  try {
    const parsed = paginationSchema.safeParse(req.query);

    if (!parsed.success) {
      res.status(400).json({
        success: false,
        message: "Invalid pagination or search parameters",
      });
      return;
    }

    const { page, limit, q } = parsed.data;
    const user = await getAuthenticatedUser(req);

    if (!user) {
      res.json({
        success: true,
        campaigns: [],
        pagination: { page, limit, total: 0, totalPages: 0 },
      });
      return;
    }

    const where = {
      userId: user.id,
      ...(q
        ? {
            OR: [
              { name: { contains: q, mode: "insensitive" as const } },
              {
                sender: {
                  email: { contains: q, mode: "insensitive" as const },
                },
              },
            ],
          }
        : {}),
    };

    const [campaigns, total] = await Promise.all([
      prisma.campaign.findMany({
        where,
        include: {
          sender: {
            select: { email: true, name: true },
          },
          _count: {
            select: { emails: true },
          },
          emails: {
            select: { status: true },
          },
        },
        orderBy: { createdAt: "desc" },
        skip: (page - 1) * limit,
        take: limit,
      }),
      prisma.campaign.count({ where }),
    ]);

    res.json({
      success: true,
      campaigns: campaigns.map((campaign) => {
        const sentCount = campaign.emails.filter(
          (email) => email.status === "SENT"
        ).length;

        const failedCount = campaign.emails.filter(
          (email) => email.status === "FAILED"
        ).length;

        const pendingCount = campaign.emails.filter((email) =>
          ["SCHEDULED", "QUEUED", "SENDING"].includes(email.status)
        ).length;

        const completedCount = sentCount + failedCount;

        let status = campaign.status;

        if (status !== "PAUSED" && status !== "DRAFT") {
          if (pendingCount === 0 && completedCount > 0) {
            status =
              failedCount === campaign.totalEmails
                ? "FAILED"
                : "COMPLETED";
          } else if (
            campaign.emails.some((email) =>
              ["QUEUED", "SENDING"].includes(email.status)
            )
          ) {
            status = "PROCESSING";
          }
        }

        return {
          id: campaign.id,
          name: campaign.name,
          status,
          sender: campaign.sender,
          totalEmails: campaign.totalEmails,
          emailCount: campaign._count.emails,
          sentCount,
          failedCount,
          pendingCount,
          scheduledAt: campaign.scheduledAt,
          createdAt: campaign.createdAt,
        };
      }),
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.ceil(total / limit),
      },
    });
  } catch (error) {
    console.error("Get campaigns error:", error);
    res.status(500).json({
      success: false,
      message: "Unable to retrieve campaigns",
    });
  }
});

// GET /api/emails/scheduled
router.get("/scheduled", async (req, res) => {
  try {
    const parsed = paginationSchema.safeParse(req.query);

    if (!parsed.success) {
      res.status(400).json({
        success: false,
        message: "Invalid pagination or search parameters",
      });
      return;
    }

    const { page, limit, q } = parsed.data;
    const user = await getAuthenticatedUser(req);

    if (!user) {
      res.json({
        success: true,
        emails: [],
        pagination: { page, limit, total: 0, totalPages: 0 },
      });
      return;
    }

    const where = {
      sender: { userId: user.id },
      status: {
        in: [
          EmailStatus.SCHEDULED,
          EmailStatus.QUEUED,
          EmailStatus.SENDING,
        ],
      },
      ...(q
        ? {
            OR: [
              { recipient: { contains: q, mode: "insensitive" as const } },
              { subject: { contains: q, mode: "insensitive" as const } },
              {
                campaign: {
                  name: { contains: q, mode: "insensitive" as const },
                },
              },
            ],
          }
        : {}),
    };

    const [emails, total] = await Promise.all([
      prisma.email.findMany({
        where,
        include: {
          sender: { select: { email: true, name: true } },
          campaign: { select: { id: true, name: true } },
        },
        orderBy: { scheduledAt: "asc" },
        skip: (page - 1) * limit,
        take: limit,
      }),
      prisma.email.count({ where }),
    ]);

    res.json({
      success: true,
      emails,
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.ceil(total / limit),
      },
    });
  } catch (error) {
    console.error("Get scheduled emails error:", error);
    res.status(500).json({
      success: false,
      message: "Unable to retrieve scheduled emails",
    });
  }
});

// GET /api/emails/sent
router.get("/sent", async (req, res) => {
  try {
    const parsed = paginationSchema.safeParse(req.query);

    if (!parsed.success) {
      res.status(400).json({
        success: false,
        message: "Invalid pagination or search parameters",
      });
      return;
    }

    const { page, limit, q } = parsed.data;
    const user = await getAuthenticatedUser(req);

    if (!user) {
      res.json({
        success: true,
        emails: [],
        pagination: { page, limit, total: 0, totalPages: 0 },
      });
      return;
    }

    const where = {
      sender: { userId: user.id },
      status: "SENT" as const,
      ...(q
        ? {
            OR: [
              { recipient: { contains: q, mode: "insensitive" as const } },
              { subject: { contains: q, mode: "insensitive" as const } },
              {
                campaign: {
                  name: { contains: q, mode: "insensitive" as const },
                },
              },
            ],
          }
        : {}),
    };

    const [emails, total] = await Promise.all([
      prisma.email.findMany({
        where,
        include: {
          sender: { select: { email: true, name: true } },
          campaign: { select: { id: true, name: true } },
        },
        orderBy: { sentAt: "desc" },
        skip: (page - 1) * limit,
        take: limit,
      }),
      prisma.email.count({ where }),
    ]);

    res.json({
      success: true,
      emails,
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.ceil(total / limit),
      },
    });
  } catch (error) {
    console.error("Get sent emails error:", error);
    res.status(500).json({
      success: false,
      message: "Unable to retrieve sent emails",
    });
  }
});
// GET /api/emails/search?q=keyword
router.get("/search", async (req, res) => {
  try {
    const parsed = z.object({
      q: z.string().trim().min(1).max(200),
    }).safeParse(req.query);

    if (!parsed.success) {
      res.status(400).json({
        success: false,
        message: "Enter a valid search query",
      });
      return;
    }

    const results = await searchEmails(parsed.data.q);

    res.json({
      success: true,
      total: results.length,
      emails: results,
    });
  } catch (error) {
    console.error("Email search error:", error);

    res.status(500).json({
      success: false,
      message: "Unable to search emails",
    });
  }
});
// POST /api/emails/schedule
router.post("/schedule", async (req, res) => {
  try {
    const parsed = scheduleSchema.safeParse(req.body);

    if (!parsed.success) {
      res.status(400).json({
        success: false,
        message: "Invalid request",
        errors: parsed.error.flatten(),
      });
      return;
    }

    const data = parsed.data;
    const scheduledAt = data.scheduledAt
      ? new Date(data.scheduledAt)
      : new Date();

    if (Number.isNaN(scheduledAt.getTime())) {
      res.status(400).json({
        success: false,
        message: "Invalid scheduled date",
      });
      return;
    }

    const user = await getAuthenticatedUser(req);

    if (!user) {
      res.status(401).json({
        success: false,
        message: "Authentication required",
      });
      return;
    }

    const sender = await prisma.sender.upsert({
      where: {
        userId_email: {
          userId: user.id,
          email: data.senderEmail,
        },
      },
      update: {
        name: data.senderName,
        hourlyLimit: data.hourlyLimit,
        minDelayMs: data.minDelayMs,
      },
      create: {
        userId: user.id,
        email: data.senderEmail,
        name: data.senderName,
        hourlyLimit: data.hourlyLimit ?? 100,
        minDelayMs: data.minDelayMs ?? 1000,
      },
    });

    const campaign = await prisma.campaign.create({
      data: {
        userId: user.id,
        senderId: sender.id,
        name: `Campaign ${new Date().toISOString()}`,
        status: "SCHEDULED",
        totalEmails: data.recipients.length,
        scheduledAt,
      },
    });

    const createdEmails = [];

    for (const recipient of data.recipients) {
      const email = await prisma.email.create({
        data: {
          campaignId: campaign.id,
          senderId: sender.id,
          recipient,
          subject: data.subject,
          body: data.body,
          scheduledAt,
          status: "SCHEDULED",
        },
      });

      createdEmails.push(email);
    }

    for (const email of createdEmails) {
      const delay = Math.max(0, scheduledAt.getTime() - Date.now());

      await emailQueue.add(
        "send-email",
        { emailId: email.id },
        {
          jobId: email.id,
          delay,
        }
      );

      await prisma.email.update({
        where: { id: email.id },
        data: { jobId: email.id },
      });
    }

    res.status(201).json({
      success: true,
      message: "Email campaign scheduled successfully",
      campaignId: campaign.id,
      totalEmails: createdEmails.length,
      scheduledAt,
      emails: createdEmails.map((email) => ({
        id: email.id,
        recipient: email.recipient,
        status: email.status,
      })),
    });
  } catch (error) {
    console.error("Schedule email error:", error);

    res.status(500).json({
      success: false,
      message: "Unable to schedule emails",
    });
  }
});

export default router;


