import { Injectable, NotFoundException, BadRequestException } from '@nestjs/common';
import { PrismaService } from 'libs/prisma';
import { State as CountryState } from 'country-state-city';
import axios from 'axios';
import * as bcrypt from 'bcrypt';
import { randomBytes } from 'crypto';
import {
  CreateStateDto,
  CreateZoneDto,
  CreateLandmarkDto,
  CreatePricingMatrixDto,
  CreateDropOffPartnerDto,
  UpdateDropOffPartnerDto,
  UpdateDropOffSettingsDto,
  UpdateSubscriptionConfigDto,
  UpdateScopeSubscriptionDto,
  CreateSubscriptionPlanDto,
  UpdateSubscriptionPlanDto,
} from './dto/admin.dto';
import { PaginationQueryDto, buildPaginatedResponse } from 'libs/common';
import { UserRole, OrderStatus, SYSTEM_ROLES, RoleInfo } from 'libs/constants';

@Injectable()
export class AdminServiceService {
  constructor(private prisma: PrismaService) {}

  // ==========================================
  // STATE MANAGEMENT
  // ==========================================
  async getNigeriaStates() {
    const states = CountryState.getStatesOfCountry('NG');
    return states.map((s) => ({
      name: s.name.replace(/ State$/i, '').trim(),
      code: s.isoCode,
      fullName: s.name,
      countryCode: s.countryCode,
      latitude: s.latitude,
      longitude: s.longitude,
    }));
  }

  async seedNigeriaStates() {
    const states = await this.getNigeriaStates();
    const created: any[] = [];

    for (const stateData of states) {
      const state = await this.prisma.state.upsert({
        where: { code: stateData.code },
        update: {
          name: stateData.name,
          status: 'ACTIVE',
        },
        create: {
          name: stateData.name,
          code: stateData.code,
          status: 'ACTIVE',
        },
      });
      created.push(state);
    }

    return {
      message: `Successfully seeded ${created.length} Nigerian states`,
      count: created.length,
      states: created,
    };
  }
  async createState(dto: CreateStateDto) {
    return this.prisma.state.create({
      data: {
        name: dto.name,
        code: dto.code.toUpperCase(),
        status: dto.status || 'ACTIVE',
      },
    });
  }

  async updateState(id: string, dto: Partial<CreateStateDto>) {
    const existing = await this.prisma.state.findUnique({ where: { id } });
    if (!existing) {
      throw new NotFoundException(`State ${id} not found`);
    }
    return this.prisma.state.update({
      where: { id },
      data: {
        name: dto.name,
        code: dto.code ? dto.code.toUpperCase() : undefined,
        status: dto.status,
      },
    });
  }

  async listStates(query: PaginationQueryDto) {
    const page = Number(query.page) || 1;
    const limit = Number(query.limit) || 40;
    const skip = (page - 1) * limit;

    const where: any = {};
    if (query.search) {
      where.name = { contains: query.search, mode: 'insensitive' };
    }
    if (query.status) {
      where.status = query.status.toUpperCase();
    }

    const orderBy: any = { name: 'asc' };

    const [states, total] = await Promise.all([
      this.prisma.state.findMany({
        where,
        skip,
        take: limit,
        orderBy,
        include: { zones: { select: { id: true, name: true, basePrice: true, status: true } } },
      }),
      this.prisma.state.count({ where }),
    ]);

    return buildPaginatedResponse(states, total, page, limit);
  }

  // ==========================================
  // ZONE MANAGEMENT
  // ==========================================
  async createZone(dto: CreateZoneDto) {
    if (dto.stateId) {
      const state = await this.prisma.state.findUnique({ where: { id: dto.stateId } });
      if (!state) {
        throw new NotFoundException(`State ${dto.stateId} not found`);
      }
    }
    const minPrice = dto.minPrice !== undefined ? Number(dto.minPrice) : 0;
    if (minPrice < 0) {
      throw new BadRequestException('Minimum price cannot be negative');
    }
    if (minPrice > Number(dto.basePrice)) {
      throw new BadRequestException('Minimum price cannot exceed zone base price');
    }
    return this.prisma.zone.create({
      data: {
        name: dto.name,
        stateId: dto.stateId || null,
        basePrice: dto.basePrice,
        minPrice,
        status: dto.status || 'ACTIVE',
      },
      include: { state: true },
    });
  }

  async updateZone(id: string, dto: Partial<CreateZoneDto>) {
    const existing = await this.prisma.zone.findUnique({ where: { id } });
    if (!existing) {
      throw new NotFoundException(`Zone ${id} not found`);
    }
    if (dto.stateId) {
      const state = await this.prisma.state.findUnique({ where: { id: dto.stateId } });
      if (!state) {
        throw new NotFoundException(`State ${dto.stateId} not found`);
      }
    }
    const nextBase = dto.basePrice !== undefined ? Number(dto.basePrice) : Number(existing.basePrice);
    const nextMin = dto.minPrice !== undefined ? Number(dto.minPrice) : Number(existing.minPrice);
    if (nextMin < 0) {
      throw new BadRequestException('Minimum price cannot be negative');
    }
    if (nextMin > nextBase) {
      throw new BadRequestException('Minimum price cannot exceed zone base price');
    }
    return this.prisma.zone.update({
      where: { id },
      data: {
        name: dto.name,
        stateId: dto.stateId,
        basePrice: dto.basePrice,
        ...(dto.minPrice !== undefined ? { minPrice: dto.minPrice } : {}),
        status: dto.status,
      },
      include: { state: true },
    });
  }

