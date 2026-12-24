import {
  Injectable,
  NotFoundException,
  BadRequestException,
  ForbiddenException,
  InternalServerErrorException,
} from '@nestjs/common';
import { createHash } from 'crypto';
import { Prisma } from '@prisma/client';
import { PrismaService } from 'libs/prisma';
import { HttpService } from '@nestjs/axios';
import { CreateOrderDto } from './dto/create-order.dto';
import {
  NegotiateOrderPriceDto,
  RespondNegotiationDto,
  UpdateDropOffPreferenceDto,
  UpdateOrderProofDto,
} from './dto/update-order.dto';
import { OrderStatus, PaymentStatus, UserRole, isRoleAdmin, UnreachableAction } from 'libs/constants';
import { firstValueFrom } from 'rxjs';
import { PaginationQueryDto, buildPaginatedResponse } from 'libs/common';

@Injectable()
export class OrderServiceService {
  constructor(
    private prisma: PrismaService,
    private httpService: HttpService,
  ) { }

  private async getConfiguredWaitMinutes(): Promise<number> {
    const fallback = Math.min(60, Math.max(1, Number(process.env.DROP_OFF_WAIT_MINUTES) || 5));
    try {
      const setting = await this.prisma.platformSetting.findUnique({
        where: { key: 'DROP_OFF_WAIT_MINUTES' },
      });
      const parsed = setting ? Number(setting.value) : NaN;
      if (Number.isFinite(parsed) && parsed >= 1 && parsed <= 60) {
        return Math.round(parsed);
      }
    } catch (err) {
      console.warn('Failed to load DROP_OFF_WAIT_MINUTES setting, using fallback:', err?.message);
    }
    return fallback;
  }

  private normalizeCustomPartner(input: any) {
    if (!input || typeof input !== 'object') return null;
    const name = String(input.name || '').trim();
    const phone = String(input.phone || '').trim();
    const address = String(input.address || '').trim();
    const notes = input.notes ? String(input.notes).trim() : null;
    if (!name || !phone || !address) return null;
    return { name, phone, address, notes };
  }

  async createOrder(customerId: string, dto: CreateOrderDto) {
    // 1. Calculate price & minimum floor from Admin Service
    let price = 1500; // Fallback price in case of service downtime
    let minPrice = 0;
    let pickupZoneId = 'zone-fallback-1';
    let destinationZoneId = 'zone-fallback-2';

    try {
      const adminServiceUrl =
        process.env.ADMIN_SERVICE_URL || 'http://localhost:3005';
      const pricingRes = await firstValueFrom(
        this.httpService.get(
          `${adminServiceUrl}/admin/pricing/calculate?fromLandmarkId=${dto.pickupLandmarkId}&toLandmarkId=${dto.destinationLandmarkId}`,
        ),
      );
      if (pricingRes.data && pricingRes.data.success) {
        price = Number(pricingRes.data.data.amount);
        minPrice = Math.max(price, Number(pricingRes.data.data.minPrice || 0));
        pickupZoneId = pricingRes.data.data.fromZoneId;
        destinationZoneId = pricingRes.data.data.toZoneId;
      }
    } catch (err) {
      console.warn(
        `Failed to calculate price via Admin Service: ${err.message}. Using default MVP pricing: ${price}`,
      );
    }

    if (minPrice <= 0) {
      minPrice = price;
    }
    const baseQuotedPrice = minPrice;

    if (dto.offeredPrice !== undefined && dto.offeredPrice !== null) {
      const offered = Math.round(Number(dto.offeredPrice));
      if (!Number.isFinite(offered) || offered <= 0) {
        throw new BadRequestException('Offered price must be greater than zero');
      }
      if (minPrice > 0 && offered < minPrice) {
        throw new BadRequestException(
          `Offered price (₦${offered.toLocaleString()}) cannot be lower than the route minimum price of ₦${minPrice.toLocaleString()}.`,
        );
      }
      price = offered;
    }

    // 2. Validate wallet balance in Wallet Service
    let walletBalance = 0;
    try {
      const walletServiceUrl =
        process.env.WALLET_SERVICE_URL || 'http://localhost:3002';
      const balanceRes = await firstValueFrom(
        this.httpService.get(
          `${walletServiceUrl}/wallets/users/${customerId}/balance`,
        ),
      );
      walletBalance = balanceRes.data.data.balance;
    } catch (err) {
      throw new BadRequestException(
        `Could not verify wallet balance: ${err.message}`,
      );
    }

    if (walletBalance < price) {
      throw new BadRequestException(
        `Insufficient units. Required: ${price}, Wallet Balance: ${walletBalance}`,
      );
    }

    // 3. Create the order record and deduct wallet balance
    const orderId = await this.generateShortTrackingId();
    const deliveryCode = this.generateDeliveryCode();

    try {
      const walletServiceUrl =
        process.env.WALLET_SERVICE_URL || 'http://localhost:3002';
      await firstValueFrom(
        this.httpService.post(`${walletServiceUrl}/wallets/deduct`, {
          userId: customerId,
          amount: price,
          reference: orderId,
        }),
      );
    } catch (err) {
      throw new InternalServerErrorException(
        `Failed to deduct units from wallet: ${err.message}`,
      );
    }

    // 4. Save order to DB (orders do not expire)
    const dropOffWaitMinutes = await this.getConfiguredWaitMinutes();
    const unreachableAction =
      dto.unreachableAction === UnreachableAction.THIRD_PARTY_DROP_OFF
        ? UnreachableAction.THIRD_PARTY_DROP_OFF
        : UnreachableAction.RETURN_TO_SENDER;
    const customDropOffPartner = this.normalizeCustomPartner(dto.customDropOffPartner);
    const removedDropOffPartnerIds = Array.isArray(dto.removedDropOffPartnerIds)
      ? Array.from(new Set(dto.removedDropOffPartnerIds.map((id) => String(id).trim()).filter(Boolean)))
      : [];

    const order = await this.prisma.order.create({
      data: {
        id: orderId,
        customerId,
        pickupAddress: dto.pickupAddress,
        destinationAddress: dto.destinationAddress,
        pickupZoneId,
        destinationZoneId,
        pickupLandmarkId: dto.pickupLandmarkId || null,
        destinationLandmarkId: dto.destinationLandmarkId || null,
        amount: price,
        minPrice,
        deliveryCode,
        status: OrderStatus.PENDING,
        paymentStatus: PaymentStatus.PAID,
        recipientName: dto.recipientName || null,
        recipientPhone: dto.recipientPhone || null,
        pickupNotes: dto.pickupNotes || null,
        deliveryNotes: dto.deliveryNotes || null,
        unreachableAction,
        dropOffWaitMinutes,
        ...(customDropOffPartner ? { customDropOffPartner } : {}),
        removedDropOffPartnerIds,
        expiresAt: null,
      },
    });

    // 5. Log Order Event
    await this.prisma.orderEvent.create({
      data: {
        orderId: order.id,
        status: OrderStatus.PENDING,
        description:
          price !== baseQuotedPrice
            ? `Order placed with customer offer ₦${price.toLocaleString()} (standard ₦${baseQuotedPrice.toLocaleString()}). Searching for nearby riders.`
            : 'Order placed successfully. Searching for nearby riders.',
      },
    });

    // 6. Trigger Push Notification to Customer (delivery code stays hidden until a rider accepts)
    this.sendNotification(
      customerId,
      'Order Placed',
      `Your delivery order ${orderId} has been created. Your delivery verification code will appear once a rider accepts the order.`,
    );

    const { deliveryCode: _hiddenCode, ...orderWithoutCode } = order;

    return {
      ...orderWithoutCode,
      riderAccepted: false,
      amount: Number(order.amount),
      minPrice: order.minPrice !== null ? Number(order.minPrice) : 0,
    };
  }

