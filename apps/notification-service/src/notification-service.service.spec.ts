import { Test, TestingModule } from '@nestjs/testing';
import { NotificationService } from './notification-service.service';
import { FirebaseService } from './firebase.service';
import { EmailService } from './email.service';
import { PrismaService } from 'libs/prisma';

describe('NotificationService', () => {
  let service: NotificationService;
  let prisma: PrismaService;
  let firebase: FirebaseService;
  let email: EmailService;

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        NotificationService,
        {
          provide: PrismaService,
          useValue: {
            profile: {
              findUnique: jest.fn(),
              updateMany: jest.fn().mockResolvedValue({ count: 1 }),
            },
            riderProfile: {
              findUnique: jest.fn(),
              updateMany: jest.fn().mockResolvedValue({ count: 1 }),
            },
            user: {
              findUnique: jest.fn(),
            },
            notification: {
              create: jest.fn().mockImplementation(({ data }) =>
                Promise.resolve({
                  id: 'notif-uuid-1',
                  ...data,
                  createdAt: new Date(),
                }),
              ),
              findMany: jest.fn().mockResolvedValue([
                {
                  id: 'notif-uuid-1',
                  userId: 'user-123',
                  title: 'Order Delivered',
                  message: 'Package arrived safely',
                  type: 'ORDER_DELIVERED',
                  status: 'SENT',
                  createdAt: new Date(),
                },
              ]),
              count: jest.fn().mockResolvedValue(1),
              findUnique: jest.fn(),
              update: jest.fn().mockImplementation(({ where, data }) =>
                Promise.resolve({ id: where.id, ...data }),
              ),
              updateMany: jest.fn().mockResolvedValue({ count: 1 }),
              delete: jest.fn().mockResolvedValue({ id: 'notif-uuid-1' }),
            },
          },
        },
        {
          provide: FirebaseService,
          useValue: {
            sendToToken: jest.fn().mockResolvedValue(true),
            sendToTopic: jest.fn().mockResolvedValue(true),
            subscribeToTopic: jest.fn().mockResolvedValue(undefined),
          },
        },
        {
          provide: EmailService,
          useValue: {
            sendEmail: jest.fn().mockResolvedValue(true),
            sendOtpEmail: jest.fn().mockResolvedValue(undefined),
          },
        },
      ],
    }).compile();

    service = module.get<NotificationService>(NotificationService);
    prisma = module.get<PrismaService>(PrismaService);
    firebase = module.get<FirebaseService>(FirebaseService);
    email = module.get<EmailService>(EmailService);
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });

  describe('registerFcmToken', () => {
    it('should update both profile and riderProfile and subscribe to role topic and all', async () => {
      const res = await service.registerFcmToken('user-123', 'token-abc', 'RIDER');
      expect(res.ok).toBe(true);
      expect(prisma.profile.updateMany).toHaveBeenCalledWith({
        where: { userId: 'user-123' },
        data: { fcmToken: 'token-abc' },
      });
      expect(prisma.riderProfile.updateMany).toHaveBeenCalledWith({
        where: { userId: 'user-123' },
        data: { fcmToken: 'token-abc' },
      });
      expect(firebase.subscribeToTopic).toHaveBeenCalledWith('token-abc', 'riders');
      expect(firebase.subscribeToTopic).toHaveBeenCalledWith('token-abc', 'all');
    });
  });

  describe('removeFcmToken', () => {
    it('should clear fcmToken from profile and riderProfile', async () => {
      const res = await service.removeFcmToken('user-123');
      expect(res.ok).toBe(true);
      expect(prisma.profile.updateMany).toHaveBeenCalledWith({
        where: { userId: 'user-123' },
        data: { fcmToken: null },
      });
      expect(prisma.riderProfile.updateMany).toHaveBeenCalledWith({
        where: { userId: 'user-123' },
        data: { fcmToken: null },
      });
    });
  });

  describe('sendNotification', () => {
    it('should persist notification to DB and send FCM push if token exists', async () => {
      jest.spyOn(prisma.profile, 'findUnique').mockResolvedValue({ fcmToken: 'target-token' } as any);

      const notif = await service.sendNotification(
        'user-123',
        'Order Placed',
        'Your order has been created',
        'ORDER_CREATED',
        { orderId: 'ord-1' },
      );

      expect(notif.title).toBe('Order Placed');
      expect(prisma.notification.create).toHaveBeenCalled();
      expect(firebase.sendToToken).toHaveBeenCalledWith(
        'target-token',
        'Order Placed',
        'Your order has been created',
        expect.objectContaining({ orderId: 'ord-1', type: 'ORDER_CREATED' }),
      );
    });

    it('should dispatch email when type is EMAIL', async () => {
      jest.spyOn(prisma.user, 'findUnique').mockResolvedValue({ email: 'client@pickam.com' } as any);

      await service.sendNotification(
        'user-123',
        'Receipt Available',
        'Here is your order summary',
        'EMAIL',
      );

      expect(email.sendEmail).toHaveBeenCalledWith(
        'client@pickam.com',
        'Receipt Available',
        'Here is your order summary',
      );
    });
  });

  describe('broadcastToTopic', () => {
    it('should send FCM message to topic and record in database', async () => {
      const notif = await service.broadcastToTopic(
        'riders',
        'Surge Alert',
        'High demand in Ikeja',
      );

      expect(firebase.sendToTopic).toHaveBeenCalledWith(
        'riders',
        'Surge Alert',
        'High demand in Ikeja',
        expect.any(Object),
      );
      expect(notif.userId).toBe('BROADCAST:riders');
    });
  });

  describe('getNotificationHistory', () => {
    it('should query personal notifications and broadcast targets for the user role', async () => {
      await service.getNotificationHistory('user-123', { page: 1, limit: 10 }, 'RIDER');

      expect(prisma.notification.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            OR: [
              { userId: 'user-123' },
              { userId: { in: ['BROADCAST:all', 'BROADCAST:riders'] } },
            ],
          }),
        }),
      );
    });
  });
});