  async listZones(query: PaginationQueryDto & { stateId?: string }, adminStateId?: string) {
    const page = Number(query.page) || 1;
    const limit = Number(query.limit) || 20;
    const skip = (page - 1) * limit;

    const where: any = {};
    if (query.search) {
      where.name = { contains: query.search, mode: 'insensitive' };
    }
    if (query.status) {
      where.status = query.status.toUpperCase();
    }
    const effectiveStateId = adminStateId || query.stateId;
    if (effectiveStateId) {
      where.stateId = effectiveStateId;
    }

    const orderBy: any = {};
    const sortField = query.sort || 'name';
    orderBy[sortField] = query.order || 'asc';

    const [zones, total] = await Promise.all([
      this.prisma.zone.findMany({
        where,
        skip,
        take: limit,
        orderBy,
        include: { state: { select: { id: true, name: true, code: true } }, landmarks: true },
      }),
      this.prisma.zone.count({ where }),
    ]);

    return buildPaginatedResponse(zones, total, page, limit);
  }

  // ==========================================
  // LANDMARK MANAGEMENT
  // ==========================================
  async createLandmark(dto: CreateLandmarkDto) {
    const zone = await this.prisma.zone.findUnique({
      where: { id: dto.zoneId },
    });
    if (!zone) {
      throw new NotFoundException(`Zone ${dto.zoneId} not found`);
    }

    return this.prisma.landmark.create({
      data: {
        name: dto.name,
        zoneId: dto.zoneId,
      },
    });
  }

  async listLandmarks(query: PaginationQueryDto) {
    const page = Number(query.page) || 1;
    const limit = Number(query.limit) || 20;
    const skip = (page - 1) * limit;

    const where: any = {};
    if (query.search) {
      where.name = { contains: query.search, mode: 'insensitive' };
    }
    if (query.zoneId) {
      where.zoneId = query.zoneId;
    }

    const orderBy: any = {};
    const sortField = query.sort || 'createdAt';
    orderBy[sortField] = query.order || 'desc';

    const [landmarks, total] = await Promise.all([
      this.prisma.landmark.findMany({
        where,
        skip,
        take: limit,
        orderBy,
        include: { zone: true },
      }),
      this.prisma.landmark.count({ where }),
    ]);

    return buildPaginatedResponse(landmarks, total, page, limit);
  }

  // ==========================================
  // PRICING MATRIX MANAGEMENT
  // ==========================================
  async createPricingMatrix(dto: CreatePricingMatrixDto) {
    // Prevent duplicate route pair
    const existing = await this.prisma.pricingMatrix.findFirst({
      where: { fromZoneId: dto.fromZoneId, toZoneId: dto.toZoneId },
    });
    if (existing) {
      throw new BadRequestException(
        'A pricing rule for this route already exists. You can edit the existing pricing rule instead of creating a duplicate.',
      );
    }

    const created = await this.prisma.pricingMatrix.create({
      data: {
        fromZoneId: dto.fromZoneId,
        toZoneId: dto.toZoneId,
        price: dto.price,
        ...(dto.minPrice !== undefined ? { minPrice: dto.minPrice } : {}),
        status: dto.status || 'ACTIVE',
      },
    });
    return this.enrichPricingMatrix(created);
  }

  async getPricingMatrix(id: string) {
    const matrix = await this.prisma.pricingMatrix.findUnique({ where: { id } });
    if (!matrix) {
      throw new NotFoundException('Pricing rule not found');
    }
    return this.enrichPricingMatrix(matrix);
  }

  async updatePricingMatrix(id: string, dto: Partial<CreatePricingMatrixDto>) {
    const existing = await this.prisma.pricingMatrix.findUnique({
      where: { id },
    });
    if (!existing) {
      throw new NotFoundException('Pricing rule not found');
    }

    const updated = await this.prisma.pricingMatrix.update({
      where: { id },
      data: {
        ...(dto.fromZoneId && { fromZoneId: dto.fromZoneId }),
        ...(dto.toZoneId && { toZoneId: dto.toZoneId }),
        ...(dto.price !== undefined && { price: dto.price }),
        ...(dto.minPrice !== undefined && { minPrice: dto.minPrice }),
        ...(dto.status && { status: dto.status }),
      },
    });
    return this.enrichPricingMatrix(updated);
  }

  async deletePricingMatrix(id: string) {
    const existing = await this.prisma.pricingMatrix.findUnique({ where: { id } });
    if (!existing) {
      throw new NotFoundException('Pricing rule not found');
    }
    await this.prisma.pricingMatrix.delete({ where: { id } });
    return { success: true, message: 'Pricing rule deleted successfully' };
  }

  /** Fetches zone names and formats price for a single PricingMatrix row */
  private async enrichPricingMatrix(matrix: any) {
    const [fromZone, toZone] = await Promise.all([
      this.prisma.zone.findUnique({ where: { id: matrix.fromZoneId }, select: { id: true, name: true, status: true } }),
      this.prisma.zone.findUnique({ where: { id: matrix.toZoneId }, select: { id: true, name: true, status: true } }),
    ]);
    return {
      id: matrix.id,
      price: Number(matrix.price),
      minPrice: matrix.minPrice !== null && matrix.minPrice !== undefined ? Number(matrix.minPrice) : null,
      status: matrix.status,
      createdAt: matrix.createdAt,
      updatedAt: matrix.updatedAt,
      fromZone: fromZone ?? { id: matrix.fromZoneId, name: 'Unknown', status: 'UNKNOWN' },
      toZone: toZone ?? { id: matrix.toZoneId, name: 'Unknown', status: 'UNKNOWN' },
    };
  }