  async assignRider(orderId: string, riderId: string) {
    const order = await this.prisma.order.findUnique({
      where: { id: orderId },
    });

    if (!order) {
      throw new NotFoundException('Order not found');
    }

    if (order.status !== OrderStatus.PENDING) {
      throw new BadRequestException('Rider can only be assigned to pending orders');
    }

    const updated = await this.prisma.order.update({
      where: { id: orderId },
      data: {
        riderId,
        status: OrderStatus.ASSIGNED,
      },
    });

    const riderInfo = await this.getRiderVehicleInfo(riderId);

    await this.prisma.orderEvent.create({
      data: {
        orderId,
        status: OrderStatus.ASSIGNED,
        description: `Courier ${riderInfo.name} (${riderInfo.vehicleLabel}) assigned to your order.`,
      },
    });

    // Notify Customer and Rider with rich details
    this.sendNotification(
      order.customerId,
      `${riderInfo.icon} Courier Assigned — ${riderInfo.name}`,
      `${riderInfo.name} (${riderInfo.vehicleLabel}) has been assigned to delivery #${orderId} and is on the way to pickup.`,
      'ORDER_ASSIGNED',
      {
        orderId,
        status: 'ASSIGNED',
        riderId,
        riderName: riderInfo.name,
        vehicleType: riderInfo.vehicleType,
        vehiclePlate: riderInfo.vehiclePlate || '',
      },
    );
    this.sendNotification(
      riderId,
      'New Delivery Assigned 🛵',
      `You have been assigned to order #${orderId}. Please proceed to pickup location.`,
      'ORDER_ASSIGNED',
      {
        orderId,
        status: 'ASSIGNED',
      },
    );

    return updated;
  }

  // ==========================================
  // RIDER SELF-ACCEPT ORDER
  // ==========================================
  async acceptOrder(orderId: string, riderId: string) {
    // Use a transaction to prevent race conditions (two riders accepting the same order)
    return this.prisma.$transaction(async (tx) => {
      const order = await tx.order.findUnique({
        where: { id: orderId },
      });

      if (!order) {
        throw new NotFoundException('Order not found');
      }

      const isPending = order.status === OrderStatus.PENDING;
      const isAssignedToThisRider = order.status === OrderStatus.ASSIGNED && order.riderId === riderId;

      if (!isPending && !isAssignedToThisRider) {
        throw new BadRequestException(
          'This order is no longer available. It may have been accepted by another rider.',
        );
      }

      // Assign rider and update status
      const updated = await tx.order.update({
        where: { id: orderId },
        data: {
          riderId,
          status: OrderStatus.ASSIGNED,
        },
      });

      const riderInfo = await this.getRiderVehicleInfo(riderId);

      await tx.orderEvent.create({
        data: {
          orderId,
          status: 'ACCEPTED',
          description: `${riderInfo.name} (${riderInfo.vehicleLabel}) accepted this order.`,
        },
      });

      // Notify Customer (including delivery verification code now that a rider has accepted)
      this.sendNotification(
        order.customerId,
        `${riderInfo.icon} Rider Accepted — ${riderInfo.name}`,
        `${riderInfo.name} (${riderInfo.vehicleLabel}) accepted your delivery #${orderId} and is heading to pickup. Your delivery code is ${order.deliveryCode}.`,
        'ORDER_ASSIGNED',
        {
          orderId,
          status: 'ASSIGNED',
          riderId,
          riderName: riderInfo.name,
          vehicleType: riderInfo.vehicleType,
          vehiclePlate: riderInfo.vehiclePlate || '',
        },
      );

      // Notify Rider
      this.sendNotification(
        riderId,
        'Order Accepted 👍',
        `You have accepted order #${orderId}. Navigate to the pickup location.`,
        'ORDER_ACCEPTED',
        {
          orderId,
          status: 'ASSIGNED',
        },
      );

      return {
        ...updated,
        amount: Number(updated.amount),
      };
    });
  }

  // ==========================================
  // RIDER REJECT ASSIGNED ORDER
  // ==========================================
  async rejectOrder(orderId: string, riderId: string) {
    return this.prisma.$transaction(async (tx) => {
      const order = await tx.order.findUnique({
        where: { id: orderId },
      });

      if (!order) {
        throw new NotFoundException('Order not found');
      }

      if (order.riderId !== riderId) {
        throw new BadRequestException('You are not assigned to this order');
      }

      const rejectableStatuses = [OrderStatus.ASSIGNED, OrderStatus.PENDING, 'ARRIVED_PICKUP'];
      if (!rejectableStatuses.includes(order.status as any)) {
        throw new BadRequestException('Cannot reject an order that has already been picked up or completed');
      }

      // Unassign the rider and return to PENDING
      const updated = await tx.order.update({
        where: { id: orderId },
        data: {
          riderId: null,
          status: OrderStatus.PENDING,
        },
      });

      await tx.orderEvent.create({
        data: {
          orderId,
          status: OrderStatus.PENDING,
          description: `Assigned rider declined delivery. Re-routing to available riders.`,
        },
      });

      // Notify Customer
      this.sendNotification(
        order.customerId,
        'Finding Another Rider',
        `Your delivery order ${orderId} is being re-routed to another rider.`,
      );

      return {
        ...updated,
        amount: Number(updated.amount),
        message: 'Order assignment rejected successfully. The order has been returned to the pool.',
      };
    });
  }

  // ==========================================
  // LIST AVAILABLE ORDERS FOR RIDERS
  // ==========================================
  async getAvailableOrders(riderId: string, query: PaginationQueryDto) {
    const page = Number(query.page) || 1;
    const limit = Number(query.limit) || 20;
    const skip = (page - 1) * limit;

    // Orders are only visible to a rider when explicitly assigned by dispatcher/admin
    const where: any = {
      status: OrderStatus.ASSIGNED,
      riderId,
    };

    if (query.zoneId) {
      where.pickupZoneId = query.zoneId;
    }

    if (query.search) {
      where.AND = [
        {
          OR: [
            { pickupAddress: { contains: query.search, mode: 'insensitive' } },
            { destinationAddress: { contains: query.search, mode: 'insensitive' } },
          ],
        },
      ];
    }

    const orderBy: any = {};
    orderBy[query.sort || 'createdAt'] = query.order || 'desc';

    const [orders, total] = await Promise.all([
      this.prisma.order.findMany({
        where,
        skip,
        take: limit,
        orderBy,
      }),
      this.prisma.order.count({ where }),
    ]);

    const formattedOrders = await this.enrichOrdersWithUsers(orders, {
      hideDeliveryCode: true,
      role: UserRole.RIDER,
    });

    return buildPaginatedResponse(formattedOrders, total, page, limit);
  }

  /**
   * Release payout to courier wallet when customer or admin confirms receipt.
   * Safe, idempotent, and non-blocking.
   */
  private async executeRiderPayout(
    order: any,
    riderId: string,
    source: 'ADMIN_CONFIRMATION' | 'CUSTOMER_CONFIRMATION' = 'CUSTOMER_CONFIRMATION',
  ): Promise<{ fundsReleased: boolean; riderPayout: number; payoutType: string }> {
    let riderPayoutAmount = order.riderPayout ? Number(order.riderPayout) : 0;
    let payoutType = 'PERCENTAGE';
    let commissionRate = 80;

    try {
      const [riderProfile, activeSubscription] = await Promise.all([
        this.prisma.riderProfile.findUnique({ where: { userId: riderId } }),
        this.prisma.riderSubscription
          ? this.prisma.riderSubscription.findFirst({
            where: {
              riderId,
              status: 'ACTIVE',
              endsAt: { gt: new Date() },
            },
            orderBy: { endsAt: 'desc' },
          })
          : Promise.resolve(null),
      ]);

      if (riderProfile) {
        payoutType = (riderProfile.payoutType || 'PERCENTAGE').toUpperCase();
        commissionRate = riderProfile.commissionRate ? Number(riderProfile.commissionRate) : 80;
      }

      if (activeSubscription) {
        payoutType = 'PERCENTAGE';
        commissionRate = Number(activeSubscription.commissionRate || 100);
      }

      if (payoutType === 'PERCENTAGE') {
        riderPayoutAmount = Math.round((Number(order.amount) * commissionRate) / 100);

        // Credit rider wallet via Wallet Service
        const walletServiceUrl = process.env.WALLET_SERVICE_URL || 'http://localhost:3002';
        await firstValueFrom(
          this.httpService.post(`${walletServiceUrl}/wallets/credit`, {
            userId: riderId,
            amount: riderPayoutAmount,
            reference: `earnings_${order.id}`,
            description: `Earnings (${commissionRate}% payout) for delivery #${order.id}`,
          }),
        );

        this.sendNotification(
          riderId,
          'Earnings Released! 💰',
          source === 'ADMIN_CONFIRMATION'
            ? `Admin confirmed receipt for order ${order.id}! ₦${riderPayoutAmount.toLocaleString()} (${commissionRate}%) has been added to your wallet.`
            : `Customer confirmed receipt for order ${order.id}! ₦${riderPayoutAmount.toLocaleString()} (${commissionRate}%) has been added to your wallet.`,
          'PAYOUT_RECEIVED',
          { orderId: order.id, amount: String(riderPayoutAmount) },
        );
      } else {
        // MONTHLY SALARY plan: Deliveries are tracked without per-order wallet credit
        riderPayoutAmount = 0;
        this.sendNotification(
          riderId,
          'Delivery Confirmed! ✓',
          `${source === 'ADMIN_CONFIRMATION' ? 'Admin' : 'Customer'} confirmed receipt for order ${order.id}. Recorded toward your monthly delivery performance.`,
        );
      }

      return { fundsReleased: true, riderPayout: riderPayoutAmount, payoutType };
    } catch (err: any) {
      console.error(`Failed to process rider payout for order ${order.id}:`, err?.message || err);
      return { fundsReleased: false, riderPayout: riderPayoutAmount, payoutType };
    }
  }

