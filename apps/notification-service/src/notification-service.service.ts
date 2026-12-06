import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { PrismaService } from 'libs/prisma';
import { PaginationQueryDto, buildPaginatedResponse } from 'libs/common';
import { FirebaseService } from './firebase.service';
import { EmailService } from './email.service';

@Injectable()
export class NotificationService {
  private readonly logger = new Logger(NotificationService.name);

  constructor(
    private prisma: PrismaService,
    private firebase: FirebaseService,
    private emailService: EmailService,
  ) {}

  // ─────────────────────────────────────────────────────────────
  // FCM TOKEN REGISTRATION
  // ─────────────────────────────────────────────────────────────

  /**
   * Called when a user logs in / the app starts up.
   * Saves the FCM device token so we know where to push.
   * Updates BOTH Profile and RiderProfile to prevent out-of-sync queries.
   */
  async registerFcmToken(userId: string, fcmToken: string, role: string) {
    if (!fcmToken) return { ok: true };

    const token = fcmToken.trim();

    // Update both profile and riderProfile for seamless lookups
    await Promise.all([
      this.prisma.profile
        .updateMany({
          where: { userId },
          data: { fcmToken: token },
        })
        .catch((e) => this.logger.warn(`Failed to update profile fcmToken: ${e.message}`)),
      this.prisma.riderProfile
        .updateMany({
          where: { userId },
          data: { fcmToken: token },
        })
        .catch((e) => this.logger.warn(`Failed to update riderProfile fcmToken: ${e.message}`)),
    ]);

    // Subscribe to both specific role topic AND general "all" broadcast topic
    const roleTopic = role === 'RIDER' ? 'riders' : 'customers';
    await Promise.all([
      this.firebase.subscribeToTopic(token, roleTopic),
      this.firebase.subscribeToTopic(token, 'all'),
    ]);

    this.logger.log(`FCM token registered for user ${userId} (role: ${role || 'CUSTOMER'})`);
    return { ok: true, message: 'FCM token registered successfully' };
  }

  /**
   * Remove/clear FCM token when a user logs out.
   */
  async removeFcmToken(userId: string) {
    await Promise.all([
      this.prisma.profile
        .updateMany({
          where: { userId },
          data: { fcmToken: null },
        })
        .catch(() => {}),
      this.prisma.riderProfile
        .updateMany({
          where: { userId },
          data: { fcmToken: null },
        })
        .catch(() => {}),
    ]);
    this.logger.log(`FCM token cleared for user ${userId}`);
    return { ok: true, message: 'FCM token cleared successfully' };
  }

  /**
   * Resolve the FCM token for a given user ID.
   * Checks both Profile and RiderProfile.
   */
  private async getFcmToken(userId: string): Promise<string | null> {
    // Check Profile first (customers / admins)
    const profile = await this.prisma.profile.findUnique({
      where: { userId },
      select: { fcmToken: true },
    });
    if (profile?.fcmToken && profile.fcmToken.trim().length > 0) {
      return profile.fcmToken.trim();
    }

    // Try RiderProfile
    const riderProfile = await this.prisma.riderProfile.findUnique({
      where: { userId },
      select: { fcmToken: true },
    });
    if (riderProfile?.fcmToken && riderProfile.fcmToken.trim().length > 0) {
      return riderProfile.fcmToken.trim();
    }

    return null;
  }

  // ─────────────────────────────────────────────────────────────
  // SEND NOTIFICATION
  // ─────────────────────────────────────────────────────────────