  async listPricingMatrices(query: PaginationQueryDto) {
    const page = Number(query.page) || 1;
    const limit = Number(query.limit) || 20;
    const skip = (page - 1) * limit;

    const where: any = {};
    if (query.status) {
      where.status = query.status.toUpperCase();
    }
    if (query.zoneId) {
      // Find matrices involving this zone either as origin or destination
      where.OR = [
        { fromZoneId: query.zoneId },
        { toZoneId: query.zoneId },
      ];
    }

    const orderBy: any = {};
    const sortField = query.sort || 'createdAt';
    orderBy[sortField] = query.order || 'desc';

    const [matrices, total] = await Promise.all([
      this.prisma.pricingMatrix.findMany({
        where,
        skip,
        take: limit,
        orderBy,
      }),
      this.prisma.pricingMatrix.count({ where }),
    ]);

    const zoneIds = [...new Set(matrices.flatMap((m) => [m.fromZoneId, m.toZoneId]))];
    const zones = await this.prisma.zone.findMany({
      where: { id: { in: zoneIds } },
      select: { id: true, name: true, status: true },
    });
    const zoneMap = Object.fromEntries(zones.map((z) => [z.id, z]));

    const formattedMatrices = matrices.map((m) => ({
      id: m.id,
      price: Number(m.price),
      minPrice: m.minPrice !== null && m.minPrice !== undefined ? Number(m.minPrice) : null,
      status: m.status,
      createdAt: m.createdAt,
      updatedAt: m.updatedAt,
      fromZone: zoneMap[m.fromZoneId] ?? { id: m.fromZoneId, name: 'Unknown', status: 'UNKNOWN' },
      toZone: zoneMap[m.toZoneId] ?? { id: m.toZoneId, name: 'Unknown', status: 'UNKNOWN' },
    }));

    return buildPaginatedResponse(formattedMatrices, total, page, limit);
  }

  // ==========================================
  // PRICING CALCULATION LOGIC (USED BY ORDER SERVICE & PUBLIC API)
  // ==========================================
  async calculateDeliveryPrice(query: {
    fromZoneId?: string;
    toZoneId?: string;
    fromLandmarkId?: string;
    toLandmarkId?: string;
  }) {
    let pickupZoneId = query.fromZoneId;
    let destinationZoneId = query.toZoneId;
    const fromLandmarkId = query.fromLandmarkId;
    const toLandmarkId = query.toLandmarkId;

    if (fromLandmarkId && toLandmarkId) {
      const pickupLandmark = await this.prisma.landmark.findUnique({
        where: { id: fromLandmarkId },
        include: { zone: true },
      });
      if (!pickupLandmark) {
        throw new NotFoundException(`Pickup landmark ${fromLandmarkId} not found`);
      }

      const destinationLandmark = await this.prisma.landmark.findUnique({
        where: { id: toLandmarkId },
        include: { zone: true },
      });
      if (!destinationLandmark) {
        throw new NotFoundException(`Destination landmark ${toLandmarkId} not found`);
      }

      pickupZoneId = pickupLandmark.zoneId;
      destinationZoneId = destinationLandmark.zoneId;
    } else if (!pickupZoneId || !destinationZoneId) {
      throw new BadRequestException(
        'Please provide either pickup and destination zones, or pickup and destination landmarks.',
      );
    }

    const [fromZone, toZone] = await Promise.all([
      this.prisma.zone.findUnique({ where: { id: pickupZoneId } }),
      this.prisma.zone.findUnique({ where: { id: destinationZoneId } }),
    ]);

    if (!fromZone) {
      throw new NotFoundException('Origin zone not found');
    }
    if (!toZone) {
      throw new NotFoundException('Destination zone not found');
    }

    // 1. Same-zone delivery -> zone basePrice is the minimum allowed route price
    if (pickupZoneId === destinationZoneId) {
      const price = Number(fromZone.basePrice);
      const minPrice = price;
      return {
        ...(fromLandmarkId && { fromLandmarkId }),
        ...(toLandmarkId && { toLandmarkId }),
        fromZoneId: pickupZoneId,
        toZoneId: destinationZoneId,
        fromZoneName: fromZone.name,
        toZoneName: toZone.name,
        price,
        amount: price,
        minPrice,
        type: 'SAME_ZONE',
      };
    }

    // 2. Zone-to-Zone delivery lookup in PricingMatrix (checks direct route, then reverse route as fallback)
    let matrix = await this.prisma.pricingMatrix.findFirst({
      where: {
        fromZoneId: pickupZoneId,
        toZoneId: destinationZoneId,
        status: 'ACTIVE',
      },
    });

    if (!matrix) {
      // Fallback: check reverse route (toZoneId -> fromZoneId)
      matrix = await this.prisma.pricingMatrix.findFirst({
        where: {
          fromZoneId: destinationZoneId,
          toZoneId: pickupZoneId,
          status: 'ACTIVE',
        },
      });
    }

    if (!matrix) {
      throw new BadRequestException(
        `Delivery pricing between zone "${fromZone.name}" and zone "${toZone.name}" has not been configured yet.`,
      );
    }

    const price = Number(matrix.price);
    const minPrice = price;
    return {
      ...(fromLandmarkId && { fromLandmarkId }),
      ...(toLandmarkId && { toLandmarkId }),
      fromZoneId: pickupZoneId,
      toZoneId: destinationZoneId,
      fromZoneName: fromZone.name,
      toZoneName: toZone.name,
      price,
      amount: price,
      minPrice,
      type: 'ZONE_TO_ZONE',
    };
  }