  async updateOrderStatus(
    orderId: string,
    status: OrderStatus,
    userId: string,
    role: string,
    deliveryCode?: string,
  ) {
    const order = await this.prisma.order.findUnique({
      where: { id: orderId },
    });

    if (!order) {
      throw new NotFoundException('Order not found');
    }

    // Validate permission
    if (role === UserRole.RIDER && order.riderId !== userId) {
      throw new BadRequestException('You are not assigned to this order');
    }

    if (order.status === OrderStatus.DELIVERED || order.status === OrderStatus.CANCELLED) {
      throw new BadRequestException(`Cannot update order in ${order.status} status`);
    }

    // Verify customer's delivery code when rider marks order as DELIVERED
    if (status === OrderStatus.DELIVERED && role === UserRole.RIDER && order.deliveryCode) {
      const provided = (deliveryCode || '').trim();
      if (!provided) {
        throw new BadRequestException(
          'Delivery code is required. Please ask the customer or recipient for their 4-digit delivery code.',
        );
      }
      if (provided !== order.deliveryCode) {
        throw new BadRequestException(
          'Incorrect delivery code. Please verify the 4-digit code with the customer and try again.',
        );
      }
    }

    const activeRiderId = order.riderId || (role === UserRole.RIDER ? userId : null);

    // Update status only; courier earnings stay pending until customer or admin confirms receipt
    const updated = await this.prisma.order.update({
      where: { id: orderId },
      data: { status },
    });

    const riderInfo = await this.getRiderVehicleInfo(order.riderId || userId);
    let title = `${riderInfo.icon} Order Update`;
    let description = `Order status updated to: ${status}`;
    let notifType = 'ORDER_UPDATE';

    if (status === OrderStatus.ARRIVED_PICKUP) {
      title = `${riderInfo.icon} Courier Arrived at Pickup`;
      description = `${riderInfo.name} has arrived at the pickup location with their ${riderInfo.vehicleLabel}.`;
      notifType = 'ORDER_ARRIVED_PICKUP';
    } else if (status === OrderStatus.PICKED_UP) {
      title = `📦💨 Package Picked Up!`;
      description = `${riderInfo.name} has picked up your package using their ${riderInfo.vehicleLabel} and is in transit to your destination!`;
      notifType = 'ORDER_PICKED_UP';
    } else if (status === OrderStatus.ARRIVED_DESTINATION) {
      title = `🏁 Courier Arrived at Destination`;
      description = `${riderInfo.name} has arrived at the drop-off destination with your package (${riderInfo.vehicleLabel}).`;
      notifType = 'ORDER_ARRIVED_DESTINATION';
    } else if (status === OrderStatus.DELIVERED) {
      title = `🎉 Package Delivered!`;
      description = `Your package has been delivered by ${riderInfo.name} (${riderInfo.vehicleLabel}). Please inspect and confirm receipt in your app.`;
      notifType = 'ORDER_DELIVERED';
    }

    await this.prisma.orderEvent.create({
      data: {
        orderId,
        status,
        description,
      },
    });

    // Notify Customer with rich vehicle info and push payload
    this.sendNotification(order.customerId, title, description, notifType, {
      orderId,
      status: String(status),
      riderId: String(order.riderId || userId || ''),
      riderName: riderInfo.name,
      vehicleType: riderInfo.vehicleType,
      vehiclePlate: riderInfo.vehiclePlate || '',
    });

    // Notify Rider of delivery status progression
    if (activeRiderId) {
      let riderTitle = '';
      let riderMsg = '';
      if (status === ('ARRIVED_PICKUP' as any)) {
        riderTitle = 'Arrived at Pickup 📍';
        riderMsg = `You marked arrival at pickup for order #${orderId}. Collect package from sender.`;
      } else if (status === OrderStatus.PICKED_UP) {
        riderTitle = 'Package Picked Up 📦💨';
        riderMsg = `Order #${orderId} is in transit. Head safely to destination.`;
      } else if (status === ('ARRIVED_DESTINATION' as any)) {
        riderTitle = 'Arrived at Destination 🏁';
        riderMsg = `You arrived at the destination for order #${orderId}. Deliver package to recipient.`;
      } else if (status === OrderStatus.DELIVERED) {
        riderTitle = 'Delivery Completed 🎉';
        riderMsg = `Order #${orderId} marked as delivered! Customer will confirm receipt shortly.`;
      }

      if (riderTitle) {
        this.sendNotification(activeRiderId, riderTitle, riderMsg, notifType, {
          orderId,
          status: String(status),
        });
      }
    }

    return updated;
  }

  private async isOrderAcceptedByRider(orderId: string, status: string): Promise<boolean> {
    if (
      [
        OrderStatus.ARRIVED_PICKUP,
        OrderStatus.PICKED_UP,
        OrderStatus.ARRIVED_DESTINATION,
        OrderStatus.DELIVERED,
      ].includes(status as OrderStatus)
    ) {
      return true;
    }
    const acceptedEvent = await this.prisma.orderEvent.findFirst({
      where: { orderId, status: 'ACCEPTED' },
      select: { id: true },
    });
    return Boolean(acceptedEvent);
  }

  async cancelOrder(orderId: string, userId: string, role: string) {
    const order = await this.prisma.order.findUnique({
      where: { id: orderId },
    });

    if (!order) {
      throw new NotFoundException('Order not found');
    }

    if (role === UserRole.CUSTOMER && order.customerId !== userId) {
      throw new BadRequestException('You do not own this order');
    }

    const cancellableStatuses: string[] = [
      OrderStatus.PENDING,
      OrderStatus.ASSIGNED,
    ];
    if (!cancellableStatuses.includes(order.status)) {
      throw new BadRequestException(
        [
          OrderStatus.ARRIVED_PICKUP,
          OrderStatus.PICKED_UP,
          OrderStatus.ARRIVED_DESTINATION,
          OrderStatus.DELIVERED,
        ].includes(order.status as OrderStatus)
          ? 'This order can no longer be cancelled because the rider has already accepted it.'
          : `Cannot cancel order at this stage: current status is ${order.status}`,
      );
    }

    if (!isRoleAdmin(role) && (await this.isOrderAcceptedByRider(orderId, order.status))) {
      throw new BadRequestException(
        'This order can no longer be cancelled because the rider has already accepted it.',
      );
    }

    // Cancel order and issue refund
    const updated = await this.prisma.$transaction(async (tx) => {
      const orderRef = await tx.order.update({
        where: { id: orderId },
        data: {
          status: OrderStatus.CANCELLED,
          paymentStatus: PaymentStatus.REFUNDED,
        },
      });

      await tx.orderEvent.create({
        data: {
          orderId,
          status: OrderStatus.CANCELLED,
          description: 'Order was cancelled and payment has been refunded.',
        },
      });

      return orderRef;
    });

    // Invoke Wallet Service refund endpoint
    try {
      const walletServiceUrl =
        process.env.WALLET_SERVICE_URL || 'http://localhost:3002';
      await firstValueFrom(
        this.httpService.post(`${walletServiceUrl}/wallets/refund`, {
          userId: order.customerId,
          amount: Number(order.amount),
          reference: `refund_${orderId}`,
        }),
      );
    } catch (err) {
      console.error(`Refund processing failed for order ${orderId}:`, err.message);
      // In production, we'd trigger a queue event or alarm
    }

    // Notify Customer
    this.sendNotification(
      order.customerId,
      'Order Cancelled',
      `Your delivery order ${orderId} was cancelled. Wallet units refunded.`,
    );

    if (order.riderId) {
      this.sendNotification(
        order.riderId,
        'Delivery Cancelled',
        `Assigned order ${orderId} has been cancelled by the customer.`,
      );
    }

    return updated;
  }