  /**
   * Core method: persists the notification to DB, sends Firebase push,
   * and dispatches email if requested.
   */
  async sendNotification(
    userId: string,
    title: string,
    message: string,
    type: string = 'GENERAL',
    data?: Record<string, string>,
  ) {
    const notifType = type || 'GENERAL';
    this.logger.log(
      `Dispatching Notification [${notifType}] to user ${userId} → "${title}"`,
    );

    // 1. Persist to DB
    const notification = await this.prisma.notification.create({
      data: {
        userId,
        title,
        message,
        type: notifType,
        status: 'SENT',
      },
    });

    // 2. Push via Firebase (non-blocking — failure never crashes the flow)
    try {
      const fcmToken = await this.getFcmToken(userId);
      if (fcmToken) {
        const pushData: Record<string, string> = {
          notificationId: notification.id,
          type: notifType,
          ...(data || {}),
        };
        const sent = await this.firebase.sendToToken(fcmToken, title, message, pushData);
        if (!sent) {
          // Token likely expired — clear it from DB
          await this.prisma.profile
            .updateMany({ where: { userId, fcmToken }, data: { fcmToken: null } })
            .catch(() => {});
          await this.prisma.riderProfile
            .updateMany({ where: { userId, fcmToken }, data: { fcmToken: null } })
            .catch(() => {});
        }
      } else {
        this.logger.debug(`No FCM token for user ${userId} — in-app only`);
      }
    } catch (err: any) {
      this.logger.warn(`FCM push attempt failed for ${userId}: ${err.message}`);
    }

    // 3. Email dispatch if type is EMAIL or requested via data.sendEmail
    if (notifType === 'EMAIL' || data?.sendEmail === 'true') {
      try {
        let recipientEmail = data?.email || data?.to;
        if (!recipientEmail) {
          const userRecord = await this.prisma.user.findUnique({
            where: { id: userId },
            select: { email: true },
          });
          recipientEmail = userRecord?.email;
        }
        if (recipientEmail) {
          await this.emailService.sendEmail(recipientEmail, title, message);
        }
      } catch (err: any) {
        this.logger.warn(`Email notification dispatch failed for ${userId}: ${err.message}`);
      }
    }

    return notification;
  }

  /**
   * Direct email dispatch.
   */
  async sendEmailNotification(to: string, subject: string, message: string, html?: string) {
    const success = await this.emailService.sendEmail(to, subject, message, html);
    return {
      success,
      to,
      subject,
      message: success ? 'Email dispatched successfully' : 'Failed to dispatch email',
    };
  }

  /**
   * Broadcast a notification to ALL riders, ALL customers, or ALL users via FCM topic.
   */
  async broadcastToTopic(
    topic: 'riders' | 'customers' | 'all',
    title: string,
    message: string,
    type: string = 'BROADCAST',
    data?: Record<string, string>,
  ) {
    const notifType = type || 'BROADCAST';
    await this.firebase.sendToTopic(topic, title, message, {
      type: notifType,
      ...(data || {}),
    });

    // Persist broadcast record in notification history
    return this.prisma.notification.create({
      data: {
        userId: `BROADCAST:${topic}`,
        title,
        message,
        type: notifType,
        status: 'SENT',
      },
    });
  }

  // ─────────────────────────────────────────────────────────────
  // QUERY / READ
  // ─────────────────────────────────────────────────────────────