  // ==========================================
  // DASHBOARD STATISTICS
  // ==========================================
  async getDashboardStats(adminStateId?: string) {
    const activeOrderStatuses = [
      OrderStatus.PENDING,
      OrderStatus.ASSIGNED,
      OrderStatus.PICKED_UP,
    ];

    let scopedZoneIds: string[] | null = null;
    if (adminStateId) {
      const stateZones = await this.prisma.zone.findMany({
        where: { stateId: adminStateId },
        select: { id: true },
      });
      scopedZoneIds = stateZones.map((z) => z.id);
    }

    const orderScopeWhere: any = scopedZoneIds
      ? {
          OR: [
            { pickupZoneId: { in: scopedZoneIds } },
            { destinationZoneId: { in: scopedZoneIds } },
          ],
        }
      : {};

    let scopedRiderIds: string[] | null = null;
    if (scopedZoneIds) {
      const rz = await this.prisma.riderZone.findMany({
        where: { zoneId: { in: scopedZoneIds } },
        select: { riderId: true },
      });
      scopedRiderIds = Array.from(new Set(rz.map((r) => r.riderId)));
    }

    const [
      zonesCount,
      landmarksCount,
      totalCustomers,
      totalRiders,
      activeDeliveries,
      completedDeliveries,
      cancelledDeliveries,
      revenueAggregate,
    ] = await Promise.all([
      // Admin schema
      this.prisma.zone.count({
        where: adminStateId ? { stateId: adminStateId } : undefined,
      }),
      this.prisma.landmark.count({
        where: scopedZoneIds ? { zoneId: { in: scopedZoneIds } } : undefined,
      }),

      // User schema — customers only (exclude ADMIN / SUPER_ADMIN / RIDER)
      this.prisma.user.count({
        where: { role: UserRole.CUSTOMER },
      }),

      // User schema — riders only
      this.prisma.user.count({
        where: scopedRiderIds
          ? { role: UserRole.RIDER, id: { in: scopedRiderIds } }
          : { role: UserRole.RIDER },
      }),

      // Order schema — in-flight orders
      this.prisma.order.count({
        where: { ...orderScopeWhere, status: { in: activeOrderStatuses } },
      }),

      // Order schema — successfully delivered
      this.prisma.order.count({
        where: { ...orderScopeWhere, status: OrderStatus.DELIVERED },
      }),

      // Order schema — cancelled
      this.prisma.order.count({
        where: { ...orderScopeWhere, status: OrderStatus.CANCELLED },
      }),

      // Revenue: sum of amounts for all DELIVERED (paid) orders
      this.prisma.order.aggregate({
        _sum: { amount: true },
        where: { ...orderScopeWhere, status: OrderStatus.DELIVERED },
      }),
    ]);

    const totalRevenueUnits = revenueAggregate._sum.amount
      ? Number(revenueAggregate._sum.amount)
      : 0;

    return {
      totalUsers: totalCustomers,
      totalRiders,
      revenue: totalRevenueUnits,
      totalRevenue: totalRevenueUnits,
      activeZones: zonesCount,
      activeLandmarks: landmarksCount,
      activeDeliveries,
      completedDeliveries,
      cancelledDeliveries,
      totalRegisteredUsers: totalCustomers,
      totalRegisteredRiders: totalRiders,
      totalRevenueUnits,
      users: { total: totalCustomers, customers: totalCustomers, riders: totalRiders },
      riders: { total: totalRiders },
      orders: {
        active: activeDeliveries,
        completed: completedDeliveries,
        cancelled: cancelledDeliveries,
      },
      zones: { active: zonesCount, total: zonesCount },
      landmarks: { active: landmarksCount, total: landmarksCount },
    };
  }

  // ==========================================
  // REVENUE — LAST 14 DAYS (DAILY CHART DATA)
  // ==========================================
  async getRevenueChart() {
    const now = new Date();
    const since = new Date(now);
    since.setDate(since.getDate() - 13); // inclusive: today − 13 = 14 days
    since.setHours(0, 0, 0, 0);

    // Pull all delivered orders in the window (matched by completion date or creation date)
    const orders = await this.prisma.order.findMany({
      where: {
        status: OrderStatus.DELIVERED,
        OR: [
          { receivedAt: { gte: since } },
          { updatedAt: { gte: since } },
          { createdAt: { gte: since } },
        ],
      },
      select: { amount: true, receivedAt: true, updatedAt: true, createdAt: true },
    });

    // Build a map keyed by YYYY-MM-DD
    const dailyMap = new Map<string, number>();
    for (let i = 0; i < 14; i++) {
      const d = new Date(since);
      d.setDate(d.getDate() + i);
      const key = d.toISOString().slice(0, 10);
      dailyMap.set(key, 0);
    }

    for (const order of orders) {
      const completionDate = order.receivedAt || order.updatedAt || order.createdAt;
      const key = completionDate.toISOString().slice(0, 10);
      if (dailyMap.has(key)) {
        dailyMap.set(key, dailyMap.get(key)! + Number(order.amount));
      }
    }

    const days = Array.from(dailyMap.entries()).map(([date, revenue]) => ({
      date,
      revenue,
    }));

    const periodRevenue = days.reduce((sum, d) => sum + d.revenue, 0);

    const allTimeAgg = await this.prisma.order.aggregate({
      _sum: { amount: true },
      where: { status: OrderStatus.DELIVERED },
    });
    const allTimeRevenue = allTimeAgg._sum.amount ? Number(allTimeAgg._sum.amount) : periodRevenue;

    const peakDay = days.reduce(
      (max, d) => (d.revenue > max.revenue ? d : max),
      days[0],
    );

    return {
      period: { from: since.toISOString().slice(0, 10), to: now.toISOString().slice(0, 10) },
      totalRevenue: allTimeRevenue,
      periodRevenue,
      allTimeRevenue,
      peakDay,
      days,
    };
  }