  // ==========================================
  // PRICE NEGOTIATION (CUSTOMER <-> RIDER)
  // ==========================================
  async negotiatePrice(
    orderId: string,
    userId: string,
    role: string,
    dto: NegotiateOrderPriceDto,
  ) {
    const order = await this.prisma.order.findUnique({ where: { id: orderId } });
    if (!order) {
      throw new NotFoundException('Order not found');
    }

    const negotiableStatuses = [OrderStatus.PENDING, OrderStatus.ASSIGNED];
    if (!negotiableStatuses.includes(order.status as any)) {
      throw new BadRequestException(
        `Price cannot be negotiated once the order has been accepted (current status: ${order.status})`,
      );
    }

    if (await this.isOrderAcceptedByRider(orderId, order.status)) {
      throw new BadRequestException(
        'Price cannot be negotiated once the order has been accepted.',
      );
    }

    const isCustomer = role === UserRole.CUSTOMER && order.customerId === userId;
    const isRider = role === UserRole.RIDER && order.riderId === userId;
    if (!isCustomer && !isRider) {
      throw new ForbiddenException('Only the order customer or assigned rider can negotiate price');
    }

    if (
      (isRider && order.negotiationStatus === 'PENDING_RIDER') ||
      (isCustomer && order.negotiationStatus === 'PENDING_CUSTOMER')
    ) {
      throw new BadRequestException(
        'Please accept or reject the current offer before sending a counter-offer.',
      );
    }

    if (
      (isRider && order.negotiationStatus === 'PENDING_CUSTOMER') ||
      (isCustomer && order.negotiationStatus === 'PENDING_RIDER')
    ) {
      throw new BadRequestException(
        'Waiting for the other party to respond to your current offer.',
      );
    }

    const proposed = Math.round(Number(dto.proposedPrice));
    if (!Number.isFinite(proposed) || proposed <= 0) {
      throw new BadRequestException('Proposed price must be greater than zero');
    }

    const minFloor = Number(order.minPrice || 0);
    if (minFloor > 0 && proposed < minFloor) {
      throw new BadRequestException(
        `Negotiated price (₦${proposed.toLocaleString()}) cannot be lower than the zone minimum price of ₦${minFloor.toLocaleString()}.`,
      );
    }

    const nextStatus = isRider ? 'PENDING_CUSTOMER' : 'PENDING_RIDER';
    const proposedBy = isRider ? 'RIDER' : 'CUSTOMER';
    const note = dto.note?.trim() || null;

    const updated = await this.prisma.order.update({
      where: { id: orderId },
      data: {
        negotiatedPrice: proposed,
        negotiationStatus: nextStatus,
        proposedBy,
        negotiationNote: note,
      },
    });

    await this.prisma.orderEvent.create({
      data: {
        orderId,
        status: 'PRICE_NEGOTIATION',
        description: `${isRider ? 'Courier' : 'Customer'} proposed a delivery price of ₦${proposed.toLocaleString()}${note ? ` (${note})` : ''}.`,
      },
    });

    const targetUserId = isRider ? order.customerId : order.riderId;
    if (targetUserId) {
      this.sendNotification(
        targetUserId,
        'New Price Offer 💬',
        `${isRider ? 'Your courier' : 'The customer'} proposed ₦${proposed.toLocaleString()} for order #${orderId}. Open the order to accept or counter.`,
        'PRICE_NEGOTIATION',
        { orderId, proposedPrice: String(proposed) },
      );
    }

    const [enriched] = await this.enrichOrdersWithUsers([updated], {
      hideDeliveryCode: role === UserRole.RIDER,
      role,
    });
    return enriched;
  }

  async respondToNegotiation(
    orderId: string,
    userId: string,
    role: string,
    dto: RespondNegotiationDto,
  ) {
    const order = await this.prisma.order.findUnique({ where: { id: orderId } });
    if (!order) {
      throw new NotFoundException('Order not found');
    }

    if (
      !['PENDING_CUSTOMER', 'PENDING_RIDER'].includes(order.negotiationStatus) ||
      order.negotiatedPrice === null
    ) {
      throw new BadRequestException('There is no active price offer to respond to');
    }

    const isAdmin = isRoleAdmin(role);
    if (!isAdmin && (await this.isOrderAcceptedByRider(orderId, order.status))) {
      throw new BadRequestException(
        'Price cannot be negotiated once the order has been accepted.',
      );
    }
    const expectsCustomer = order.negotiationStatus === 'PENDING_CUSTOMER';
    const isValidResponder =
      isAdmin ||
      (expectsCustomer && role === UserRole.CUSTOMER && order.customerId === userId) ||
      (!expectsCustomer && role === UserRole.RIDER && order.riderId === userId);

    if (!isValidResponder) {
      throw new ForbiddenException('You cannot respond to your own price offer');
    }

    const oldAmount = Number(order.amount);
    const newAmount = Number(order.negotiatedPrice);

    if (dto.action === 'REJECT') {
      const updated = await this.prisma.order.update({
        where: { id: orderId },
        data: { negotiationStatus: 'REJECTED' },
      });

      await this.prisma.orderEvent.create({
        data: {
          orderId,
          status: 'PRICE_REJECTED',
          description: `${expectsCustomer ? 'Customer' : 'Courier'} declined the proposed price of ₦${newAmount.toLocaleString()}. Price remains ₦${oldAmount.toLocaleString()}.`,
        },
      });

      const proposerId = expectsCustomer ? order.riderId : order.customerId;
      if (proposerId) {
        this.sendNotification(
          proposerId,
          'Price Offer Declined',
          `Your proposed price of ₦${newAmount.toLocaleString()} for order #${orderId} was declined.`,
          'PRICE_NEGOTIATION',
          { orderId },
        );
      }

      const [enriched] = await this.enrichOrdersWithUsers([updated], {
        hideDeliveryCode: role === UserRole.RIDER,
        role,
      });
      return enriched;
    }

    // ACCEPT: Adjust customer wallet for any difference between oldAmount and newAmount
    const diff = newAmount - oldAmount;
    const walletServiceUrl = process.env.WALLET_SERVICE_URL || 'http://localhost:3002';

    if (diff > 0) {
      try {
        await firstValueFrom(
          this.httpService.post(`${walletServiceUrl}/wallets/deduct`, {
            userId: order.customerId,
            amount: diff,
            reference: `neg_add_${order.id}_${Date.now()}`,
          }),
        );
      } catch (err: any) {
        const msg = err?.response?.data?.message || err?.message || 'Insufficient wallet balance';
        throw new BadRequestException(
          `Cannot accept higher price (₦${diff.toLocaleString()} additional required): ${msg}`,
        );
      }
    } else if (diff < 0) {
      try {
        await firstValueFrom(
          this.httpService.post(`${walletServiceUrl}/wallets/refund`, {
            userId: order.customerId,
            amount: Math.abs(diff),
            reference: `neg_ref_${order.id}_${Date.now()}`,
          }),
        );
      } catch (err: any) {
        throw new InternalServerErrorException(
          `Failed to refund price difference to customer wallet: ${err?.message || err}`,
        );
      }
    }

    const updated = await this.prisma.order.update({
      where: { id: orderId },
      data: {
        amount: newAmount,
        negotiationStatus: 'ACCEPTED',
      },
    });

    await this.prisma.orderEvent.create({
      data: {
        orderId,
        status: 'PRICE_AGREED',
        description: `Price agreed at ₦${newAmount.toLocaleString()} (was ₦${oldAmount.toLocaleString()}).`,
      },
    });

    const counterpartyId = expectsCustomer ? order.riderId : order.customerId;
    if (counterpartyId) {
      this.sendNotification(
        counterpartyId,
        'Price Agreed! 🤝',
        `Order #${orderId} delivery price has been agreed at ₦${newAmount.toLocaleString()}.`,
        'PRICE_AGREED',
        { orderId, amount: String(newAmount) },
      );
    }

    const [enriched] = await this.enrichOrdersWithUsers([updated], {
      hideDeliveryCode: role === UserRole.RIDER,
      role,
    });
    return enriched;
  }

