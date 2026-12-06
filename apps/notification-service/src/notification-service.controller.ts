import {
  Controller,
  Post,
  Get,
  Delete,
  Patch,
  Body,
  Query,
  Param,
  UseGuards,
  BadRequestException,
} from '@nestjs/common';
import { NotificationService } from './notification-service.service';
import { AuthGuard } from 'libs/guards';
import { CurrentUser, Public } from 'libs/decorators';
import {
  ApiTags,
  ApiOperation,
  ApiBearerAuth,
  ApiParam,
} from '@nestjs/swagger';
import { PaginationQueryDto } from 'libs/common';
import {
  SendNotificationDto,
  BroadcastNotificationDto,
  RegisterFcmTokenDto,
  SendEmailNotificationDto,
} from 'libs/dto';

@ApiTags('Notifications')
@Controller('notifications')
export class NotificationServiceController {
  constructor(private readonly notificationService: NotificationService) {}

  // ─────────────────────────────────────────────────────────────
  // DISPATCH NOTIFICATIONS
  // ─────────────────────────────────────────────────────────────

  @Public()
  @Post()
  @ApiOperation({ summary: 'Dispatch a notification to a specific user (persists + FCM push + optional email)' })
  async sendNotification(@Body() dto: SendNotificationDto) {
    if (!dto.userId || !dto.title || !dto.message) {
      throw new BadRequestException('userId, title, and message are required');
    }
    return this.notificationService.sendNotification(
      dto.userId,
      dto.title,
      dto.message,
      dto.type || 'GENERAL',
      dto.data,
    );
  }

  @Public()
  @Post('broadcast')
  @ApiOperation({ summary: 'Broadcast a notification to a topic (riders, customers, or all)' })
  async broadcast(@Body() dto: BroadcastNotificationDto) {
    if (!dto.topic || !dto.title || !dto.message) {
      throw new BadRequestException('topic, title, and message are required');
    }
    return this.notificationService.broadcastToTopic(
      dto.topic,
      dto.title,
      dto.message,
      dto.type || 'BROADCAST',
      dto.data,
    );
  }

  @Public()
  @Post('email')
  @ApiOperation({ summary: 'Dispatch a transactional email notification directly' })
  async sendEmail(@Body() dto: SendEmailNotificationDto) {
    if (!dto.to || !dto.subject || !dto.message) {
      throw new BadRequestException('to, subject, and message are required');
    }
    return this.notificationService.sendEmailNotification(
      dto.to,
      dto.subject,
      dto.message,
      dto.html,
    );
  }

  // ─────────────────────────────────────────────────────────────
  // FCM DEVICE TOKEN REGISTRATION
  // ─────────────────────────────────────────────────────────────

  @Post('fcm-token')
  @UseGuards(AuthGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Register or refresh FCM device token for push notifications' })
  async registerFcmToken(
    @CurrentUser() user: any,
    @Body() dto: RegisterFcmTokenDto,
  ) {
    if (!dto?.fcmToken) {
      throw new BadRequestException('fcmToken is required');
    }
    return this.notificationService.registerFcmToken(
      user.sub || user.id,
      dto.fcmToken,
      user.role,
    );
  }

  @Delete('fcm-token')
  @UseGuards(AuthGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Unregister / clear FCM device token on user logout' })
  async removeFcmToken(@CurrentUser() user: any) {
    return this.notificationService.removeFcmToken(user.sub || user.id);
  }

  // ─────────────────────────────────────────────────────────────
  // USER-FACING NOTIFICATION MANAGEMENT
  // ─────────────────────────────────────────────────────────────

  @Get('me')
  @UseGuards(AuthGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: "Retrieve the current user's paginated notification history (including broadcasts)" })
  async getMyNotifications(
    @CurrentUser() user: any,
    @Query() query: PaginationQueryDto,
  ) {
    return this.notificationService.getNotificationHistory(
      user.sub || user.id,
      query,
      user.role,
    );
  }

  @Get('me/unread-count')
  @UseGuards(AuthGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Get count of unread notifications for the current user' })
  async getUnreadCount(@CurrentUser() user: any) {
    const count = await this.notificationService.getUnreadCount(user.sub || user.id);
    return { unreadCount: count };
  }

  @Patch('me/read-all')
  @UseGuards(AuthGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Mark all notifications as read for the current user' })
  async markAllAsRead(@CurrentUser() user: any) {
    return this.notificationService.markAllAsRead(user.sub || user.id);
  }

  @Get(':id')
  @UseGuards(AuthGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Retrieve a single notification by ID' })
  @ApiParam({ name: 'id', type: 'string' })
  async getNotificationById(@Param('id') id: string, @CurrentUser() user: any) {
    return this.notificationService.getNotificationById(id, user.sub || user.id);
  }

  @Patch(':id/read')
  @UseGuards(AuthGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Mark a single notification as read' })
  @ApiParam({ name: 'id', type: 'string' })
  async markAsRead(@Param('id') id: string, @CurrentUser() user: any) {
    return this.notificationService.markAsRead(id, user.sub || user.id);
  }

  @Delete(':id')
  @UseGuards(AuthGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Delete a single notification from history' })
  @ApiParam({ name: 'id', type: 'string' })
  async deleteNotification(@Param('id') id: string, @CurrentUser() user: any) {
    const callerId = user?.role === 'ADMIN' ? 'ALL' : (user.sub || user.id);
    return this.notificationService.deleteNotification(id, callerId);
  }

  // ─────────────────────────────────────────────────────────────
  // ADMIN NOTIFICATION LOG
  // ─────────────────────────────────────────────────────────────

  @Get()
  @Public()
  @ApiOperation({ summary: 'Internal/Admin: List all notifications system-wide (paginated & filterable)' })
  async getAllNotifications(@Query() query: PaginationQueryDto & { userId?: string }) {
    const targetUserId = query.userId || 'ALL';
    return this.notificationService.getNotificationHistory(targetUserId, query);
  }
}