  // ==========================================
  // RECENT ORDERS (LAST 10, SYSTEM-WIDE)
  // ==========================================
  async getRecentOrders(limit = 10) {
    const orders = await this.prisma.order.findMany({
      take: limit,
      orderBy: { createdAt: 'desc' },
      select: {
        id: true,
        customerId: true,
        riderId: true,
        pickupAddress: true,
        destinationAddress: true,
        amount: true,
        status: true,
        paymentStatus: true,
        createdAt: true,
        updatedAt: true,
      },
    });

    // Enrich with basic customer profile (same DB)
    const enriched = await Promise.all(
      orders.map(async (order) => {
        const customer = await this.prisma.user.findUnique({
          where: { id: order.customerId },
          select: {
            id: true,
            email: true,
            profile: {
              select: { firstName: true, lastName: true, phoneNumber: true },
            },
          },
        });
        return {
          ...order,
          amount: Number(order.amount),
          customer: customer
            ? {
                id: customer.id,
                email: customer.email,
                firstName: customer.profile?.firstName ?? null,
                lastName: customer.profile?.lastName ?? null,
                phoneNumber: customer.profile?.phoneNumber ?? null,
              }
            : null,
        };
      }),
    );

    return { total: enriched.length, orders: enriched };
  }

  // ==========================================
  // USER LOCATION & GEOCODING SERVICES
  // ==========================================
  async getStateByCoordinates(params: { latitude?: number; longitude?: number; lat?: number; lng?: number; lon?: number }) {
    const lat = params.latitude ?? params.lat;
    const lon = params.longitude ?? params.lng ?? params.lon;

    if (lat === undefined || lon === undefined || isNaN(Number(lat)) || isNaN(Number(lon))) {
      throw new BadRequestException('Valid latitude and longitude coordinates are required');
    }

    const numericLat = Number(lat);
    const numericLon = Number(lon);

    if (numericLat < -90 || numericLat > 90 || numericLon < -180 || numericLon > 180) {
      throw new BadRequestException('Coordinates out of valid range: latitude must be between -90 and 90, longitude between -180 and 180');
    }

    let nominatimData: any = null;
    let rawStateName = '';
    let isoCode = '';
    let stateCode = '';

    try {
      const response = await axios.get('https://nominatim.openstreetmap.org/reverse', {
        params: {
          format: 'jsonv2',
          lat: numericLat,
          lon: numericLon,
        },
        headers: {
          'User-Agent': 'PickamBackend/1.0 (contact@pickam.com)',
          'Accept-Language': 'en',
        },
        timeout: 8000,
      });

      nominatimData = response.data;
      const addr = nominatimData?.address || {};

      rawStateName =
        addr.state ||
        addr.state_district ||
        addr.county ||
        addr.region ||
        addr.province ||
        addr.city ||
        '';

      isoCode = addr['ISO3166-2-lvl4'] || '';
      if (isoCode && isoCode.startsWith('NG-')) {
        stateCode = isoCode.replace('NG-', '').trim();
      }
    } catch (err) {
      // Nominatim network fallback
    }

    const cleanStateName = rawStateName
      ? rawStateName.replace(/\s+State$/i, '').trim()
      : '';

    let matchedState: any = null;

    if (stateCode) {
      matchedState = await this.prisma.state.findFirst({
        where: { code: { equals: stateCode, mode: 'insensitive' } },
        include: { zones: { where: { status: 'ACTIVE' }, select: { id: true, name: true, basePrice: true, minPrice: true, status: true } } },
      });
    }

    if (!matchedState && cleanStateName) {
      matchedState = await this.prisma.state.findFirst({
        where: { name: { equals: cleanStateName, mode: 'insensitive' } },
        include: { zones: { where: { status: 'ACTIVE' }, select: { id: true, name: true, basePrice: true, minPrice: true, status: true } } },
      });
    }

    if (!matchedState && cleanStateName) {
      matchedState = await this.prisma.state.findFirst({
        where: { name: { contains: cleanStateName, mode: 'insensitive' } },
        include: { zones: { where: { status: 'ACTIVE' }, select: { id: true, name: true, basePrice: true, minPrice: true, status: true } } },
      });
    }

    return {
      success: true,
      coordinates: {
        latitude: numericLat,
        longitude: numericLon,
      },
      geocoded: {
        rawState: rawStateName || null,
        cleanedStateName: cleanStateName || null,
        isoCode: isoCode || null,
        stateCode: stateCode || null,
        displayName: nominatimData?.display_name || null,
        address: nominatimData?.address || null,
      },
      matchedState: matchedState
        ? {
            id: matchedState.id,
            name: matchedState.name,
            code: matchedState.code,
            status: matchedState.status,
            activeZonesCount: matchedState.zones.length,
            zones: matchedState.zones.map((z: any) => ({
              ...z,
              basePrice: Number(z.basePrice),
              minPrice: Number(z.minPrice || 0),
            })),
          }
        : null,
    };
  }

  async getZonesByState(dto: { stateId?: string; state?: string; stateName?: string }) {
    const stateId = dto.stateId?.trim();
    const queryState = (dto.state || dto.stateName)?.trim();

    if (!stateId && !queryState) {
      throw new BadRequestException('Please provide a stateId or state name');
    }

    let matchedState: any = null;

    if (stateId) {
      matchedState = await this.prisma.state.findUnique({
        where: { id: stateId },
      });
    }

    if (!matchedState && queryState) {
      const cleanName = queryState.replace(/\s+State$/i, '').trim();
      matchedState = await this.prisma.state.findFirst({
        where: {
          OR: [
            { name: { equals: cleanName, mode: 'insensitive' } },
            { code: { equals: cleanName, mode: 'insensitive' } },
            { name: { contains: cleanName, mode: 'insensitive' } },
          ],
        },
      });
    }

    if (!matchedState) {
      throw new NotFoundException(`State '${stateId || queryState}' not found in database`);
    }

    const zones = await this.prisma.zone.findMany({
      where: {
        stateId: matchedState.id,
      },
      orderBy: { name: 'asc' },
      include: {
        _count: { select: { landmarks: true } },
      },
    });

    const formattedZones = zones.map((z) => ({
      id: z.id,
      name: z.name,
      stateId: z.stateId,
      basePrice: Number(z.basePrice),
      minPrice: Number(z.minPrice || 0),
      status: z.status,
      landmarksCount: z._count.landmarks,
      createdAt: z.createdAt,
      updatedAt: z.updatedAt,
    }));

    return {
      success: true,
      state: {
        id: matchedState.id,
        name: matchedState.name,
        code: matchedState.code,
        status: matchedState.status,
      },
      totalZones: formattedZones.length,
      zones: formattedZones,
    };
  }

