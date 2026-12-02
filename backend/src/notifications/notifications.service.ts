import { Injectable, NotFoundException } from '@nestjs/common';
import { AccountStatus, NotificationType } from '@prisma/client';
import {
  buildPagination,
  paginatedResponse,
  type PaginationQueryDto,
} from '../common/dto/pagination-query.dto';
import { PrismaService } from '../prisma/prisma.service';
import type { UpdateNotificationPreferenceDto } from './dto/update-notification-preference.dto';

export interface NotifyUserInput {
  userId: string;
  type: NotificationType;
  title: string;
  body: string;
  link?: string;
}

@Injectable()
export class NotificationsService {
  constructor(private readonly prisma: PrismaService) {}

  async listForUser(userId: string, query: PaginationQueryDto) {
    const { page, limit, skip, take } = buildPagination(
      query.page,
      query.limit,
    );

    const [items, total, unreadCount] = await Promise.all([
      this.prisma.notification.findMany({
        where: { userId },
        orderBy: { createdAt: 'desc' },
        skip,
        take,
      }),
      this.prisma.notification.count({ where: { userId } }),
      this.prisma.notification.count({ where: { userId, isRead: false } }),
    ]);

    return {
      ...paginatedResponse(items, total, page, limit),
      unreadCount,
    };
  }

  async markAsRead(userId: string, notificationId: string) {
    const existing = await this.prisma.notification.findFirst({
      where: { id: notificationId, userId },
    });
    if (!existing) {
      throw new NotFoundException('Notification introuvable.');
    }

    return this.prisma.notification.update({
      where: { id: notificationId },
      data: { isRead: true, readAt: existing.readAt ?? new Date() },
    });
  }

  async markAllAsRead(userId: string) {
    const result = await this.prisma.notification.updateMany({
      where: { userId, isRead: false },
      data: { isRead: true, readAt: new Date() },
    });
    return { updatedCount: result.count };
  }

  async getPreferences(userId: string) {
    return this.prisma.notificationPreference.upsert({
      where: { userId },
      update: {},
      create: { userId },
    });
  }

  async updatePreferences(
    userId: string,
    dto: UpdateNotificationPreferenceDto,
  ) {
    return this.prisma.notificationPreference.upsert({
      where: { userId },
      update: { ...dto },
      create: { userId, ...dto },
    });
  }

  async notifyUser(input: NotifyUserInput): Promise<void> {
    const pref = await this.prisma.notificationPreference.findUnique({
      where: { userId: input.userId },
    });

    if (pref && !this.isAllowedByPreference(input.type, pref)) {
      return;
    }

    await this.prisma.notification.create({
      data: {
        userId: input.userId,
        type: input.type,
        title: input.title,
        body: input.body,
        link: input.link ?? null,
      },
    });
  }

  async broadcastOfficialAnnouncement(
    title: string,
    body: string,
    link: string,
    excludeUserId?: string,
  ): Promise<void> {
    const recipients = await this.prisma.user.findMany({
      where: {
        status: AccountStatus.ACTIVE,
        ...(excludeUserId ? { id: { not: excludeUserId } } : {}),
        OR: [
          { notificationPreference: null },
          { notificationPreference: { officialAnnouncements: true } },
        ],
      },
      select: { id: true },
    });

    if (recipients.length === 0) {
      return;
    }

    await this.prisma.notification.createMany({
      data: recipients.map((u) => ({
        userId: u.id,
        type: NotificationType.OFFICIAL_ANNOUNCEMENT,
        title,
        body,
        link,
      })),
    });
  }

  private isAllowedByPreference(
    type: NotificationType,
    pref: {
      officialAnnouncements: boolean;
      academicUpdates: boolean;
      eventReminders: boolean;
      commentReplies: boolean;
    },
  ): boolean {
    switch (type) {
      case NotificationType.OFFICIAL_ANNOUNCEMENT:
        return pref.officialAnnouncements;
      case NotificationType.DOCUMENT_VALIDATED:
      case NotificationType.DOCUMENT_REJECTED:
        return pref.academicUpdates;
      case NotificationType.EVENT_REMINDER:
        return pref.eventReminders;
      case NotificationType.POST_COMMENT:
        return pref.commentReplies;
      case NotificationType.REPORT_UPDATED:
      case NotificationType.SYSTEM:
        return true;
    }
  }
}