  async confirmReceipt(orderId: string, userId: string, role: string) {
    const order = await this.prisma.order.findUnique({
      where: { id: orderId },
    });

    if (!order) {
      throw new NotFoundException('Order not found');
    }

    const isAdmin = isRoleAdmin(role);

    if (!isAdmin && role !== UserRole.CUSTOMER) {
      throw new ForbiddenException('Only the customer or an admin can confirm receipt and release funds');
    }

    if (!isAdmin && order.customerId !== userId) {
      throw new BadRequestException('You do not own this order');
    }

    if (order.status === OrderStatus.CANCELLED) {
      throw new BadRequestException('Cannot confirm receipt for a cancelled order');
    }

    if (!isAdmin && order.status === OrderStatus.PENDING) {
      throw new BadRequestException(
        `Cannot confirm receipt for order in ${order.status} state. A courier must be assigned and deliver your package first.`,
      );
    }

    if (order.fundsReleased && order.isReceived) {
      return {
        success: true,
        message: 'Order receipt already confirmed and funds released.',
        order,
      };
    }

    let riderPayoutAmount = order.riderPayout ? Number(order.riderPayout) : 0;
    let fundsReleased = order.fundsReleased;
    let payoutType = 'PERCENTAGE';
    const activeRiderId = order.riderId;

    if (!fundsReleased && activeRiderId) {
      const payoutResult = await this.executeRiderPayout(
        order,
        activeRiderId,
        isAdmin ? 'ADMIN_CONFIRMATION' : 'CUSTOMER_CONFIRMATION',
      );
      fundsReleased = payoutResult.fundsReleased;
      riderPayoutAmount = payoutResult.riderPayout;
      payoutType = payoutResult.payoutType;
    }

    const updated = await this.prisma.order.update({
      where: { id: orderId },
      data: {
        status: OrderStatus.DELIVERED,
        isReceived: true,
        receivedAt: new Date(),
        ...(fundsReleased ? { fundsReleased: true, riderPayout: riderPayoutAmount } : {}),
      },
    });

    await this.prisma.orderEvent.create({
      data: {
        orderId,
        status: 'CONFIRMED',
        description: isAdmin
          ? (order.riderId
            ? (payoutType === 'MONTHLY'
              ? 'Admin confirmed package received on behalf of customer. Recorded under courier monthly salary plan.'
              : `Admin confirmed package received on behalf of customer. ₦${riderPayoutAmount} released to courier wallet.`)
            : 'Admin confirmed package received on behalf of customer.')
          : (payoutType === 'MONTHLY'
            ? 'Customer confirmed package received. Recorded under courier monthly salary plan.'
            : `Customer confirmed package received. ₦${riderPayoutAmount} released to courier wallet.`),
      },
    });

    this.sendNotification(
      order.customerId,
      'Delivery Completed',
      `You confirmed receipt of order ${order.id}. Thank you for using PickAm!`,
    );

    return updated;
  }

  async getOrderHistory(
    userId: string,
    role: string,
    query: PaginationQueryDto & { userId?: string },
    adminStateId?: string,
  ) {
    const page = Number(query.page) || 1;
    const limit = Number(query.limit) || 20;
    const skip = (page - 1) * limit;

    const where: any = {};

    if (role === UserRole.RIDER) {
      where.riderId = userId;
    } else if (role === UserRole.CUSTOMER) {
      where.customerId = userId;
    } else if (isRoleAdmin(role)) {
      if (query.userId) {
        where.customerId = query.userId;
      }
      if (adminStateId && role.toUpperCase() !== UserRole.SUPER_ADMIN) {
        const stateZones = await this.prisma.zone.findMany({
          where: { stateId: adminStateId },
          select: { id: true },
        });
        const stateZoneIds = stateZones.map((z) => z.id);
        where.AND = [
          ...(where.AND || []),
          {
            OR: [
              { pickupZoneId: { in: stateZoneIds } },
              { destinationZoneId: { in: stateZoneIds } },
            ],
          },
        ];
      }
    }

    if (query.search) {
      where.OR = [
        { id: { contains: query.search, mode: 'insensitive' } },
        { recipientName: { contains: query.search, mode: 'insensitive' } },
        { recipientPhone: { contains: query.search, mode: 'insensitive' } },
        { pickupAddress: { contains: query.search, mode: 'insensitive' } },
        { destinationAddress: { contains: query.search, mode: 'insensitive' } },
      ];
    }

    if (query.status) {
      where.status = query.status.toUpperCase();
    }
    if (query.paymentStatus) {
      where.paymentStatus = query.paymentStatus.toUpperCase();
    }
    if (query.zoneId) {
      where.OR = [
        { pickupZoneId: query.zoneId },
        { destinationZoneId: query.zoneId },
      ];
    }

    if (query.startDate || query.endDate) {
      where.createdAt = {};
      if (query.startDate) {
        where.createdAt.gte = new Date(query.startDate);
      }
      if (query.endDate) {
        where.createdAt.lte = new Date(query.endDate);
      }
    }

    const orderBy: any = {};
    const sortField = query.sort || 'createdAt';
    orderBy[sortField] = query.order || 'desc';

    const [orders, total] = await Promise.all([
      this.prisma.order.findMany({
        where,
        skip,
        take: limit,
        orderBy,
      }),
      this.prisma.order.count({ where }),
    ]);

    const formattedOrders = await this.enrichOrdersWithUsers(orders, {
      hideDeliveryCode: role === UserRole.RIDER,
      role,
    });

    return buildPaginatedResponse(formattedOrders, total, page, limit);
  }

  async updateDropOffPreference(
    orderId: string,
    userId: string,
    role: string,
    dto: UpdateDropOffPreferenceDto,
  ) {
    const order = await this.prisma.order.findUnique({ where: { id: orderId } });
    if (!order) {
      throw new NotFoundException('Order not found');
    }
    if (!isRoleAdmin(role) && order.customerId !== userId) {
      throw new ForbiddenException('Only the customer who placed this order or an admin can update drop-off preferences');
    }
    if (order.status === OrderStatus.DELIVERED || order.status === OrderStatus.CANCELLED) {
      throw new BadRequestException(`Cannot update drop-off preferences when order is ${order.status}`);
    }

    const updateData: any = {};
    if (dto.unreachableAction !== undefined) {
      updateData.unreachableAction = dto.unreachableAction;
    }
    if (dto.customDropOffPartner !== undefined) {
      const normalized = this.normalizeCustomPartner(dto.customDropOffPartner);
      updateData.customDropOffPartner = normalized ? normalized : Prisma.DbNull;
    }
    if (dto.removedDropOffPartnerIds !== undefined) {
      updateData.removedDropOffPartnerIds = Array.from(
        new Set(dto.removedDropOffPartnerIds.map((id) => String(id).trim()).filter(Boolean)),
      );
    }

    await this.prisma.order.update({
      where: { id: orderId },
      data: updateData,
    });

    const nextAction =
      dto.unreachableAction || order.unreachableAction || UnreachableAction.RETURN_TO_SENDER;
    const actionLabel =
      nextAction === UnreachableAction.THIRD_PARTY_DROP_OFF
        ? 'Third-party drop-off'
        : 'Return to sender';

    await this.prisma.orderEvent.create({
      data: {
        orderId,
        status: 'DROP_OFF_PREFERENCE_UPDATED',
        description: `Unreachable-recipient instruction updated to: ${actionLabel}`,
      },
    });

    if (order.riderId) {
      this.sendNotification(
        order.riderId,
        '📋 Drop-Off Instruction Updated',
        `Customer updated unreachable-recipient preference on ${orderId} to "${actionLabel}".`,
        'ORDER_DROP_OFF_UPDATED',
        { orderId },
      );
    }

    return this.getOrderDetails(orderId, role);
  }