  async getLandmarksByZone(dto: { zoneId?: string; zone?: string; zoneName?: string }) {
    const zoneId = dto.zoneId?.trim();
    const queryZone = (dto.zone || dto.zoneName)?.trim();

    if (!zoneId && !queryZone) {
      throw new BadRequestException('Please provide a zoneId or zone name');
    }

    let matchedZone: any = null;

    if (zoneId) {
      matchedZone = await this.prisma.zone.findUnique({
        where: { id: zoneId },
        include: { state: { select: { id: true, name: true, code: true } } },
      });
    }

    if (!matchedZone && queryZone) {
      matchedZone = await this.prisma.zone.findFirst({
        where: {
          OR: [
            { name: { equals: queryZone, mode: 'insensitive' } },
            { name: { contains: queryZone, mode: 'insensitive' } },
          ],
        },
        include: { state: { select: { id: true, name: true, code: true } } },
      });
    }

    if (!matchedZone) {
      throw new NotFoundException(`Zone '${zoneId || queryZone}' not found in database`);
    }

    const landmarks = await this.prisma.landmark.findMany({
      where: {
        zoneId: matchedZone.id,
      },
      orderBy: { name: 'asc' },
    });

    return {
      success: true,
      zone: {
        id: matchedZone.id,
        name: matchedZone.name,
        basePrice: Number(matchedZone.basePrice),
        minPrice: Number(matchedZone.minPrice || 0),
        status: matchedZone.status,
        state: matchedZone.state,
      },
      totalLandmarks: landmarks.length,
      landmarks: landmarks.map((lm) => ({
        id: lm.id,
        name: lm.name,
        zoneId: lm.zoneId,
        createdAt: lm.createdAt,
        updatedAt: lm.updatedAt,
      })),
    };
  }

  // ==========================================
  // DROP-OFF PARTNER MANAGEMENT
  // ==========================================

  async createDropOffPartner(dto: CreateDropOffPartnerDto) {
    const landmark = await this.prisma.landmark.findUnique({ where: { id: dto.landmarkId } });
    if (!landmark) throw new NotFoundException('Landmark not found');

    const normalizedEmail = dto.email ? dto.email.trim().toLowerCase() : null;
    let userId: string | null = null;
    let temporaryPassword: string | null = null;
    let emailSent = false;

    if (normalizedEmail) {
      const existingUser = await this.prisma.user.findUnique({ where: { email: normalizedEmail } });
      if (existingUser) {
        throw new BadRequestException(`An account with email ${normalizedEmail} already exists.`);
      }

      temporaryPassword =
        dto.password && dto.password.trim().length >= 6
          ? dto.password.trim()
          : `Pickam-${randomBytes(4).toString('hex')}`;

      const hashedPassword = await bcrypt.hash(temporaryPassword, 10);
      const nameParts = dto.name.trim().split(/\s+/);
      const firstName = nameParts[0] || dto.name.trim();
      const lastName = nameParts.slice(1).join(' ') || 'Partner';

      const createdUser = await this.prisma.user.create({
        data: {
          email: normalizedEmail,
          password: hashedPassword,
          role: UserRole.DROP_OFF_PARTNER,
          status: 'ACTIVE',
          isVerified: true,
          profile: {
            create: {
              firstName,
              lastName,
              phoneNumber: dto.phone.trim(),
            },
          },
        },
      });
      userId = createdUser.id;
    }

    const partner = await this.prisma.dropOffPartner.create({
      data: {
        name: dto.name.trim(),
        email: normalizedEmail,
        userId,
        phone: dto.phone.trim(),
        address: dto.address.trim(),
        landmarkId: dto.landmarkId,
        notes: dto.notes || null,
        status: 'ACTIVE',
      },
      include: { landmark: { select: { id: true, name: true, zoneId: true } } },
    });

    // Send invitation email with login email & password
    if (normalizedEmail && temporaryPassword) {
      const notificationUrl = process.env.NOTIFICATION_SERVICE_URL || 'http://localhost:3004';
      const subject = 'You have been invited as a Pickam Drop-Off Partner';
      const message = [
        `Hello ${partner.name},`,
        '',
        `You have been invited to join Pickam as an Emergency Drop-Off Partner at ${landmark.name}.`,
        '',
        'Your account login details:',
        `Email: ${normalizedEmail}`,
        `Password: ${temporaryPassword}`,
        '',
        `Location: ${partner.address}`,
        '',
        'Please sign in and keep your credentials secure.',
        '— Pickam Team',
      ].join('\n');

      const html = `
        <div style="font-family: Arial, sans-serif; max-width: 560px; margin: 0 auto; padding: 24px; border: 1px solid #e5e7eb; border-radius: 12px;">
          <h2 style="color: #111827; margin-top: 0;">Welcome to Pickam Drop-Off Network</h2>
          <p style="color: #374151; font-size: 14px; line-height: 1.6;">
            Hello <strong>${partner.name}</strong>, you have been invited as an Emergency Drop-Off Partner assigned to <strong>${landmark.name}</strong>.
          </p>
          <div style="background: #f9fafb; border: 1px solid #e5e7eb; border-radius: 8px; padding: 16px; margin: 16px 0;">
            <p style="margin: 0 0 8px 0; font-size: 13px; color: #6b7280;">Your Login Credentials</p>
            <p style="margin: 4px 0; font-size: 14px;"><strong>Email:</strong> ${normalizedEmail}</p>
            <p style="margin: 4px 0; font-size: 14px;"><strong>Password:</strong> <code style="background: #eef2ff; padding: 2px 6px; border-radius: 4px;">${temporaryPassword}</code></p>
          </div>
          <p style="color: #374151; font-size: 13px;"><strong>Station Address:</strong> ${partner.address}</p>
          <p style="color: #6b7280; font-size: 12px; margin-top: 20px;">Please keep your password safe and change it after your first login.</p>
        </div>
      `;

      try {
        await axios.post(`${notificationUrl}/notifications/email`, {
          to: normalizedEmail,
          subject,
          message,
          html,
        });
        emailSent = true;
      } catch (err: any) {
        console.warn('[AdminService] Failed to send drop-off partner invite email:', err?.message);
      }

      // Also create an in-app welcome notification (without storing plaintext password)
      if (userId) {
        axios
          .post(`${notificationUrl}/notifications`, {
            userId,
            title: 'Welcome, Drop-Off Partner!',
            message: `Your account for ${partner.name} at ${landmark.name} is active. Check your email (${normalizedEmail}) for your login details.`,
            type: 'PARTNER_INVITE',
          })
          .catch(() => {});
      }
    }

    return {
      ...partner,
      ...(normalizedEmail
        ? {
            invite: {
              accountCreated: Boolean(userId),
              email: normalizedEmail,
              temporaryPassword,
              emailSent,
            },
          }
        : {}),
    };
  }

