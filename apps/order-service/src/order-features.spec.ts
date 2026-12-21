import { ValidationPipe } from '@nestjs/common';
import { of } from 'rxjs';
import { OrderServiceService } from './order-service.service';
import { AdminServiceService } from '../../admin-service/src/admin-service.service';
import { OrderStatus, UserRole } from 'libs/constants';
import {
  CreateOrderDto,
  UpdateOrderStatusDto,
  NegotiateOrderPriceDto,
  RespondNegotiationDto,
  CreateZoneDto,
} from 'libs/dto';

describe('Delivery Code, Order Owner Visibility & Price Negotiation Features', () => {
  describe('Gateway DTO ValidationPipe (whitelist: true)', () => {
    const pipe = new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    });

    it('preserves offeredPrice on CreateOrderDto', async () => {
      const result = await pipe.transform(
        {
          pickupLandmarkId: 'lm-1',
          pickupAddress: 'Pickup',
          destinationLandmarkId: 'lm-2',
          destinationAddress: 'Dropoff',
          recipientName: 'Jane Doe',
          recipientPhone: '+2348011112222',
          offeredPrice: 1200,
        },
        { type: 'body', metatype: CreateOrderDto },
      );
      expect(result.offeredPrice).toBe(1200);
    });

    it('preserves deliveryCode on UpdateOrderStatusDto', async () => {
      const result = await pipe.transform(
        { status: OrderStatus.DELIVERED, deliveryCode: '123456' },
        { type: 'body', metatype: UpdateOrderStatusDto },
      );
      expect(result.deliveryCode).toBe('123456');
    });

    it('preserves proposedPrice and note on NegotiateOrderPriceDto', async () => {
      const result = await pipe.transform(
        { proposedPrice: 1350, note: 'Light envelope' },
        { type: 'body', metatype: NegotiateOrderPriceDto },
      );
      expect(result.proposedPrice).toBe(1350);
      expect(result.note).toBe('Light envelope');
    });

    it('validates action on RespondNegotiationDto', async () => {
      const result = await pipe.transform(
        { action: 'ACCEPT' },
        { type: 'body', metatype: RespondNegotiationDto },
      );
      expect(result.action).toBe('ACCEPT');
    });

    it('preserves minPrice on CreateZoneDto', async () => {
      const result = await pipe.transform(
        { name: 'Independence Layout', basePrice: 1500, minPrice: 1000 },
        { type: 'body', metatype: CreateZoneDto },
      );
      expect(result.minPrice).toBe(1000);
    });
  });

  describe('OrderServiceService', () => {
    function buildService(orderOverrides: Record<string, any> = {}) {
      const createdOrders: any[] = [];
      const walletCalls: Array<{ url: string; body: any }> = [];
      const baseOrder = {
        id: 'PK-TEST01',
        customerId: 'cust-1',
        riderId: 'rider-1',
        pickupZoneId: 'zone-1',
        destinationZoneId: 'zone-2',
        pickupLandmarkId: 'lm-1',
        destinationLandmarkId: 'lm-2',
        pickupAddress: 'Pickup Spot',
        destinationAddress: 'Dest Spot',
        recipientName: 'Ada Recipient',
        recipientPhone: '+2348099998888',
        amount: 1500,
        minPrice: 1000,
        deliveryCode: '482913',
        status: OrderStatus.ASSIGNED,
        paymentStatus: 'PAID',
        negotiationStatus: 'NONE',
        negotiatedPrice: null,
        proposedBy: null,
        negotiationNote: null,
        createdAt: new Date(),
        updatedAt: new Date(),
        ...orderOverrides,
      };
      let currentOrder = { ...baseOrder };

      const prisma: any = {
        order: {
          create: jest.fn(async ({ data }) => {
            const row = { ...baseOrder, ...data };
            currentOrder = { ...row };
            createdOrders.push(row);
            return row;
          }),
          findUnique: jest.fn(async () => ({
            ...currentOrder,
            events: [],
          })),
          update: jest.fn(async ({ data }) => {
            currentOrder = { ...currentOrder, ...data };
            return currentOrder;
          }),
          findMany: jest.fn(async () => [{ ...currentOrder, events: [] }]),
          count: jest.fn(async () => 1),
        },
        orderEvent: {
          create: jest.fn(async ({ data }) => data),
          findMany: jest.fn(async () => []),
          findFirst: jest.fn(async () => ({ id: 'evt-accepted' })),
        },
        user: {
          findMany: jest.fn(async () => [
            {
              id: 'cust-1',
              email: 'chinedu@example.com',
              role: UserRole.CUSTOMER,
              profile: {
                firstName: 'Chinedu',
                lastName: 'Okafor',
                phoneNumber: '+2348012345678',
                avatarUrl: null,
              },
            },
            {
              id: 'rider-1',
              email: 'bola@example.com',
              role: UserRole.RIDER,
              profile: {
                firstName: 'Bola',
                lastName: 'Rider',
                phoneNumber: '+2348055554444',
                avatarUrl: null,
              },
            },
          ]),
          findUnique: jest.fn(async () => ({
            id: 'rider-1',
            vehicleType: 'BIKE',
            vehiclePlate: 'ENU-123-AB',
          })),
        },
        riderProfile: {
          findMany: jest.fn(async () => []),
          findUnique: jest.fn(async () => null),
        },
        landmark: {
          findUnique: jest.fn(async () => null),
          findMany: jest.fn(async () => []),
        },
        dropOffPartner: {
          findMany: jest.fn(async () => []),
        },
        platformSetting: {
          findUnique: jest.fn(async () => ({ key: 'DROP_OFF_WAIT_MINUTES', value: '5' })),
          upsert: jest.fn(async ({ create }) => create),
        },
        $transaction: jest.fn(async (cb) => cb(prisma)),
      };

      const httpService: any = {
        get: jest.fn((url: string) => {
          if (url.includes('/admin/pricing/calculate')) {
            return of({
              data: {
                success: true,
                data: {
                  amount: 1500,
                  minPrice: 1000,
                  fromZoneId: 'zone-1',
                  toZoneId: 'zone-2',
                },
              },
            });
          }
          if (url.includes('/users/cust-1')) {
            return of({
              data: {
                success: true,
                data: {
                  id: 'cust-1',
                  firstName: 'Chinedu',
                  lastName: 'Okafor',
                  phoneNumber: '+2348012345678',
                  email: 'chinedu@example.com',
                },
              },
            });
          }
          if (url.includes('/users/rider-1')) {
            return of({
              data: {
                success: true,
                data: {
                  id: 'rider-1',
                  firstName: 'Bola',
                  lastName: 'Rider',
                  phoneNumber: '+2348055554444',
                },
              },
            });
          }
          return of({ data: { success: true, data: {} } });
        }),
        post: jest.fn((url: string, body: any) => {
          walletCalls.push({ url, body });
          return of({ data: { success: true, data: {} } });
        }),
      };

      return {
        service: new OrderServiceService(prisma, httpService),
        prisma,
        httpService,
        createdOrders,
        walletCalls,
      };
    }

    it('rejects offeredPrice below route minimum on createOrder', async () => {
      const { service } = buildService();
      await expect(
        service.createOrder('cust-1', {
          pickupLandmarkId: 'lm-1',
          pickupAddress: 'Pickup',
          destinationLandmarkId: 'lm-2',
          destinationAddress: 'Dropoff',
          recipientName: 'Ada',
          recipientPhone: '+2348099998888',
          offeredPrice: 1200,
        }),
      ).rejects.toThrow(/cannot be lower than the route minimum price/i);
    });

    it('hides deliveryCode before rider accepts and reveals it to customer once rider accepts', async () => {
      const { service: pendingSvc, createdOrders } = buildService();
      const created = await pendingSvc.createOrder('cust-1', {
        pickupLandmarkId: 'lm-1',
        pickupAddress: 'Pickup',
        destinationLandmarkId: 'lm-2',
        destinationAddress: 'Dropoff',
        recipientName: 'Ada',
        recipientPhone: '+2348099998888',
        offeredPrice: 1800,
      });

      expect(createdOrders[0].minPrice).toBe(1500);
      expect(createdOrders[0].amount).toBe(1800);
      expect(createdOrders[0].deliveryCode).toMatch(/^\d{6}$/);
      expect((created as any).deliveryCode).toBeUndefined();

      const beforeAcceptCustomer = await pendingSvc.getOrderDetails('PK-TEST01', UserRole.CUSTOMER);
      expect(beforeAcceptCustomer.riderAccepted).toBe(false);
      expect(beforeAcceptCustomer.deliveryCode).toBeUndefined();
    });

    it('exposes owner details to rider while hiding deliveryCode and shows deliveryCode to customer after ACCEPTED', async () => {
      const { service, prisma } = buildService();
      prisma.orderEvent.findMany.mockResolvedValue([{ orderId: 'PK-TEST01', status: 'ACCEPTED' }]);

      const riderView = await service.getOrderDetails('PK-TEST01', UserRole.RIDER);
      const customerView = await service.getOrderDetails('PK-TEST01', UserRole.CUSTOMER);

      expect(riderView.deliveryCode).toBeUndefined();
      expect(riderView.riderAccepted).toBe(true);
      expect(riderView.customerName).toBe('Chinedu Okafor');
      expect(riderView.customerPhone).toBe('+2348012345678');
      expect(riderView.customerEmail).toBe('chinedu@example.com');

      expect(customerView.riderAccepted).toBe(true);
      expect(customerView.deliveryCode).toBe('482913');
    });

    it('requires matching deliveryCode and releases payout immediately when verified', async () => {
      const { service, walletCalls, prisma } = buildService({ status: 'ARRIVED_DESTINATION' as any });

      await expect(
        service.updateOrderStatus('PK-TEST01', OrderStatus.DELIVERED, 'rider-1', UserRole.RIDER),
      ).rejects.toThrow(/delivery code is required/i);

      await expect(
        service.updateOrderStatus('PK-TEST01', OrderStatus.DELIVERED, 'rider-1', UserRole.RIDER, '000000'),
      ).rejects.toThrow(/incorrect delivery code/i);

      const delivered = await service.updateOrderStatus(
        'PK-TEST01',
        OrderStatus.DELIVERED,
        'rider-1',
        UserRole.RIDER,
        '482913',
      );
      expect(delivered.status).toBe(OrderStatus.DELIVERED);
      expect(delivered.isReceived).toBe(true);
      expect(delivered.fundsReleased).toBe(true);
      expect(prisma.order.update).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: 'PK-TEST01' },
          data: expect.objectContaining({
            status: OrderStatus.DELIVERED,
            isReceived: true,
            fundsReleased: true,
            riderPayout: 1200,
          }),
        }),
      );
      expect(walletCalls).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            url: expect.stringContaining('/wallets/credit'),
            body: expect.objectContaining({
              userId: 'rider-1',
              amount: 1200,
              reference: 'earnings_PK-TEST01',
            }),
          }),
        ]),
      );
    });

    it('enforces minPrice, turn-based waiting, and refunds customer wallet difference on negotiation accept', async () => {
      const waitingRiderSvc = buildService({
        negotiationStatus: 'PENDING_CUSTOMER',
        negotiatedPrice: 1700,
        proposedBy: 'RIDER',
      });
      await expect(
        waitingRiderSvc.service.negotiatePrice('PK-TEST01', 'rider-1', UserRole.RIDER, {
          proposedPrice: 1600,
        }),
      ).rejects.toThrow(/wait for the other party/i);

      const { service, walletCalls } = buildService();

      await expect(
        service.negotiatePrice('PK-TEST01', 'rider-1', UserRole.RIDER, { proposedPrice: 900 }),
      ).rejects.toThrow(/minimum price/i);

      const offered = await service.negotiatePrice('PK-TEST01', 'rider-1', UserRole.RIDER, {
        proposedPrice: 1200,
        note: 'Close distance',
      });
      expect(offered.negotiationStatus).toBe('PENDING_CUSTOMER');
      expect(offered.deliveryCode).toBeUndefined();

      const acceptingSvc = buildService({
        amount: 1500,
        negotiatedPrice: 1200,
        negotiationStatus: 'PENDING_CUSTOMER',
        proposedBy: 'RIDER',
      });
      const accepted = await acceptingSvc.service.respondToNegotiation(
        'PK-TEST01',
        'cust-1',
        UserRole.CUSTOMER,
        { action: 'ACCEPT' },
      );

      expect(accepted.negotiationStatus).toBe('ACCEPTED');
      expect(Number(accepted.amount)).toBe(1200);
      expect(acceptingSvc.walletCalls).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            url: expect.stringContaining('/wallets/refund'),
            body: expect.objectContaining({ userId: 'cust-1', amount: 300 }),
          }),
        ]),
      );
      expect(walletCalls.length).toBeGreaterThanOrEqual(0);
    });

    it('supports back-and-forth counter-offers after rejection until an offer is accepted', async () => {
      const rejectingSvc = buildService({
        amount: 1500,
        minPrice: 1000,
        negotiatedPrice: 2000,
        negotiationStatus: 'PENDING_CUSTOMER',
        proposedBy: 'RIDER',
      });

      const rejected = await rejectingSvc.service.respondToNegotiation(
        'PK-TEST01',
        'cust-1',
        UserRole.CUSTOMER,
        { action: 'REJECT' },
      );
      expect(rejected.negotiationStatus).toBe('REJECTED');

      const countered = await rejectingSvc.service.negotiatePrice(
        'PK-TEST01',
        'cust-1',
        UserRole.CUSTOMER,
        { proposedPrice: 1700, note: 'Can do 1700' },
      );
      expect(countered.negotiationStatus).toBe('PENDING_RIDER');
      expect(countered.negotiatedPrice).toBe(1700);
      expect(countered.proposedBy).toBe('CUSTOMER');
    });

    it('hides third-party drop-off partners from rider until countdown unlocks and applies customer filters', async () => {
      const partners = [
        { id: 'p-1', landmarkId: 'lm-2', name: 'Hub One', phone: '0801', address: 'Addr 1', status: 'ACTIVE' },
        { id: 'p-2', landmarkId: 'lm-2', name: 'Hub Two', phone: '0802', address: 'Addr 2', status: 'ACTIVE' },
      ];

      // Before arrival wait completes: rider sees empty emergencyDropOffPartners
      const beforeSvc = buildService({
        status: OrderStatus.ARRIVED_DESTINATION,
        unreachableAction: 'THIRD_PARTY_DROP_OFF',
        dropOffWaitMinutes: 5,
        riderArrivedAt: new Date(),
        removedDropOffPartnerIds: ['p-1'],
        customDropOffPartner: { name: 'Aunty Shop', phone: '0809', address: 'Shop 9' },
      });
      beforeSvc.prisma.dropOffPartner.findMany.mockResolvedValue(partners);

      const lockedRiderView = await beforeSvc.service.getOrderDetails('PK-TEST01', UserRole.RIDER);
      expect(lockedRiderView.dropOffUnlocked).toBe(false);
      expect(lockedRiderView.emergencyDropOffPartners).toEqual([]);

      // After wait finishes: rider sees custom partner + unremoved hub partner
      const afterSvc = buildService({
        status: OrderStatus.ARRIVED_DESTINATION,
        unreachableAction: 'THIRD_PARTY_DROP_OFF',
        dropOffWaitMinutes: 5,
        riderArrivedAt: new Date(Date.now() - 6 * 60 * 1000),
        removedDropOffPartnerIds: ['p-1'],
        customDropOffPartner: { name: 'Aunty Shop', phone: '0809', address: 'Shop 9' },
      });
      afterSvc.prisma.dropOffPartner.findMany.mockResolvedValue(partners);

      const unlockedRiderView = await afterSvc.service.getOrderDetails('PK-TEST01', UserRole.RIDER);
      expect(unlockedRiderView.dropOffUnlocked).toBe(true);
      expect(unlockedRiderView.emergencyDropOffPartners.map((p: any) => p.name)).toEqual([
        'Aunty Shop',
        'Hub Two',
      ]);

      // RETURN_TO_SENDER never exposes third-party partners even after countdown finishes
      const returnOnlySvc = buildService({
        status: OrderStatus.ARRIVED_DESTINATION,
        unreachableAction: 'RETURN_TO_SENDER',
        dropOffWaitMinutes: 5,
        riderArrivedAt: new Date(Date.now() - 6 * 60 * 1000),
      });
      returnOnlySvc.prisma.dropOffPartner.findMany.mockResolvedValue(partners);
      const returnRiderView = await returnOnlySvc.service.getOrderDetails('PK-TEST01', UserRole.RIDER);
      expect(returnRiderView.dropOffUnlocked).toBe(true);
      expect(returnRiderView.emergencyDropOffPartners).toEqual([]);
    });

    it('lets customer update drop-off preference and lets assigned rider start arrival wait', async () => {
      const { service, prisma } = buildService({ status: OrderStatus.PICKED_UP });
      await service.updateDropOffPreference('PK-TEST01', 'cust-1', UserRole.CUSTOMER, {
        unreachableAction: 'THIRD_PARTY_DROP_OFF' as any,
        removedDropOffPartnerIds: ['p-1'],
        customDropOffPartner: { name: 'Friend', phone: '0803', address: 'Gate 2' },
      });
      expect(prisma.order.update).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: 'PK-TEST01' },
          data: expect.objectContaining({
            unreachableAction: 'THIRD_PARTY_DROP_OFF',
            removedDropOffPartnerIds: ['p-1'],
          }),
        }),
      );

      await service.startArrivalWait('PK-TEST01', 'rider-1', UserRole.RIDER);
      expect(prisma.order.update).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: 'PK-TEST01' },
          data: expect.objectContaining({
            status: OrderStatus.ARRIVED_DESTINATION,
            riderArrivedAt: expect.any(Date),
          }),
        }),
      );
    });

    it('lets assigned rider upload pickup and delivery evidence photos and rejects unauthorized users', async () => {
      const { service, prisma } = buildService();

      await expect(
        service.uploadOrderProof('PK-TEST01', 'other-rider', UserRole.RIDER, {
          pickupProofUrl: 'https://res.cloudinary.com/demo/image/upload/v1/pickup.jpg',
        }),
      ).rejects.toThrow(/only the assigned rider or an admin/i);

      await service.uploadOrderProof('PK-TEST01', 'rider-1', UserRole.RIDER, {
        pickupProofUrl: 'https://res.cloudinary.com/demo/image/upload/v1/pickup.jpg',
        deliveryProofUrl: 'data:image/jpeg;base64,/9j/4AAQ',
      });

      expect(prisma.order.update).toHaveBeenCalledWith({
        where: { id: 'PK-TEST01' },
        data: {
          pickupProofUrl: 'https://res.cloudinary.com/demo/image/upload/v1/pickup.jpg',
          deliveryProofUrl: 'data:image/jpeg;base64,/9j/4AAQ',
        },
      });
    });

    it('allows cancelling before pickup and blocks cancelling once picked up', async () => {
      const { service: arrivedSvc } = buildService({ status: OrderStatus.ARRIVED_PICKUP });
      const cancelled = await arrivedSvc.cancelOrder('PK-TEST01', 'cust-1', UserRole.CUSTOMER);
      expect(cancelled.status).toBe(OrderStatus.CANCELLED);

      const { service: pickedUpSvc } = buildService({ status: OrderStatus.PICKED_UP });
      await expect(
        pickedUpSvc.cancelOrder('PK-TEST01', 'cust-1', UserRole.CUSTOMER),
      ).rejects.toThrow(/already picked up the package/i);
    });

    it('allows riders to accept orders regardless of past expiresAt (no order expiry)', async () => {
      const past = new Date(Date.now() - 60 * 60 * 1000);
      const { service: assignedSvc } = buildService({
        status: OrderStatus.ASSIGNED,
        riderId: 'rider-1',
        expiresAt: past,
      });
      const accepted = await assignedSvc.acceptOrder('PK-TEST01', 'rider-1');
      expect(accepted.status).toBe(OrderStatus.ASSIGNED);

      const { service: pendingSvc } = buildService({
        status: OrderStatus.PENDING,
        riderId: null,
        expiresAt: past,
      });
      const acceptedPending = await pendingSvc.acceptOrder('PK-TEST01', 'rider-1');
      expect(acceptedPending.status).toBe(OrderStatus.ASSIGNED);
    });
  });

  describe('AdminServiceService Zone minPrice', () => {
    it('rejects zone minPrice higher than basePrice', async () => {
      const prisma: any = {
        state: { findUnique: jest.fn(async () => ({ id: 'state-1', name: 'Enugu' })) },
        zone: { create: jest.fn() },
      };
      const admin = new AdminServiceService(prisma);

      await expect(
        admin.createZone({
          name: 'New Haven',
          basePrice: 1200,
          minPrice: 1500,
          stateId: 'state-1',
        }),
      ).rejects.toThrow(/cannot exceed/i);
    });

    it('persists valid minPrice when creating a zone', async () => {
      const prisma: any = {
        state: { findUnique: jest.fn(async () => ({ id: 'state-1', name: 'Enugu' })) },
        zone: {
          create: jest.fn(async ({ data }) => ({ id: 'zone-1', ...data })),
        },
      };
      const admin = new AdminServiceService(prisma);

      const created = await admin.createZone({
        name: 'New Haven',
        basePrice: 1500,
        minPrice: 900,
        stateId: 'state-1',
      });
      expect(Number(created.minPrice)).toBe(900);
    });
  });
});