  async startArrivalWait(orderId: string, userId: string, role: string) {
    const order = await this.prisma.order.findUnique({ where: { id: orderId } });
    if (!order) {
      throw new NotFoundException('Order not found');
    }
    if (!isRoleAdmin(role) && order.riderId !== userId) {
      throw new ForbiddenException('Only the assigned rider or an admin can start the arrival wait countdown');
    }
    if (order.status === OrderStatus.DELIVERED || order.status === OrderStatus.CANCELLED) {
      throw new BadRequestException(`Cannot start arrival wait when order is ${order.status}`);
    }
    if (
      order.status !== OrderStatus.ASSIGNED &&
      order.status !== OrderStatus.ARRIVED_PICKUP &&
      order.status !== OrderStatus.PICKED_UP &&
      order.status !== OrderStatus.ARRIVED_DESTINATION
    ) {
      throw new BadRequestException('Order must be assigned or in transit before starting wait countdown');
    }

    if (order.riderArrivedAt) {
      return this.getOrderDetails(orderId, role);
    }

    const waitMinutes = (await this.getConfiguredWaitMinutes()) || Number(order.dropOffWaitMinutes) || 5;
    const nextStatus =
      order.status === OrderStatus.PICKED_UP ? OrderStatus.ARRIVED_DESTINATION : order.status;

    await this.prisma.order.update({
      where: { id: orderId },
      data: {
        riderArrivedAt: new Date(),
        dropOffWaitMinutes: waitMinutes,
        status: nextStatus,
      },
    });

    await this.prisma.orderEvent.create({
      data: {
        orderId,
        status: 'ARRIVAL_WAIT_STARTED',
        description: `Rider started ${waitMinutes}-minute wait countdown at destination (recipient unreachable).`,
      },
    });

    this.sendNotification(
      order.customerId,
      '⏳ Rider Waiting at Destination',
      `Your rider arrived with order ${orderId} and started the ${waitMinutes}-minute wait timer because the recipient could not be reached.`,
      'ORDER_ARRIVAL_WAIT_STARTED',
      { orderId },
    );

    return this.getOrderDetails(orderId, role);
  }

  async confirmThirdPartyDropOff(
    orderId: string,
    userId: string,
    role: string,
    code: string,
    partnerId?: string,
  ) {
    const order = await this.prisma.order.findUnique({ where: { id: orderId } });
    if (!order) {
      throw new NotFoundException('Order not found');
    }
    if (!isRoleAdmin(role) && order.riderId !== userId) {
      throw new ForbiddenException('Only the assigned rider or an admin can confirm third-party drop-off');
    }
    if (order.status === OrderStatus.DELIVERED || order.status === OrderStatus.CANCELLED) {
      throw new BadRequestException(`Cannot confirm drop-off when order is ${order.status}`);
    }

    const provided = String(code || '').trim();
    const expectedCode = String(process.env.THIRD_PARTY_DROP_OFF_TEST_CODE || '1234').trim();
    if (!/^\d{4}$/.test(provided)) {
      throw new BadRequestException('Please enter the 4-digit drop-off verification code.');
    }
    if (provided !== expectedCode) {
      throw new BadRequestException(
        'Incorrect 4-digit drop-off code. Please confirm the code with the drop-off partner.',
      );
    }

    const activeRiderId = order.riderId || (role === UserRole.RIDER ? userId : null);
    let fundsReleased = Boolean(order.fundsReleased);
    let riderPayoutAmount = order.riderPayout ? Number(order.riderPayout) : 0;
    let payoutType = 'PERCENTAGE';

    if (!fundsReleased && activeRiderId) {
      const payoutResult = await this.executeRiderPayout(
        order,
        activeRiderId,
        'CUSTOMER_CONFIRMATION',
      );
      fundsReleased = payoutResult.fundsReleased;
      riderPayoutAmount = payoutResult.riderPayout;
      payoutType = payoutResult.payoutType;
    }

    await this.prisma.order.update({
      where: { id: orderId },
      data: {
        status: OrderStatus.DELIVERED,
        isReceived: true,
        receivedAt: new Date(),
        ...(fundsReleased ? { fundsReleased: true, riderPayout: riderPayoutAmount } : {}),
      },
    });

    await this.prisma.orderEvent.create({
      data: {
        orderId,
        status: 'THIRD_PARTY_DROP_OFF_CONFIRMED',
        description: partnerId
          ? `Parcel dropped off at approved third-party partner (${partnerId}) and verified with 4-digit code. ${
              payoutType === 'MONTHLY'
                ? 'Recorded under rider monthly salary plan.'
                : `₦${riderPayoutAmount} released to rider wallet.`
            }`
          : `Parcel dropped off at approved third-party partner and verified with 4-digit code. ${
              payoutType === 'MONTHLY'
                ? 'Recorded under rider monthly salary plan.'
                : `₦${riderPayoutAmount} released to rider wallet.`
            }`,
      },
    });

    this.sendNotification(
      order.customerId,
      '📦 Dropped Off at Backup Partner',
      `Your parcel for order ${orderId} was safely dropped off with your approved third-party partner and verified with a 4-digit code.`,
      'ORDER_DELIVERED',
      { orderId, status: 'DELIVERED' },
    );

    return this.getOrderDetails(orderId, role);
  }

  /**
   * Validates and optionally uploads evidence photo to Cloudinary when configured
   * via CLOUDINARY_CLOUD_NAME + (CLOUDINARY_API_KEY & CLOUDINARY_API_SECRET or CLOUDINARY_UPLOAD_PRESET).
   * Falls back to persisting the validated URL or compressed image payload until Cloudinary is configured.
   */
  private async resolveEvidenceUrl(rawInput: string, folder: string): Promise<string> {
    const trimmed = String(rawInput || '').trim();
    const isHttpUrl = /^https?:\/\/.+/i.test(trimmed);
    const isImageDataUrl = /^data:image\/(png|jpe?g|webp|gif|heic|heif);base64,[a-z0-9+/=]+$/i.test(
      trimmed,
    );

    if (!isHttpUrl && !isImageDataUrl) {
      throw new BadRequestException(
        'Evidence image must be a valid HTTP(S) URL or base64 image payload.',
      );
    }

    if (isHttpUrl) {
      return trimmed;
    }

    let cloudName = process.env.CLOUDINARY_CLOUD_NAME?.trim();
    let apiKey = process.env.CLOUDINARY_API_KEY?.trim();
    let apiSecret = process.env.CLOUDINARY_API_SECRET?.trim();
    const uploadPreset = process.env.CLOUDINARY_UPLOAD_PRESET?.trim();
    const cloudinaryUrl = process.env.CLOUDINARY_URL?.trim();

    if ((!cloudName || !apiKey || !apiSecret) && cloudinaryUrl) {
      try {
        const parsed = new URL(cloudinaryUrl);
        if (parsed.protocol === 'cloudinary:') {
          cloudName = cloudName || parsed.hostname;
          apiKey = apiKey || decodeURIComponent(parsed.username);
          apiSecret = apiSecret || decodeURIComponent(parsed.password);
        }
      } catch {
        // Ignore malformed CLOUDINARY_URL
      }
    }

    if (cloudName && apiKey && apiSecret) {
      try {
        const timestamp = Math.floor(Date.now() / 1000);
        const signatureBase = `folder=${folder}&timestamp=${timestamp}${apiSecret}`;
        const signature = createHash('sha1').update(signatureBase).digest('hex');

        const res = await firstValueFrom(
          this.httpService.post(`https://api.cloudinary.com/v1_1/${cloudName}/image/upload`, {
            file: trimmed,
            folder,
            timestamp,
            api_key: apiKey,
            signature,
          }),
        );
        if (res.data?.secure_url) {
          return res.data.secure_url;
        }
      } catch (err: any) {
        const msg = err?.response?.data?.error?.message || err?.message || 'Cloudinary upload failed';
        throw new BadRequestException(`Failed to upload evidence image to Cloudinary: ${msg}`);
      }
    } else if (cloudName && uploadPreset) {
      try {
        const res = await firstValueFrom(
          this.httpService.post(`https://api.cloudinary.com/v1_1/${cloudName}/image/upload`, {
            file: trimmed,
            folder,
            upload_preset: uploadPreset,
          }),
        );
        if (res.data?.secure_url) {
          return res.data.secure_url;
        }
      } catch (err: any) {
        const msg = err?.response?.data?.error?.message || err?.message || 'Cloudinary upload failed';
        throw new BadRequestException(`Failed to upload evidence image to Cloudinary: ${msg}`);
      }
    }

    return trimmed;
  }