  async listDropOffPartners(query: PaginationQueryDto & { landmarkId?: string; status?: string }) {
    const page = Number(query.page) || 1;
    const limit = Number(query.limit) || 20;
    const skip = (page - 1) * limit;

    const where: any = {};
    if (query.landmarkId) where.landmarkId = query.landmarkId;
    if (query.status) where.status = query.status.toUpperCase();

    const [partners, total] = await Promise.all([
      this.prisma.dropOffPartner.findMany({
        where,
        skip,
        take: limit,
        orderBy: { createdAt: 'desc' },
        include: { landmark: { select: { id: true, name: true, zoneId: true } } },
      }),
      this.prisma.dropOffPartner.count({ where }),
    ]);

    return buildPaginatedResponse(partners, total, page, limit);
  }

  async getDropOffPartner(id: string) {
    const partner = await this.prisma.dropOffPartner.findUnique({
      where: { id },
      include: { landmark: { select: { id: true, name: true, zoneId: true } } },
    });
    if (!partner) throw new NotFoundException('Drop-off partner not found');
    return partner;
  }

  async updateDropOffPartner(id: string, dto: UpdateDropOffPartnerDto) {
    await this.getDropOffPartner(id);
    return this.prisma.dropOffPartner.update({
      where: { id },
      data: {
        ...(dto.name !== undefined && { name: dto.name }),
        ...(dto.email !== undefined && { email: dto.email ? dto.email.trim().toLowerCase() : null }),
        ...(dto.phone !== undefined && { phone: dto.phone }),
        ...(dto.address !== undefined && { address: dto.address }),
        ...(dto.status !== undefined && { status: dto.status.toUpperCase() }),
        ...(dto.notes !== undefined && { notes: dto.notes }),
      },
      include: { landmark: { select: { id: true, name: true, zoneId: true } } },
    });
  }

  async deleteDropOffPartner(id: string) {
    await this.getDropOffPartner(id);
    await this.prisma.dropOffPartner.delete({ where: { id } });
    return { id, deleted: true };
  }

  async getDropOffPartnersByLandmark(landmarkId: string) {
    const partners = await this.prisma.dropOffPartner.findMany({
      where: { landmarkId, status: 'ACTIVE' },
      orderBy: { name: 'asc' },
    });
    return partners;
  }

  // ==========================================
  // PLATFORM DROP-OFF SETTINGS
  // ==========================================
  async getDropOffSettings() {
    const fallback = Math.min(60, Math.max(1, Number(process.env.DROP_OFF_WAIT_MINUTES) || 5));
    const setting = await this.prisma.platformSetting.findUnique({
      where: { key: 'DROP_OFF_WAIT_MINUTES' },
    });
    const parsed = setting ? Number(setting.value) : NaN;
    const dropOffWaitMinutes =
      Number.isFinite(parsed) && parsed >= 1 && parsed <= 60 ? Math.round(parsed) : fallback;
    return {
      dropOffWaitMinutes,
      updatedAt: setting?.updatedAt || null,
    };
  }

  async updateDropOffSettings(dto: UpdateDropOffSettingsDto) {
    const minutes = Math.round(Number(dto.dropOffWaitMinutes));
    if (!Number.isFinite(minutes) || minutes < 1 || minutes > 60) {
      throw new BadRequestException('dropOffWaitMinutes must be between 1 and 60');
    }
    const saved = await this.prisma.platformSetting.upsert({
      where: { key: 'DROP_OFF_WAIT_MINUTES' },
      create: {
        key: 'DROP_OFF_WAIT_MINUTES',
        value: String(minutes),
      },
      update: {
        value: String(minutes),
      },
    });
    return {
      dropOffWaitMinutes: Number(saved.value),
      updatedAt: saved.updatedAt,
    };
  }