  async getNotificationHistory(
    userId: string,
    query: PaginationQueryDto & { userId?: string },
    userRole?: string,
  ) {
    const page = Number(query.page) || 1;
    const limit = Number(query.limit) || 20;
    const skip = (page - 1) * limit;

    const where: any = {};
    if (userId !== 'ALL') {
      const broadcastTargets = ['BROADCAST:all'];
      if (userRole === 'RIDER') {
        broadcastTargets.push('BROADCAST:riders');
      } else {
        broadcastTargets.push('BROADCAST:customers');
      }
      where.OR = [{ userId }, { userId: { in: broadcastTargets } }];
    } else if (query.userId) {
      where.userId = query.userId;
    }

    if (query.type) {
      where.type = query.type.toUpperCase();
    }
    if (query.status) {
      where.status = query.status.toUpperCase();
    }
    if (query.startDate || query.endDate) {
      where.createdAt = {};
      if (query.startDate) where.createdAt.gte = new Date(query.startDate);
      if (query.endDate) where.createdAt.lte = new Date(query.endDate);
    }

    const orderBy: any = {};
    orderBy[query.sort || 'createdAt'] = query.order || 'desc';

    const [notifications, total] = await Promise.all([
      this.prisma.notification.findMany({ where, skip, take: limit, orderBy }),
      this.prisma.notification.count({ where }),
    ]);

    // Enrich notifications with user names and emails
    const directUserIds = Array.from(
      new Set(
        notifications
          .map((n) => n.userId)
          .filter((uid) => uid && !uid.startsWith('BROADCAST:')),
      ),
    );

    const userMap = new Map<string, { name: string; email: string }>();
    if (directUserIds.length > 0) {
      try {
        const [users, profiles] = await Promise.all([
          this.prisma.user.findMany({
            where: { id: { in: directUserIds } },
            select: { id: true, email: true },
          }),
          this.prisma.profile.findMany({
            where: { userId: { in: directUserIds } },
            select: { userId: true, firstName: true, lastName: true },
          }),
        ]);
        const emailMap = new Map(users.map((u) => [u.id, u.email]));
        for (const p of profiles) {
          const fullName = `${p.firstName || ''} ${p.lastName || ''}`.trim();
          userMap.set(p.userId, {
            name: fullName || emailMap.get(p.userId) || 'User',
            email: emailMap.get(p.userId) || '',
          });
        }
        for (const u of users) {
          if (!userMap.has(u.id)) {
            userMap.set(u.id, { name: u.email, email: u.email });
          }
        }
      } catch (err: any) {
        this.logger.warn(`Could not enrich notification users: ${err.message}`);
      }
    }

    const formattedNotifications = notifications.map((n) => {
      let userName = 'User';
      let userEmail = '';
      if (n.userId.startsWith('BROADCAST:')) {
        const topic = n.userId.replace('BROADCAST:', '');
        userName = `Broadcast (${topic.toUpperCase()})`;
      } else {
        const u = userMap.get(n.userId);
        if (u) {
          userName = u.name;
          userEmail = u.email;
        }
      }
      return {
        ...n,
        userName,
        userEmail,
      };
    });

    return buildPaginatedResponse(formattedNotifications, total, page, limit);
  }

  async getNotificationById(notificationId: string, userId: string) {
    const notification = await this.prisma.notification.findUnique({
      where: { id: notificationId },
    });
    if (!notification) {
      throw new NotFoundException('Notification not found');
    }
    if (
      userId !== 'ALL' &&
      notification.userId !== userId &&
      !notification.userId.startsWith('BROADCAST:')
    ) {
      throw new NotFoundException('Notification not found');
    }
    return notification;
  }

  async markAsRead(notificationId: string, userId: string) {
    const notification = await this.prisma.notification.findUnique({
      where: { id: notificationId },
    });
    if (!notification) {
      throw new NotFoundException('Notification not found');
    }
    if (
      notification.userId !== userId &&
      !notification.userId.startsWith('BROADCAST:')
    ) {
      throw new NotFoundException('Notification not found');
    }
    return this.prisma.notification.update({
      where: { id: notificationId },
      data: { status: 'READ' },
    });
  }

  async markAllAsRead(userId: string) {
    return this.prisma.notification.updateMany({
      where: { userId, status: 'SENT' },
      data: { status: 'READ' },
    });
  }

  async deleteNotification(notificationId: string, userId: string) {
    const notification = await this.prisma.notification.findUnique({
      where: { id: notificationId },
    });
    if (!notification) {
      throw new NotFoundException('Notification not found');
    }
    if (
      userId !== 'ALL' &&
      notification.userId !== userId &&
      !notification.userId.startsWith('BROADCAST:')
    ) {
      throw new NotFoundException('Notification not found');
    }
    await this.prisma.notification.delete({
      where: { id: notificationId },
    });
    return { success: true, message: 'Notification deleted successfully', id: notificationId };
  }

  async getUnreadCount(userId: string): Promise<number> {
    return this.prisma.notification.count({
      where: { userId, status: 'SENT' },
    });
  }
}