  async uploadOrderProof(
    orderId: string,
    userId: string,
    role: string,
    dto: UpdateOrderProofDto,
  ) {
    const order = await this.prisma.order.findUnique({ where: { id: orderId } });
    if (!order) {
      throw new NotFoundException('Order not found');
    }
    if (!isRoleAdmin(role) && order.riderId !== userId) {
      throw new ForbiddenException('Only the assigned rider or an admin can upload order evidence');
    }
    if (order.status === OrderStatus.CANCELLED) {
      throw new BadRequestException('Cannot upload evidence for a cancelled order');
    }
    if (!dto.pickupProofUrl && !dto.deliveryProofUrl) {
      throw new BadRequestException('Provide pickupProofUrl or deliveryProofUrl');
    }

    const updateData: any = {};
    const eventCreates: Array<{ status: string; description: string }> = [];

    if (dto.pickupProofUrl) {
      updateData.pickupProofUrl = await this.resolveEvidenceUrl(
        dto.pickupProofUrl,
        'pickam/pickup-evidence',
      );
      eventCreates.push({
        status: 'PICKUP_EVIDENCE_UPLOADED',
        description: 'Rider captured item evidence photo during pickup.',
      });
    }

    if (dto.deliveryProofUrl) {
      updateData.deliveryProofUrl = await this.resolveEvidenceUrl(
        dto.deliveryProofUrl,
        'pickam/delivery-evidence',
      );
      eventCreates.push({
        status: 'DELIVERY_EVIDENCE_UPLOADED',
        description: 'Rider uploaded delivery handover evidence photo.',
      });
    }

    await this.prisma.order.update({
      where: { id: orderId },
      data: updateData,
    });

    for (const evt of eventCreates) {
      await this.prisma.orderEvent.create({
        data: {
          orderId,
          status: evt.status,
          description: evt.description,
        },
      });
    }

    return this.getOrderDetails(orderId, role);
  }

  async getOrderDetails(orderId: string, role?: string) {
    const order = await this.prisma.order.findUnique({
      where: { id: orderId },
    });

    if (!order) {
      throw new NotFoundException('Order not found');
    }

    const [enrichedOrder] = await this.enrichOrdersWithUsers([order], {
      hideDeliveryCode: role === UserRole.RIDER,
      role,
    });

    const rawEvents = await this.prisma.orderEvent.findMany({
      where: { orderId },
      orderBy: { createdAt: 'asc' },
    });

    const events = rawEvents.map((e) => {
      let label = e.status;
      const desc = e.description || '';
      const descLower = desc.toLowerCase();
      if (e.status === OrderStatus.PENDING) {
        label = 'Order Placed';
      } else if (e.status === OrderStatus.ASSIGNED) {
        label = descLower.includes('accepted') ? 'Courier Accepted' : 'Courier Assigned';
      } else if (e.status === 'ACCEPTED') {
        label = 'Courier Accepted';
      } else if (e.status === OrderStatus.ARRIVED_PICKUP) {
        label = 'Arrived at Pickup';
      } else if (e.status === OrderStatus.PICKED_UP) {
        label = 'Package Picked Up';
      } else if (e.status === OrderStatus.ARRIVED_DESTINATION) {
        label = 'Arrived at Destination';
      } else if (e.status === 'ARRIVAL_WAIT_STARTED') {
        label = 'Waiting Countdown Started';
      } else if (e.status === 'DROP_OFF_PREFERENCE_UPDATED') {
        label = 'Drop-Off Preference Updated';
      } else if (e.status === 'PICKUP_EVIDENCE_UPLOADED') {
        label = 'Pickup Evidence Uploaded';
      } else if (e.status === 'DELIVERY_EVIDENCE_UPLOADED') {
        label = 'Delivery Evidence Uploaded';
      } else if (e.status === OrderStatus.DELIVERED) {
        label = (descLower.includes('confirmed') || descLower.includes('received'))
          ? 'Receipt Confirmed'
          : 'Delivered by Courier';
      } else if (e.status === 'CONFIRMED' || e.status === 'RECEIVED') {
        label = 'Receipt Confirmed';
      } else if (e.status === OrderStatus.CANCELLED) {
        label = 'Order Cancelled';
      }
      return {
        ...e,
        label,
        note: e.description,
      };
    });

    return {
      ...enrichedOrder,
      events,
    };
  }