  // ==========================================
  // RIDER SUBSCRIPTION CONFIG & PLANS
  // ==========================================
  async getSubscriptionConfig() {
    const setting = await this.prisma.platformSetting.findUnique({
      where: { key: 'SUBSCRIPTION_GLOBAL_ENABLED' },
    });
    return {
      globalEnabled: setting?.value === 'true',
      updatedAt: setting?.updatedAt || null,
    };
  }

  async updateSubscriptionConfig(dto: UpdateSubscriptionConfigDto) {
    const saved = await this.prisma.platformSetting.upsert({
      where: { key: 'SUBSCRIPTION_GLOBAL_ENABLED' },
      create: {
        key: 'SUBSCRIPTION_GLOBAL_ENABLED',
        value: dto.globalEnabled ? 'true' : 'false',
      },
      update: {
        value: dto.globalEnabled ? 'true' : 'false',
      },
    });
    return {
      globalEnabled: saved.value === 'true',
      updatedAt: saved.updatedAt,
    };
  }

  async updateStateSubscription(stateId: string, dto: UpdateScopeSubscriptionDto) {
    const state = await this.prisma.state.findUnique({ where: { id: stateId } });
    if (!state) {
      throw new NotFoundException(`State ${stateId} not found`);
    }
    return this.prisma.state.update({
      where: { id: stateId },
      data: {
        subscriptionEnabled:
          dto.subscriptionEnabled === undefined ? null : dto.subscriptionEnabled,
      },
    });
  }

  async updateZoneSubscription(zoneId: string, dto: UpdateScopeSubscriptionDto) {
    const zone = await this.prisma.zone.findUnique({ where: { id: zoneId } });
    if (!zone) {
      throw new NotFoundException(`Zone ${zoneId} not found`);
    }
    return this.prisma.zone.update({
      where: { id: zoneId },
      data: {
        subscriptionEnabled:
          dto.subscriptionEnabled === undefined ? null : dto.subscriptionEnabled,
      },
      include: { state: { select: { id: true, name: true, code: true } } },
    });
  }

  private async ensureStarterSubscriptionPlans() {
    const count = await this.prisma.subscriptionPlan.count();
    if (count > 0) return;
    await this.prisma.subscriptionPlan.createMany({
      data: [
        {
          name: 'Daily Pass',
          description: 'Keep 100% of every delivery fare for 24 hours (0% platform fee).',
          durationDays: 1,
          price: 1500,
          commissionRate: 100,
          status: 'ACTIVE',
        },
        {
          name: 'Weekly Pass',
          description: 'Keep 100% of every delivery fare for 7 days (0% platform fee).',
          durationDays: 7,
          price: 8000,
          commissionRate: 100,
          status: 'ACTIVE',
        },
        {
          name: 'Monthly Pass',
          description: 'Keep 100% of every delivery fare for 30 days (0% platform fee).',
          durationDays: 30,
          price: 25000,
          commissionRate: 100,
          status: 'ACTIVE',
        },
      ],
    });
  }

  async listSubscriptionPlans(includeInactive = false) {
    await this.ensureStarterSubscriptionPlans();
    const plans = await this.prisma.subscriptionPlan.findMany({
      where: includeInactive ? undefined : { status: 'ACTIVE' },
      orderBy: [{ durationDays: 'asc' }, { price: 'asc' }],
    });
    return plans.map((p) => ({
      ...p,
      price: Number(p.price),
      commissionRate: Number(p.commissionRate),
    }));
  }

  async createSubscriptionPlan(dto: CreateSubscriptionPlanDto) {
    const created = await this.prisma.subscriptionPlan.create({
      data: {
        name: dto.name.trim(),
        description: dto.description?.trim() || null,
        durationDays: Math.round(Number(dto.durationDays)),
        price: Number(dto.price),
        commissionRate: dto.commissionRate !== undefined ? Number(dto.commissionRate) : 100,
        status: (dto.status || 'ACTIVE').toUpperCase(),
      },
    });
    return {
      ...created,
      price: Number(created.price),
      commissionRate: Number(created.commissionRate),
    };
  }

  async updateSubscriptionPlan(id: string, dto: UpdateSubscriptionPlanDto) {
    const existing = await this.prisma.subscriptionPlan.findUnique({ where: { id } });
    if (!existing) {
      throw new NotFoundException(`Subscription plan ${id} not found`);
    }
    const updated = await this.prisma.subscriptionPlan.update({
      where: { id },
      data: {
        ...(dto.name !== undefined && { name: dto.name.trim() }),
        ...(dto.description !== undefined && { description: dto.description?.trim() || null }),
        ...(dto.durationDays !== undefined && { durationDays: Math.round(Number(dto.durationDays)) }),
        ...(dto.price !== undefined && { price: Number(dto.price) }),
        ...(dto.commissionRate !== undefined && { commissionRate: Number(dto.commissionRate) }),
        ...(dto.status !== undefined && { status: dto.status.toUpperCase() }),
      },
    });
    return {
      ...updated,
      price: Number(updated.price),
      commissionRate: Number(updated.commissionRate),
    };
  }

  async deleteSubscriptionPlan(id: string) {
    const existing = await this.prisma.subscriptionPlan.findUnique({ where: { id } });
    if (!existing) {
      throw new NotFoundException(`Subscription plan ${id} not found`);
    }
    await this.prisma.subscriptionPlan.delete({ where: { id } });
    return { id, deleted: true };
  }

  // ==========================================
  // ROLE MANAGEMENT (SYSTEM ROLES)
  // ==========================================
  listRoles(): RoleInfo[] {
    return SYSTEM_ROLES;
  }

  getRole(name: string): RoleInfo {
    const upper = name.toUpperCase().trim();
    const role = SYSTEM_ROLES.find((r) => r.name === upper);
    if (!role) {
      throw new NotFoundException(`Role '${name}' not found`);
    }
    return role;
  }
}