  /**
   * Helper method to batch-enrich orders with customer and rider profile details from user_schema
   */
  private async enrichOrdersWithUsers(
    orders: any[],
    options: { hideDeliveryCode?: boolean; role?: string } = {},
  ) {
    if (!orders || orders.length === 0) return [];

    const customerIds = Array.from(new Set(orders.map((o) => o.customerId).filter(Boolean)));
    const riderIds = Array.from(new Set(orders.map((o) => o.riderId).filter(Boolean)));
    const userIds = Array.from(new Set([...customerIds, ...riderIds]));

    const users = await this.prisma.user.findMany({
      where: { id: { in: userIds } },
      select: {
        id: true,
        email: true,
        role: true,
        profile: {
          select: {
            firstName: true,
            lastName: true,
            phoneNumber: true,
            avatarUrl: true,
          },
        },
      },
    });

    const userMap = new Map(
      users.map((u) => [
        u.id,
        {
          id: u.id,
          email: u.email,
          role: u.role,
          firstName: u.profile?.firstName ?? null,
          lastName: u.profile?.lastName ?? null,
          phoneNumber: u.profile?.phoneNumber ?? null,
          avatarUrl: u.profile?.avatarUrl ?? null,
        },
      ]),
    );

    const riderProfiles = riderIds.length > 0
      ? await this.prisma.riderProfile.findMany({
        where: { userId: { in: riderIds } },
      })
      : [];

    const riderProfileMap = new Map(
      riderProfiles.map((rp) => [rp.userId, rp]),
    );

    const orderIds = orders.map((o) => o.id).filter(Boolean);
    const pickupLandmarkIds = orders.map((o) => o.pickupLandmarkId).filter(Boolean);
    const destLandmarkIds = orders.map((o) => o.destinationLandmarkId).filter(Boolean);
    const landmarkIds = Array.from(new Set([...pickupLandmarkIds, ...destLandmarkIds]));
    const uniqueDestLandmarkIds = Array.from(new Set(destLandmarkIds));

    const [landmarks, dropOffPartners, acceptedEvents] = await Promise.all([
      landmarkIds.length > 0
        ? this.prisma.landmark.findMany({ where: { id: { in: landmarkIds } } })
        : Promise.resolve([]),
      uniqueDestLandmarkIds.length > 0
        ? this.prisma.dropOffPartner.findMany({
          where: { landmarkId: { in: uniqueDestLandmarkIds }, status: 'ACTIVE' },
          orderBy: { name: 'asc' },
        })
        : Promise.resolve([]),
      orderIds.length > 0
        ? this.prisma.orderEvent.findMany({
          where: { orderId: { in: orderIds }, status: 'ACCEPTED' },
          select: { orderId: true },
        })
        : Promise.resolve([]),
    ]);

    const acceptedOrderIds = new Set(acceptedEvents.map((e: any) => e.orderId));

    const landmarkMap = new Map<string, any>(
      landmarks.map((l) => [l.id, l] as const),
    );
    const partnersByLandmark = new Map<string, any[]>();
    for (const p of dropOffPartners) {
      const list = partnersByLandmark.get(p.landmarkId) || [];
      list.push(p);
      partnersByLandmark.set(p.landmarkId, list);
    }

    const isRiderView = options.role === UserRole.RIDER || Boolean(options.hideDeliveryCode);
    const nowMs = Date.now();

    const configuredWaitMinutes = await this.getConfiguredWaitMinutes();

    return orders.map((o) => {
      const riderObj = o.riderId ? userMap.get(o.riderId) || null : null;
      const customerObj = o.customerId ? userMap.get(o.customerId) || null : null;
      const riderName = riderObj
        ? [riderObj.firstName, riderObj.lastName].filter(Boolean).join(" ") || riderObj.email
        : null;
      const customerName = customerObj
        ? [customerObj.firstName, customerObj.lastName].filter(Boolean).join(" ") || customerObj.email
        : null;

      const rp = o.riderId ? riderProfileMap.get(o.riderId) : null;
      const vehicleType = rp?.vehicleType || 'BIKE';
      const vehiclePlate = rp?.vehiclePlate || null;

      const enrichedRider = riderObj
        ? {
          ...riderObj,
          vehicleType,
          vehiclePlate,
          bike: `${vehicleType} (${vehiclePlate || 'Verified'})`,
        }
        : null;

      const unreachableAction =
        o.unreachableAction === UnreachableAction.THIRD_PARTY_DROP_OFF
          ? UnreachableAction.THIRD_PARTY_DROP_OFF
          : UnreachableAction.RETURN_TO_SENDER;
      const riderArrivedAtIso = o.riderArrivedAt ? new Date(o.riderArrivedAt).toISOString() : null;
      const dropOffWaitMinutes = riderArrivedAtIso
        ? Number(o.dropOffWaitMinutes) || configuredWaitMinutes
        : configuredWaitMinutes;
      const dropOffUnlocked = Boolean(
        riderArrivedAtIso &&
        nowMs >= new Date(riderArrivedAtIso).getTime() + dropOffWaitMinutes * 60 * 1000,
      );
      const removedDropOffPartnerIds: string[] = Array.isArray(o.removedDropOffPartnerIds)
        ? o.removedDropOffPartnerIds
        : [];
      const customPartner = this.normalizeCustomPartner(o.customDropOffPartner);

      const landmarkPartners = o.destinationLandmarkId
        ? partnersByLandmark.get(o.destinationLandmarkId) || []
        : [];
      const filteredLandmarkPartners = landmarkPartners.filter(
        (p) => !removedDropOffPartnerIds.includes(p.id),
      );
      const combinedApprovedPartners = [
        ...(customPartner
          ? [
            {
              id: `custom-${o.id}`,
              landmarkId: o.destinationLandmarkId || '',
              name: customPartner.name,
              phone: customPartner.phone,
              address: customPartner.address,
              notes: customPartner.notes,
              status: 'ACTIVE',
              isCustom: true,
            },
          ]
          : []),
        ...filteredLandmarkPartners.map((p) => ({ ...p, isCustom: false })),
      ];

      const emergencyDropOffPartners =
        unreachableAction === UnreachableAction.THIRD_PARTY_DROP_OFF &&
          (!isRiderView || dropOffUnlocked)
          ? combinedApprovedPartners
          : [];

      const { deliveryCode, ...orderWithoutCode } = o;
      const riderAccepted =
        acceptedOrderIds.has(o.id) ||
        [
          OrderStatus.ARRIVED_PICKUP,
          OrderStatus.PICKED_UP,
          OrderStatus.ARRIVED_DESTINATION,
          OrderStatus.DELIVERED,
        ].includes(String(o.status).toUpperCase() as OrderStatus);
      const isAdminView = isRoleAdmin(options.role || '');
      const shouldHideCode = Boolean(options.hideDeliveryCode) || (!isAdminView && !riderAccepted);

      return {
        ...(shouldHideCode ? orderWithoutCode : o),
        riderAccepted,
        amount: Number(o.amount),
        minPrice: o.minPrice !== null && o.minPrice !== undefined ? Number(o.minPrice) : 0,
        negotiatedPrice:
          o.negotiatedPrice !== null && o.negotiatedPrice !== undefined
            ? Number(o.negotiatedPrice)
            : null,
        unreachableAction,
        dropOffWaitMinutes,
        riderArrivedAt: riderArrivedAtIso,
        dropOffUnlocked,
        customDropOffPartner: customPartner,
        removedDropOffPartnerIds,
        pickupProofUrl: o.pickupProofUrl ?? null,
        deliveryProofUrl: o.deliveryProofUrl ?? null,
        allLandmarkDropOffPartners: isRiderView ? [] : landmarkPartners,
        emergencyDropOffPartners,
        pickupLandmark: o.pickupLandmarkId ? landmarkMap.get(o.pickupLandmarkId) || null : null,
        destinationLandmark: o.destinationLandmarkId
          ? landmarkMap.get(o.destinationLandmarkId) || null
          : null,
        vehicleType,
        vehiclePlate,
        customer: customerObj,
        rider: enrichedRider,
        riderName: o.riderName || riderName,
        riderPhone: o.riderPhone || riderObj?.phoneNumber || null,
        customerName: o.customerName || customerName,
        customerPhone: o.customerPhone || customerObj?.phoneNumber || null,
        customerEmail: customerObj?.email || null,
      };
    });
  }


  /**
   * Helper to fetch rich rider and vehicle metadata (type, plate, label, icon)
   */
  private async getRiderVehicleInfo(riderId?: string | null) {
    if (!riderId) {
      return {
        name: 'Your courier',
        vehicleType: 'BIKE',
        vehiclePlate: null,
        vehicleLabel: 'Motorcycle / Bike',
        icon: '🏍️',
      };
    }
    try {
      const user = await this.prisma.user.findUnique({
        where: { id: riderId },
        include: { profile: true },
      });
      const riderProfile = await this.prisma.riderProfile.findUnique({
        where: { userId: riderId },
      });

      const name = user?.profile?.firstName
        ? `${user.profile.firstName} ${user.profile.lastName || ''}`.trim()
        : 'Your courier';
      const vehicleType = (riderProfile?.vehicleType || 'BIKE').toUpperCase();
      const vehiclePlate = riderProfile?.vehiclePlate || null;

      let vehicleLabel = 'Motorcycle / Bike';
      let icon = '🏍️';
      if (vehicleType === 'VAN') {
        vehicleLabel = 'Delivery Van';
        icon = '🚐';
      } else if (vehicleType === 'CAR') {
        vehicleLabel = 'Express Car';
        icon = '🚗';
      } else if (vehicleType === 'TRUCK') {
        vehicleLabel = 'Haulage Truck';
        icon = '🚛';
      }

      const plateText = vehiclePlate ? ` (Plate: ${vehiclePlate})` : '';

      return {
        name,
        vehicleType,
        vehiclePlate,
        vehicleLabel: `${vehicleLabel}${plateText}`,
        icon,
      };
    } catch {
      return {
        name: 'Your courier',
        vehicleType: 'BIKE',
        vehiclePlate: null,
        vehicleLabel: 'Motorcycle / Bike',
        icon: '🏍️',
      };
    }
  }

  // Trigger Notification Service
  private async sendNotification(
    userId: string,
    title: string,
    message: string,
    type: string = 'ORDER_UPDATE',
    data?: Record<string, string>,
  ) {
    try {
      const notificationServiceUrl =
        process.env.NOTIFICATION_SERVICE_URL || 'http://localhost:3004';
      await firstValueFrom(
        this.httpService.post(`${notificationServiceUrl}/notifications`, {
          userId,
          title,
          message,
          type,
          data: data || {},
        }),
      );
    } catch (err: any) {
      console.warn(`Failed to dispatch notification: ${err.message}`);
    }
  }

  // Generate 4-digit delivery handover verification code
  private generateDeliveryCode(): string {
    return Math.floor(1000 + Math.random() * 9000).toString();
  }

  // Generate short, clean, human-friendly tracking code (e.g. PK-849201 or PK-7B9X2M)
  private async generateShortTrackingId(): Promise<string> {
    const chars = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
    for (let attempt = 0; attempt < 10; attempt++) {
      let code = '';
      for (let i = 0; i < 6; i++) {
        code += chars.charAt(Math.floor(Math.random() * chars.length));
      }
      const candidateId = `PK-${code}`;
      const existing = await this.prisma.order.findUnique({
        where: { id: candidateId },
        select: { id: true },
      });
      if (!existing) {
        return candidateId;
      }
    }
    // Fallback if needed
    return `PK-${Math.floor(100000 + Math.random() * 900000)}`;
  }
}
