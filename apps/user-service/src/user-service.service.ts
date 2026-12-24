import {
  Injectable,
  ConflictException,
  UnauthorizedException,
  ForbiddenException,
  NotFoundException,
  BadRequestException,
  OnModuleInit,
} from '@nestjs/common';
import { PrismaService } from 'libs/prisma';
import { AuthService } from 'libs/auth';
import { JwtService } from '@nestjs/jwt';
import { HttpService } from '@nestjs/axios';
import { RegisterDto } from './dto/register.dto';
import { LoginDto } from './dto/login.dto';
import { UpdateProfileDto } from './dto/update-profile.dto';
import { UpdateRiderProfileDto } from './dto/rider-profile.dto';
import { UserRole, RiderStatus, SYSTEM_ROLES, RoleInfo, isRoleAdmin } from 'libs/constants';
import { firstValueFrom } from 'rxjs';
import {
  SocialLoginDto,
  LinkSocialDto,
  AddPasswordDto,
  ChangePasswordDto,
  AdminUpdateUserDto,
  CreateAdminDto,
  AssignRoleDto,
  AssignAdminStateDto,
  CreateRoleDto,
  UpdateScopeSubscriptionDto,
  SubscribeRiderDto,
} from 'libs/dto';
import * as crypto from 'crypto';
import * as bcrypt from 'bcrypt';
import { PaginationQueryDto, buildPaginatedResponse } from 'libs/common';
import { EmailService } from './email.service';
import { SendOtpDto, VerifyOtpDto, ResetPasswordDto } from './dto/otp.dto';

@Injectable()
export class UserServiceService implements OnModuleInit {
  private customRoles: Map<string, RoleInfo> = new Map();

  constructor(
    private prisma: PrismaService,
    private auth: AuthService,
    private jwtService: JwtService,
    private httpService: HttpService,
    private emailService: EmailService,
  ) {}

  async onModuleInit() {
    await this.seedDefaultAdmin();
  }

  async seedDefaultAdmin() {
    try {
      const adminEmail = process.env.DEFAULT_ADMIN_EMAIL || 'admin@pickam.com';
      const adminPassword = process.env.DEFAULT_ADMIN_PASSWORD || 'AdminPass789!';
      const firstName = process.env.DEFAULT_ADMIN_FIRSTNAME || 'Super';
      const lastName = process.env.DEFAULT_ADMIN_LASTNAME || 'Admin';

      const existingAdmin = await this.prisma.user.findUnique({
        where: { email: adminEmail },
      });

      if (!existingAdmin) {
        const hashedPassword = await this.auth.hashPassword(adminPassword);
        await this.prisma.user.create({
          data: {
            email: adminEmail,
            password: hashedPassword,
            role: UserRole.SUPER_ADMIN,
            status: 'ACTIVE',
            isVerified: true,
            profile: {
              create: {
                firstName,
                lastName,
                phoneNumber: '+2348000000000',
              },
            },
          },
        });
        console.log(`[UserService] Default Super Admin account seeded successfully: ${adminEmail}`);
      }
    } catch (error) {
      console.error('[UserService] Error seeding default admin:', error.message);
    }
  }

  async register(dto: RegisterDto) {
    const existing = await this.prisma.user.findUnique({
      where: { email: dto.email },
    });

    if (existing) {
      throw new ConflictException('Email is already registered');
    }

    const hashedPassword = await this.auth.hashPassword(dto.password);

    // Write to user_schema using transaction
    const user = await this.prisma.$transaction(async (tx) => {
      const newUser = await tx.user.create({
        data: {
          email: dto.email,
          password: hashedPassword,
          role: dto.role,
          profile: {
            create: {
              firstName: dto.firstName,
              lastName: dto.lastName,
              phoneNumber: dto.phoneNumber,
            },
          },
        },
        include: {
          profile: true,
        },
      });

      if (dto.role === UserRole.RIDER) {
        let validStateId: string | null = null;
        if (dto.stateId?.trim()) {
          const st = await tx.state.findUnique({
            where: { id: dto.stateId.trim() },
            select: { id: true },
          });
          if (!st) {
            throw new BadRequestException('Selected operating state not found');
          }
          validStateId = st.id;
        }
        await tx.riderProfile.create({
          data: {
            userId: newUser.id,
            vehicleType: dto.vehicleType || 'BIKE',
            vehiclePlate: dto.vehiclePlate || 'N/A',
            licenseNo: dto.licenseNo || 'N/A',
            stateId: validStateId,
            status: RiderStatus.OFFLINE,
          },
        });
      }

      return newUser;
    });

    // Fire-and-forget or await Wallet Service creation
    try {
      const walletServiceUrl =
        process.env.WALLET_SERVICE_URL || 'http://localhost:3002';
      await firstValueFrom(
        this.httpService.post(`${walletServiceUrl}/wallets`, {
          userId: user.id,
        }),
      );
    } catch (error) {
      console.error(
        `Failed to trigger wallet creation for user ${user.id}:`,
        error.message,
      );
      // In production, we would use an event queue (outbox pattern) to retry,
      // but for MVP, we log the failure and let the registration finish.
    }

    const token = await this.generateToken(user.id, user.email, user.role);

    // Auto-send email verification OTP (fire-and-forget so registration still completes)
    this.sendOtp({ email: user.email, purpose: 'EMAIL_VERIFICATION' }).catch((err) =>
      console.error(`[UserService] Failed to auto-send OTP for ${user.email}:`, err.message),
    );

    return {
      user: {
        id: user.id,
        email: user.email,
        role: user.role,
        isVerified: user.isVerified,
        firstName: user.profile?.firstName,
        lastName: user.profile?.lastName,
        phoneNumber: user.profile?.phoneNumber,
      },
      token,
    };
  }

  async login(dto: LoginDto) {
    const cleanEmail = dto.email.trim();
    const user = await this.prisma.user.findFirst({
      where: {
        email: { equals: cleanEmail, mode: 'insensitive' },
        deletedAt: null,
      },
      include: { profile: true },
    });

    if (!user) {
      throw new UnauthorizedException('Invalid login credentials');
    }

    if (user.status === 'SUSPENDED') {
      throw new UnauthorizedException('This account has been suspended. Please contact administration.');
    }

    if (!user.password) {
      throw new UnauthorizedException(
        'No password is set for this account. Please authenticate using your social provider or set a password first.',
      );
    }

    const isMatch = await this.auth.comparePassword(dto.password, user.password);
    if (!isMatch) {
      throw new UnauthorizedException('Invalid login credentials');
    }

    // Block unverified accounts — resend OTP and tell the client to verify
    if (!user.isVerified) {
      // Resend OTP automatically so they can verify immediately
      this.sendOtp({ email: user.email, purpose: 'EMAIL_VERIFICATION' }).catch((err) =>
        console.error(`[UserService] Failed to resend OTP for ${user.email}:`, err.message),
      );
      throw new ForbiddenException({
        message: 'Your email address is not verified. A new verification code has been sent to your email.',
        code: 'EMAIL_NOT_VERIFIED',
        email: user.email,
      });
    }

    // Update last login timestamp
    await this.prisma.user.update({
      where: { id: user.id },
      data: { lastLoginAt: new Date() },
    });

    const effectiveStateId =
      user.role.toUpperCase() === UserRole.SUPER_ADMIN ? null : user.assignedStateId || null;
    const assignedState = effectiveStateId
      ? await this.prisma.state.findUnique({
          where: { id: effectiveStateId },
          select: { id: true, name: true, code: true },
        })
      : null;

    const token = await this.generateToken(user.id, user.email, user.role, effectiveStateId);
    const isAdmin = isRoleAdmin(user.role);
    const expiresIn = isAdmin
      ? (process.env.JWT_ADMIN_EXPIRATION || '24h')
      : (process.env.JWT_EXPIRATION || '24h');

    const roleInfo = this.listRoles().find((r) => r.name === user.role.toUpperCase());
    const privileges = roleInfo?.privileges ?? [];

    return {
      user: {
        id: user.id,
        email: user.email,
        role: user.role,
        privileges,
        isVerified: user.isVerified,
        assignedStateId: effectiveStateId,
        assignedState,
        firstName: user.profile?.firstName,
        lastName: user.profile?.lastName,
        phoneNumber: user.profile?.phoneNumber,
      },
      token,
      expiresIn,
    };
  }

  async getProfile(userId: string) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      include: { profile: true },
    });

    if (!user) {
      throw new NotFoundException('User profile not found');
    }

    const riderProfile =
      user.role === UserRole.RIDER
        ? await this.prisma.riderProfile.findUnique({ where: { userId } })
        : null;

    let zones: Array<{ id: string; name: string; stateId: string | null }> = [];
    if (user.role === UserRole.RIDER) {
      const riderZones = await this.prisma.riderZone.findMany({
        where: { riderId: userId },
      });
      const zoneIds = riderZones.map((rz) => rz.zoneId);
      if (zoneIds.length > 0) {
        zones = await this.prisma.zone.findMany({
          where: { id: { in: zoneIds } },
          select: { id: true, name: true, stateId: true },
        });
      }
    }

    const effectiveStateId =
      user.role.toUpperCase() === UserRole.SUPER_ADMIN ? null : user.assignedStateId || null;
    const assignedState = effectiveStateId
      ? await this.prisma.state.findUnique({
          where: { id: effectiveStateId },
          select: { id: true, name: true, code: true },
        })
      : null;

    const subscriptionSummary =
      user.role === UserRole.RIDER
        ? await this.getRiderSubscriptionStatus(userId)
        : null;

    const riderOperatingState =
      user.role === UserRole.RIDER && riderProfile?.stateId
        ? await this.prisma.state.findUnique({
            where: { id: riderProfile.stateId },
            select: { id: true, name: true, code: true },
          })
        : null;

    const roleInfo = this.listRoles().find((r) => r.name === user.role.toUpperCase());
    const privileges = roleInfo?.privileges ?? [];

    return {
      id: user.id,
      email: user.email,
      role: user.role,
      privileges,
      isVerified: user.isVerified,
      status: user.status,
      assignedStateId: effectiveStateId,
      assignedState,
      stateId: riderOperatingState?.id || riderProfile?.stateId || null,
      stateName: riderOperatingState?.name || null,
      operatingState: riderOperatingState,
      profile: user.profile,
      riderProfile,
      zones,
      subscription: subscriptionSummary,
    };
  }

  async updateProfile(userId: string, dto: UpdateProfileDto) {
    const updated = await this.prisma.profile.update({
      where: { userId },
      data: dto,
    });
    return updated;
  }

  async updateRiderProfile(userId: string, dto: UpdateRiderProfileDto) {
    const check = await this.prisma.riderProfile.findUnique({
      where: { userId },
    });

    if (!check) {
      throw new NotFoundException('Rider profile not found');
    }

    const updateData: any = { ...dto };
    if (dto.stateId !== undefined) {
      const nextStateId = dto.stateId?.trim() || null;
      if (nextStateId) {
        const st = await this.prisma.state.findUnique({
          where: { id: nextStateId },
          select: { id: true },
        });
        if (!st) {
          throw new NotFoundException(`State '${nextStateId}' not found`);
        }
      }
      updateData.stateId = nextStateId;
    }

    const updated = await this.prisma.riderProfile.update({
      where: { userId },
      data: updateData,
    });

    return updated;
  }

  async findUserById(id: string) {
    const user = await this.prisma.user.findUnique({
      where: { id },
      include: { profile: true },
    });
    if (!user) return null;
    return {
      id: user.id,
      email: user.email,
      role: user.role,
      firstName: user.profile?.firstName,
      lastName: user.profile?.lastName,
      phoneNumber: user.profile?.phoneNumber,
    };
  }

  private async resolveRiderSubscriptionMap(riderIds: string[]) {
    const globalSetting = await this.prisma.platformSetting.findUnique({
      where: { key: 'SUBSCRIPTION_GLOBAL_ENABLED' },
    });
    const globalEnabled = globalSetting?.value === 'true';

    if (riderIds.length === 0) {
      return { globalEnabled, byRider: new Map<string, any>() };
    }

    const now = new Date();
    const [profiles, riderZones, activeSubs] = await Promise.all([
      this.prisma.riderProfile.findMany({
        where: { userId: { in: riderIds } },
        select: { userId: true, stateId: true, subscriptionEnabled: true },
      }),
      this.prisma.riderZone.findMany({
        where: { riderId: { in: riderIds } },
      }),
      this.prisma.riderSubscription.findMany({
        where: {
          riderId: { in: riderIds },
          status: 'ACTIVE',
          endsAt: { gt: now },
        },
        orderBy: { endsAt: 'desc' },
      }),
    ]);

    const directStateIds = Array.from(
      new Set(profiles.map((p) => p.stateId).filter((id): id is string => Boolean(id))),
    );
    const zoneIds = Array.from(new Set(riderZones.map((rz) => rz.zoneId)));
    const [zones, directStates] = await Promise.all([
      zoneIds.length > 0
        ? this.prisma.zone.findMany({
            where: { id: { in: zoneIds } },
            include: { state: { select: { id: true, name: true, code: true, subscriptionEnabled: true } } },
          })
        : Promise.resolve([]),
      directStateIds.length > 0
        ? this.prisma.state.findMany({
            where: { id: { in: directStateIds } },
            select: { id: true, name: true, code: true, subscriptionEnabled: true },
          })
        : Promise.resolve([]),
    ]);

    const directStateMap = new Map<string, any>(
      directStates.map((s) => [s.id, s] as [string, any]),
    );

    const zoneMap = new Map<string, any>(
      zones.map((z) => [z.id, z] as [string, any]),
    );
    const profileMap = new Map(profiles.map((p) => [p.userId, p]));
    const subMap = new Map<string, any>();
    for (const s of activeSubs) {
      if (!subMap.has(s.riderId)) subMap.set(s.riderId, s);
    }

    const zonesByRider = new Map<string, any[]>();
    for (const rz of riderZones) {
      const z = zoneMap.get(rz.zoneId);
      if (!z) continue;
      const arr = zonesByRider.get(rz.riderId) || [];
      arr.push(z);
      zonesByRider.set(rz.riderId, arr);
    }

    const byRider = new Map<string, any>();
    for (const rId of riderIds) {
      const rp = profileMap.get(rId);
      const rZones = zonesByRider.get(rId) || [];
      const activeSub = subMap.get(rId) || null;

      let allowed = globalEnabled;
      let source: 'RIDER' | 'ZONE' | 'STATE' | 'GLOBAL' = 'GLOBAL';

      if (rp && rp.subscriptionEnabled !== null && rp.subscriptionEnabled !== undefined) {
        allowed = rp.subscriptionEnabled;
        source = 'RIDER';
      } else {
        const zoneOverrides = rZones
          .map((z) => z.subscriptionEnabled)
          .filter((v): v is boolean => v !== null && v !== undefined);
        if (zoneOverrides.length > 0) {
          allowed = zoneOverrides.some((v) => v === true);
          source = 'ZONE';
        } else {
          const stateOverrides = rZones
            .map((z) => z.state?.subscriptionEnabled)
            .filter((v): v is boolean => v !== null && v !== undefined);
          const directState = rp?.stateId ? directStateMap.get(rp.stateId) : null;
          if (stateOverrides.length > 0) {
            allowed = stateOverrides.some((v) => v === true);
            source = 'STATE';
          } else if (directState && directState.subscriptionEnabled !== null && directState.subscriptionEnabled !== undefined) {
            allowed = directState.subscriptionEnabled;
            source = 'STATE';
          }
        }
      }

      const primaryZone = rZones[0] || null;
      const directState = rp?.stateId ? directStateMap.get(rp.stateId) : null;
      byRider.set(rId, {
        allowed,
        source,
        riderOverride: rp?.subscriptionEnabled ?? null,
        zones: rZones.map((z) => ({
          id: z.id,
          name: z.name,
          stateId: z.stateId,
          stateName: z.state?.name || null,
        })),
        stateId: directState?.id || primaryZone?.stateId || null,
        stateName: directState?.name || primaryZone?.state?.name || null,
        hasActiveSubscription: Boolean(activeSub),
        activeSubscription: activeSub
          ? {
              id: activeSub.id,
              planId: activeSub.planId,
              planName: activeSub.planName,
              price: Number(activeSub.price),
              durationDays: activeSub.durationDays,
              commissionRate: Number(activeSub.commissionRate),
              startsAt: activeSub.startsAt,
              endsAt: activeSub.endsAt,
              status: activeSub.status,
            }
          : null,
      });
    }

    return { globalEnabled, byRider };
  }

  async getRiderSubscriptionStatus(riderId: string) {
    const [{ globalEnabled, byRider }, history, plans] = await Promise.all([
      this.resolveRiderSubscriptionMap([riderId]),
      this.prisma.riderSubscription.findMany({
        where: { riderId },
        orderBy: { createdAt: 'desc' },
        take: 10,
      }),
      this.prisma.subscriptionPlan.findMany({
        where: { status: 'ACTIVE' },
        orderBy: [{ durationDays: 'asc' }, { price: 'asc' }],
      }),
    ]);

    const info = byRider.get(riderId) || {
      allowed: globalEnabled,
      source: 'GLOBAL',
      riderOverride: null,
      activeSubscription: null,
      hasActiveSubscription: false,
    };

    return {
      allowed: info.allowed,
      source: info.source,
      riderOverride: info.riderOverride,
      globalEnabled,
      hasActiveSubscription: info.hasActiveSubscription,
      activeSubscription: info.activeSubscription,
      history: history.map((h) => ({
        ...h,
        price: Number(h.price),
        commissionRate: Number(h.commissionRate),
      })),
      plans: plans.map((p) => ({
        ...p,
        price: Number(p.price),
        commissionRate: Number(p.commissionRate),
      })),
    };
  }

  async subscribeRider(riderId: string, dto: SubscribeRiderDto) {
    const access = await this.resolveRiderSubscriptionMap([riderId]);
    const info = access.byRider.get(riderId);
    if (!info?.allowed) {
      throw new ForbiddenException(
        'Subscriptions are currently disabled for your account or region.',
      );
    }

    const plan = await this.prisma.subscriptionPlan.findUnique({
      where: { id: dto.planId },
    });
    if (!plan || plan.status !== 'ACTIVE') {
      throw new NotFoundException('Subscription plan not found or inactive');
    }

    const price = Number(plan.price);
    if (price > 0) {
      const walletServiceUrl = process.env.WALLET_SERVICE_URL || 'http://localhost:3002';
      try {
        await firstValueFrom(
          this.httpService.post(`${walletServiceUrl}/wallets/deduct`, {
            userId: riderId,
            amount: price,
            reference: `sub_${riderId}_${Date.now()}`,
            description: `Rider subscription: ${plan.name} (${plan.durationDays}d)`,
          }),
        );
      } catch (err: any) {
        const msg =
          err?.response?.data?.message ||
          err?.message ||
          'Insufficient wallet balance to subscribe';
        throw new BadRequestException(msg);
      }
    }

    const now = new Date();
    const existingActive = info.activeSubscription;
    const baseStart =
      existingActive && new Date(existingActive.endsAt) > now
        ? new Date(existingActive.endsAt)
        : now;
    const endsAt = new Date(
      baseStart.getTime() + plan.durationDays * 24 * 60 * 60 * 1000,
    );

    if (existingActive) {
      await this.prisma.riderSubscription.update({
        where: { id: existingActive.id },
        data: { status: 'EXPIRED' },
      });
    }

    const created = await this.prisma.riderSubscription.create({
      data: {
        riderId,
        planId: plan.id,
        planName: plan.name,
        price: plan.price,
        durationDays: plan.durationDays,
        commissionRate: plan.commissionRate,
        status: 'ACTIVE',
        startsAt: now,
        endsAt,
      },
    });

    const status = await this.getRiderSubscriptionStatus(riderId);
    return {
      message: `Subscribed to ${plan.name} until ${endsAt.toLocaleDateString()}`,
      subscription: {
        ...created,
        price: Number(created.price),
        commissionRate: Number(created.commissionRate),
      },
      ...status,
    };
  }

  async setRiderSubscriptionOverride(
    riderId: string,
    dto: UpdateScopeSubscriptionDto,
  ) {
    const rp = await this.prisma.riderProfile.findUnique({ where: { userId: riderId } });
    if (!rp) {
      throw new NotFoundException('Rider profile not found');
    }
    const updated = await this.prisma.riderProfile.update({
      where: { userId: riderId },
      data: {
        subscriptionEnabled:
          dto.subscriptionEnabled === undefined ? null : dto.subscriptionEnabled,
      },
    });
    const status = await this.getRiderSubscriptionStatus(riderId);
    return {
      userId: riderId,
      subscriptionEnabled: updated.subscriptionEnabled,
      subscriptionAllowed: status.allowed,
      subscriptionSource: status.source,
    };
  }

  async setRiderOperatingState(riderId: string, stateId: string | null) {
    const rp = await this.prisma.riderProfile.findUnique({ where: { userId: riderId } });
    if (!rp) {
      throw new NotFoundException('Rider profile not found');
    }
    const nextStateId = stateId?.trim() || null;
    let state: { id: string; name: string; code: string } | null = null;
    if (nextStateId) {
      state = await this.prisma.state.findUnique({
        where: { id: nextStateId },
        select: { id: true, name: true, code: true },
      });
      if (!state) {
        throw new NotFoundException(`State '${nextStateId}' not found`);
      }
    }
    await this.prisma.riderProfile.update({
      where: { userId: riderId },
      data: { stateId: nextStateId },
    });
    return {
      userId: riderId,
      stateId: nextStateId,
      stateName: state?.name || null,
      state,
    };
  }

  async findAllRiders(
    query: PaginationQueryDto & {
      stateId?: string;
      zoneId?: string;
      subscriptionStatus?: string;
    },
    adminStateId?: string,
  ) {
    const page = Number(query.page) || 1;
    const limit = Number(query.limit) || 50;
    const skip = (page - 1) * limit;

    const rawStatus = (query.status || "").toLowerCase().trim();
    const effectiveStateId = adminStateId || (query.stateId && query.stateId !== 'all' ? query.stateId : undefined);
    const filterZoneId = query.zoneId && query.zoneId !== 'all' ? query.zoneId : undefined;
    const filterSubStatus = (query.subscriptionStatus || '').toLowerCase().trim();

    let zoneScopedRiderIds: string[] | null = null;
    if (filterZoneId) {
      const rz = await this.prisma.riderZone.findMany({
        where: { zoneId: filterZoneId },
        select: { riderId: true },
      });
      zoneScopedRiderIds = Array.from(new Set(rz.map((r) => r.riderId)));
    } else if (effectiveStateId) {
      const stateZones = await this.prisma.zone.findMany({
        where: { stateId: effectiveStateId },
        select: { id: true },
      });
      const zIds = stateZones.map((z) => z.id);
      const rz = zIds.length > 0
        ? await this.prisma.riderZone.findMany({
            where: { zoneId: { in: zIds } },
            select: { riderId: true },
          })
        : [];
      zoneScopedRiderIds = Array.from(new Set(rz.map((r) => r.riderId)));
    }

    const riderProfileWhere: any = {};
    if (rawStatus === "online") {
      riderProfileWhere.status = "ONLINE";
    } else if (rawStatus === "offline") {
      riderProfileWhere.status = "OFFLINE";
    }
    if (filterZoneId && zoneScopedRiderIds !== null) {
      riderProfileWhere.userId = { in: zoneScopedRiderIds };
    } else if (effectiveStateId) {
      riderProfileWhere.OR = [
        { stateId: effectiveStateId },
        ...(zoneScopedRiderIds && zoneScopedRiderIds.length > 0
          ? [{ userId: { in: zoneScopedRiderIds } }]
          : []),
      ];
    }

    const riderProfiles = await this.prisma.riderProfile.findMany({
      where: riderProfileWhere,
      orderBy: { createdAt: "desc" },
    });

    const userIds = riderProfiles.map((rp) => rp.userId);

    const [users, subAccess] = await Promise.all([
      this.prisma.user.findMany({
        where: {
          id: { in: userIds },
          deletedAt: null,
        },
        include: {
          profile: true,
        },
      }),
      this.resolveRiderSubscriptionMap(userIds),
    ]);
    const userMap = new Map(users.map((u) => [u.id, u]));

    let deliveryMap = new Map();
    try {
      const deliveryCounts = await this.prisma.order.groupBy({
        by: ["riderId"],
        where: {
          riderId: { in: userIds },
          status: "DELIVERED",
        },
        _count: { id: true },
      });
      deliveryMap = new Map(deliveryCounts.map((dc) => [dc.riderId, dc._count.id]));
    } catch {
      /* ignore */
    }

    let walletMap = new Map<string, number>();
    try {
      const wallets = await this.prisma.wallet.findMany({
        where: { userId: { in: userIds } },
      });
      walletMap = new Map(wallets.map((w) => [w.userId, Number(w.balance)]));
    } catch {
      /* ignore */
    }

    const result: any[] = [];
    for (const rp of riderProfiles) {
      const user = userMap.get(rp.userId);
      if (!user) continue;

      const accountStatus = (user.status || "ACTIVE").toLowerCase() === "suspended" ? "suspended" : "active";

      if (rawStatus === "active" && accountStatus !== "active") {
        continue;
      }
      if (rawStatus === "suspended" && accountStatus !== "suspended") {
        continue;
      }

      const fullName = [user.profile?.firstName, user.profile?.lastName].filter(Boolean).join(" ") || user.email;
      const isOnline = String(rp.status || "").toUpperCase() === "ONLINE";
      const isVerified = Boolean(user.isVerified);
      const deliveries = deliveryMap.get(rp.userId) || 0;

      const subInfo = subAccess.byRider.get(rp.userId);
      const hasActiveSub = Boolean(subInfo?.hasActiveSubscription);
      const subAllowed = Boolean(subInfo?.allowed);

      if (filterSubStatus === 'subscribed' && !hasActiveSub) continue;
      if (filterSubStatus === 'unsubscribed' && hasActiveSub) continue;
      if (filterSubStatus === 'allowed' && !subAllowed) continue;
      if (filterSubStatus === 'disabled' && subAllowed) continue;

      result.push({
        id: rp.userId,
        userId: rp.userId,
        name: fullName,
        firstName: user.profile?.firstName || "",
        lastName: user.profile?.lastName || "",
        email: user.email,
        phone: user.profile?.phoneNumber || "",
        phoneNumber: user.profile?.phoneNumber || "",
        vehicle: rp.vehicleType || "Motorcycle",
        vehicleType: rp.vehicleType || "Motorcycle",
        plateNumber: rp.vehiclePlate || "N/A",
        vehiclePlate: rp.vehiclePlate || "N/A",
        online: isOnline,
        status: accountStatus,
        availability: rp.status || "OFFLINE",
        verified: isVerified,
        isVerified: isVerified,
        accountStatus: user.status || "ACTIVE",
        rating: 5.0,
        deliveries,
        walletBalance: walletMap.get(rp.userId) || 0,
        payoutType: (rp.payoutType || "PERCENTAGE").toUpperCase(),
        commissionRate: rp.commissionRate !== null && rp.commissionRate !== undefined ? Number(rp.commissionRate) : 80,
        monthlySalary: rp.monthlySalary !== null && rp.monthlySalary !== undefined ? Number(rp.monthlySalary) : null,
        zones: subInfo?.zones || [],
        stateId: subInfo?.stateId || null,
        stateName: subInfo?.stateName || null,
        subscriptionEnabled: subInfo?.riderOverride ?? null,
        subscriptionAllowed: subAllowed,
        subscriptionSource: subInfo?.source || 'GLOBAL',
        hasActiveSubscription: hasActiveSub,
        activeSubscription: subInfo?.activeSubscription || null,
      });
    }

    const total = result.length;
    const paged = result.slice(skip, skip + limit);
    return buildPaginatedResponse(paged, total, page, limit);
  }

  async updateRiderPayoutSettings(
    userId: string,
    dto: { payoutType: string; commissionRate?: number; monthlySalary?: number },
  ) {
    const rider = await this.prisma.riderProfile.findUnique({
      where: { userId },
    });

    if (!rider) {
      throw new NotFoundException('Rider profile not found');
    }

    const payoutType = (dto.payoutType || 'PERCENTAGE').toUpperCase();
    if (!['PERCENTAGE', 'MONTHLY'].includes(payoutType)) {
      throw new BadRequestException('Payout type must be PERCENTAGE or MONTHLY');
    }

    const updated = await this.prisma.riderProfile.update({
      where: { userId },
      data: {
        payoutType,
        ...(dto.commissionRate !== undefined && { commissionRate: dto.commissionRate }),
        ...(dto.monthlySalary !== undefined && { monthlySalary: dto.monthlySalary }),
      },
    });

    return {
      userId,
      payoutType: updated.payoutType,
      commissionRate: updated.commissionRate ? Number(updated.commissionRate) : 80,
      monthlySalary: updated.monthlySalary ? Number(updated.monthlySalary) : null,
      updatedAt: updated.updatedAt,
    };
  }

  async listUsers(query: PaginationQueryDto) {
    const page = Number(query.page) || 1;
    const limit = Number(query.limit) || 20;
    const skip = (page - 1) * limit;

    const where: any = {
      deletedAt: null,
    };

    if (query.search) {
      where.OR = [
        { id: { contains: query.search, mode: 'insensitive' } },
        { email: { contains: query.search, mode: 'insensitive' } },
        {
          profile: {
            OR: [
              { firstName: { contains: query.search, mode: 'insensitive' } },
              { lastName: { contains: query.search, mode: 'insensitive' } },
              { phoneNumber: { contains: query.search, mode: 'insensitive' } },
            ],
          },
        },
      ];
    }

    if (query.role) {
      where.role = query.role.toUpperCase();
    }
    if (query.status) {
      where.status = query.status.toUpperCase();
    }
    if (query.verified) {
      where.isVerified = query.verified === 'true';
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

    const [users, total] = await Promise.all([
      this.prisma.user.findMany({
        where,
        skip,
        take: limit,
        orderBy,
        include: {
          profile: true,
          socialAccounts: true,
        },
      }),
      this.prisma.user.count({ where }),
    ]);

    const userIds = users.map((u) => u.id);
    let walletMap = new Map<string, number>();
    try {
      const wallets = await this.prisma.wallet.findMany({
        where: { userId: { in: userIds } },
      });
      walletMap = new Map(wallets.map((w) => [w.userId, Number(w.balance)]));
    } catch {
      /* ignore if wallet table not ready */
    }

    const formattedUsers = users.map((u) => ({
      id: u.id,
      email: u.email,
      role: u.role,
      status: u.status,
      isVerified: u.isVerified,
      lastLoginAt: u.lastLoginAt,
      walletBalance: walletMap.get(u.id) || 0,
      createdAt: u.createdAt,
      updatedAt: u.updatedAt,
      profile: u.profile,
      socialAccounts: u.socialAccounts.map((sa) => ({
        provider: sa.provider,
        createdAt: sa.createdAt,
      })),
    }));

    return buildPaginatedResponse(formattedUsers, total, page, limit);
  }

  async getUserById(id: string) {
    const user = await this.prisma.user.findFirst({
      where: { id, deletedAt: null },
      include: {
        profile: true,
        socialAccounts: true,
      },
    });

    if (!user) {
      throw new NotFoundException('User not found');
    }

    const riderProfile =
      user.role === UserRole.RIDER
        ? await this.prisma.riderProfile.findUnique({ where: { userId: id } })
        : null;

    let walletBalance = 0;
    try {
      const dbWallet = await this.prisma.wallet.findUnique({ where: { userId: id } });
      if (dbWallet) {
        walletBalance = Number(dbWallet.balance);
      }
    } catch {
      /* ignore */
    }

    return {
      id: user.id,
      email: user.email,
      role: user.role,
      status: user.status,
      isVerified: user.isVerified,
      lastLoginAt: user.lastLoginAt,
      walletBalance,
      createdAt: user.createdAt,
      updatedAt: user.updatedAt,
      profile: user.profile,
      socialAccounts: user.socialAccounts.map((sa) => ({
        provider: sa.provider,
        createdAt: sa.createdAt,
      })),
      riderProfile,
    };
  }

  async updateUser(id: string, dto: AdminUpdateUserDto) {
    const user = await this.prisma.user.findFirst({
      where: { id, deletedAt: null },
    });

    if (!user) {
      throw new NotFoundException('User not found');
    }

    const userUpdateData: any = {};
    if (dto.role) userUpdateData.role = dto.role;
    if (dto.status) userUpdateData.status = dto.status;
    if (dto.isVerified !== undefined) userUpdateData.isVerified = dto.isVerified;

    const profileUpdateData: any = {};
    if (dto.firstName !== undefined) profileUpdateData.firstName = dto.firstName;
    if (dto.lastName !== undefined) profileUpdateData.lastName = dto.lastName;
    if (dto.phoneNumber !== undefined) profileUpdateData.phoneNumber = dto.phoneNumber;
    if (dto.avatarUrl !== undefined) profileUpdateData.avatarUrl = dto.avatarUrl;

    const updated = await this.prisma.$transaction(async (tx) => {
      const u = await tx.user.update({
        where: { id },
        data: {
          ...userUpdateData,
          profile: {
            update: profileUpdateData,
          },
        },
        include: { profile: true },
      });
      return u;
    });

    return {
      id: updated.id,
      email: updated.email,
      role: updated.role,
      status: updated.status,
      isVerified: updated.isVerified,
      profile: updated.profile,
    };
  }

  async suspendUser(id: string) {
    const user = await this.prisma.user.findFirst({
      where: { id, deletedAt: null },
    });

    if (!user) {
      throw new NotFoundException('User not found');
    }

    const updated = await this.prisma.user.update({
      where: { id },
      data: { status: 'SUSPENDED' },
    });

    return { id: updated.id, status: updated.status };
  }

  async activateUser(id: string) {
    const user = await this.prisma.user.findFirst({
      where: { id, deletedAt: null },
    });

    if (!user) {
      throw new NotFoundException('User not found');
    }

    const updated = await this.prisma.user.update({
      where: { id },
      data: { status: 'ACTIVE' },
    });

    return { id: updated.id, status: updated.status };
  }

  async softDeleteUser(id: string) {
    const user = await this.prisma.user.findFirst({
      where: { id, deletedAt: null },
    });

    if (!user) {
      throw new NotFoundException('User not found');
    }

    await this.prisma.user.update({
      where: { id },
      data: { deletedAt: new Date() },
    });

    return { id, deleted: true };
  }

  async viewUserWallet(userId: string) {
    try {
      let balance = 0;
      let virtualAccount: any = null;

      // 1. Direct DB lookup (fast & reliable)
      try {
        const dbWallet = await this.prisma.wallet.findUnique({
          where: { userId },
        });
        if (dbWallet) {
          balance = Number(dbWallet.balance);
          const dbVa = await this.prisma.virtualAccount.findUnique({
            where: { walletId: dbWallet.id },
          }).catch(() => null);
          if (dbVa) {
            virtualAccount = dbVa;
          }
        }
      } catch {
        /* continue to HTTP lookup */
      }

      // 2. HTTP lookup from wallet-service (handles dynamic auto-refresh of VA)
      try {
        const walletServiceUrl =
          process.env.WALLET_SERVICE_URL || 'http://localhost:3002';
        const balanceRes = await firstValueFrom(
          this.httpService.get(`${walletServiceUrl}/wallets/users/${userId}/balance`),
        );
        const data =
          balanceRes.data?.data && typeof balanceRes.data.data === 'object'
            ? balanceRes.data.data
            : balanceRes.data || {};

        if (data.balance !== undefined && data.balance !== null) {
          balance = Number(data.balance);
        }
        if (data.virtualAccount) {
          virtualAccount = data.virtualAccount;
        }
      } catch {
        /* DB value will be used if HTTP is unavailable */
      }

      // 3. Transactions lookup
      let transactions: any[] = [];
      try {
        const walletServiceUrl =
          process.env.WALLET_SERVICE_URL || 'http://localhost:3002';
        const txRes = await firstValueFrom(
          this.httpService.get(`${walletServiceUrl}/wallets/transactions`, {
            params: { userId, limit: 50 },
          }),
        );
        transactions = Array.isArray(txRes.data?.data)
          ? txRes.data.data
          : Array.isArray(txRes.data?.data?.transactions)
          ? txRes.data.data.transactions
          : [];
      } catch (txErr) {
        // Fallback to DB transactions
        try {
          const dbWallet = await this.prisma.wallet.findUnique({ where: { userId } });
          if (dbWallet) {
            const dbTxs = await this.prisma.transaction.findMany({
              where: { walletId: dbWallet.id },
              take: 50,
              orderBy: { createdAt: 'desc' },
            });
            transactions = dbTxs.map((t) => ({
              id: t.id,
              amount: Number(t.amount),
              type: t.type,
              status: t.status,
              reference: t.reference,
              description: t.description,
              createdAt: t.createdAt,
            }));
          }
        } catch {
          /* ignore */
        }
      }

      return {
        userId,
        balance,
        currency: 'NGN',
        virtualAccount,
        transactions,
      };
    } catch (err) {
      throw new BadRequestException(`Could not retrieve user wallet: ${err.message}`);
    }
  }

  async viewUserOrders(userId: string, query: PaginationQueryDto) {
    try {
      const orderServiceUrl =
        process.env.ORDER_SERVICE_URL || 'http://localhost:3003';
      const ordersRes = await firstValueFrom(
        this.httpService.get(`${orderServiceUrl}/orders/history`, {
          params: { ...query, userId },
          headers: {
            'x-user-id': userId,
            'x-user-role': 'ADMIN',
          },
        }),
      );
      return ordersRes.data;
    } catch (err) {
      throw new BadRequestException(`Could not retrieve user orders: ${err.message}`);
    }
  }

  async socialLogin(dto: SocialLoginDto) {
    const hashedProviderId = crypto
      .createHash('sha256')
      .update(dto.providerId)
      .digest('hex');

    // 1. Search for existing SocialAccount relation
    const socialAccount = await this.prisma.socialAccount.findUnique({
      where: {
        provider_providerId: {
          provider: dto.provider,
          providerId: hashedProviderId,
        },
      },
      include: {
        user: {
          include: { profile: true },
        },
      },
    });

    let user = socialAccount?.user;

    if (user && user.deletedAt) {
      throw new UnauthorizedException('Invalid login credentials');
    }

    if (user && user.status === 'SUSPENDED') {
      throw new UnauthorizedException('This account has been suspended. Please contact administration.');
    }

    if (!user) {
      // 2. Check by email to see if account linking should be done automatically
      const existingUser = await this.prisma.user.findFirst({
        where: { email: dto.email, deletedAt: null },
        include: { profile: true },
      });

      if (existingUser) {
        if (existingUser.status === 'SUSPENDED') {
          throw new UnauthorizedException('This account has been suspended. Please contact administration.');
        }
        // Link this social account to the existing account
        await this.prisma.socialAccount.create({
          data: {
            userId: existingUser.id,
            provider: dto.provider,
            providerId: hashedProviderId,
          },
        });
        // Social authentication confirms email ownership
        if (!existingUser.isVerified) {
          await this.prisma.user.update({
            where: { id: existingUser.id },
            data: { isVerified: true },
          });
          existingUser.isVerified = true;
        }
        user = existingUser;
      } else {
        // 3. Register a new user with no password (verified by social provider)
        user = await this.prisma.$transaction(async (tx) => {
          const newUser = await tx.user.create({
            data: {
              email: dto.email,
              password: null,
              role: dto.role,
              isVerified: true,
              profile: {
                create: {
                  firstName: dto.firstName || '',
                  lastName: dto.lastName || '',
                  avatarUrl: dto.avatarUrl || null,
                  phoneNumber: '',
                },
              },
            },
            include: {
              profile: true,
            },
          });

          await tx.socialAccount.create({
            data: {
              userId: newUser.id,
              provider: dto.provider,
              providerId: hashedProviderId,
            },
          });

          if (dto.role === UserRole.RIDER) {
            await tx.riderProfile.create({
              data: {
                userId: newUser.id,
                vehicleType: 'BIKE',
                vehiclePlate: 'N/A',
                licenseNo: 'N/A',
                status: RiderStatus.OFFLINE,
              },
            });
          }

          return newUser;
        });

        // Trigger Wallet Service creation
        try {
          const walletServiceUrl =
            process.env.WALLET_SERVICE_URL || 'http://localhost:3002';
          await firstValueFrom(
            this.httpService.post(`${walletServiceUrl}/wallets`, {
              userId: user.id,
            }),
          );
        } catch (error) {
          console.error(
            `Failed to trigger wallet creation for user ${user.id}:`,
            error.message,
          );
        }
      }
    }

    // Update last login timestamp
    await this.prisma.user.update({
      where: { id: user.id },
      data: { lastLoginAt: new Date() },
    });

    const token = await this.generateToken(user.id, user.email, user.role);

    return {
      user: {
        id: user.id,
        email: user.email,
        role: user.role,
        firstName: user.profile?.firstName || '',
        lastName: user.profile?.lastName || '',
        phoneNumber: user.profile?.phoneNumber || '',
        avatarUrl: user.profile?.avatarUrl || null,
      },
      token,
    };
  }

  async linkSocialAccount(userId: string, dto: LinkSocialDto) {
    const hashedProviderId = crypto
      .createHash('sha256')
      .update(dto.providerId)
      .digest('hex');

    const existingLink = await this.prisma.socialAccount.findUnique({
      where: {
        provider_providerId: {
          provider: dto.provider,
          providerId: hashedProviderId,
        },
      },
    });

    if (existingLink) {
      if (existingLink.userId === userId) {
        return { success: true, message: 'Social account is already linked to this profile' };
      }
      throw new ConflictException('This social account is already linked to another profile');
    }

    await this.prisma.socialAccount.create({
      data: {
        userId,
        provider: dto.provider,
        providerId: hashedProviderId,
      },
    });

    return { success: true, message: `Successfully linked ${dto.provider} account` };
  }

  async addPassword(userId: string, dto: AddPasswordDto) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
    });

    if (!user) {
      throw new NotFoundException('User not found');
    }

    if (user.password) {
      throw new ConflictException('A password has already been set for this account. Please change your password instead.');
    }

    const hashedPassword = await this.auth.hashPassword(dto.password);

    await this.prisma.user.update({
      where: { id: userId },
      data: { password: hashedPassword },
    });

    return { success: true, message: 'Password set successfully' };
  }

  async changePassword(userId: string, dto: ChangePasswordDto) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
    });

    if (!user) {
      throw new NotFoundException('User not found');
    }

    if (!user.password) {
      throw new BadRequestException('No password has been set for this account yet. Please set a password first.');
    }

    const isMatch = await this.auth.comparePassword(dto.oldPassword, user.password);
    if (!isMatch) {
      throw new UnauthorizedException('Incorrect old password');
    }

    const hashedPassword = await this.auth.hashPassword(dto.newPassword);

    await this.prisma.user.update({
      where: { id: userId },
      data: { password: hashedPassword },
    });

    return { success: true, message: 'Password changed successfully' };
  }

  async assignRiderToZones(userId: string, zoneIds: string[]) {
    // Check if rider profile exists
    const rider = await this.prisma.riderProfile.findUnique({
      where: { userId },
    });
    if (!rider) {
      throw new NotFoundException('Rider profile not found');
    }

    // Assign to zones inside a transaction
    await this.prisma.$transaction(async (tx) => {
      // Delete existing assignments
      await tx.riderZone.deleteMany({
        where: { riderId: userId },
      });

      // Create new assignments
      if (zoneIds && zoneIds.length > 0) {
        await tx.riderZone.createMany({
          data: zoneIds.map((zoneId) => ({
            riderId: userId,
            zoneId,
          })),
        });
      }
    });

    return { success: true, message: 'Rider operating zones updated successfully' };
  }

  async getRiderZones(userId: string) {
    const rider = await this.prisma.riderProfile.findUnique({
      where: { userId },
    });
    if (!rider) {
      throw new NotFoundException('Rider profile not found');
    }

    const riderZones = await this.prisma.riderZone.findMany({
      where: { riderId: userId },
    });

    const zoneIds = riderZones.map((rz) => rz.zoneId);

    // Fetch details of these zones
    const zones = await this.prisma.zone.findMany({
      where: {
        id: { in: zoneIds },
      },
    });

    return zones;
  }

  async addRidersToZone(zoneId: string, riderIds: string[]) {
    const zone = await this.prisma.zone.findUnique({
      where: { id: zoneId },
    });
    if (!zone) {
      throw new NotFoundException('Zone not found');
    }

    if (!riderIds || riderIds.length === 0) {
      return { success: true, message: 'No riders provided', count: 0 };
    }

    const profiles = await this.prisma.riderProfile.findMany({
      where: { userId: { in: riderIds } },
      select: { userId: true },
    });
    const validIds = profiles.map((p) => p.userId);

    if (validIds.length === 0) {
      throw new NotFoundException('None of the specified riders were found');
    }

    await this.prisma.riderZone.createMany({
      data: validIds.map((riderId) => ({
        riderId,
        zoneId,
      })),
      skipDuplicates: true,
    });

    return {
      success: true,
      message: `Successfully assigned ${validIds.length} rider(s) to ${zone.name}`,
      count: validIds.length,
    };
  }

  async getRidersInZone(zoneId: string) {
    const zone = await this.prisma.zone.findUnique({
      where: { id: zoneId },
    });
    if (!zone) {
      throw new NotFoundException('Zone not found');
    }

    const assignments = await this.prisma.riderZone.findMany({
      where: { zoneId },
      orderBy: { createdAt: 'desc' },
    });

    const riderIds = assignments.map((a) => a.riderId);
    if (riderIds.length === 0) {
      return [];
    }

    const [users, riderProfiles] = await Promise.all([
      this.prisma.user.findMany({
        where: { id: { in: riderIds }, deletedAt: null },
        include: { profile: true },
      }),
      this.prisma.riderProfile.findMany({
        where: { userId: { in: riderIds } },
      }),
    ]);

    const userMap = new Map(users.map((u) => [u.id, u]));
    const profileMap = new Map(riderProfiles.map((rp) => [rp.userId, rp]));

    return assignments
      .map((a) => {
        const u = userMap.get(a.riderId);
        const rp = profileMap.get(a.riderId);
        if (!u) return null;
        const p = u.profile;
        const fullName = `${p?.firstName || ''} ${p?.lastName || ''}`.trim();
        return {
          id: u.id,
          name: fullName || u.email,
          email: u.email,
          phoneNumber: p?.phoneNumber || '',
          avatarUrl: p?.avatarUrl || null,
          status: rp?.status || 'OFFLINE',
          vehicleType: rp?.vehicleType || 'BIKE',
          vehiclePlate: rp?.vehiclePlate || '',
          assignedAt: a.createdAt,
        };
      })
      .filter(Boolean);
  }

  async removeRiderFromZone(zoneId: string, riderId: string) {
    const deleted = await this.prisma.riderZone.deleteMany({
      where: { zoneId, riderId },
    });
    if (deleted.count === 0) {
      throw new NotFoundException('Rider is not assigned to this zone');
    }
    return { success: true, message: 'Rider removed from zone successfully' };
  }

  async sendOtp(dto: SendOtpDto): Promise<{ message: string }> {
    const cleanEmail = dto.email.trim();
    const purpose = dto.purpose || 'EMAIL_VERIFICATION';

    // Check if the user exists
    const user = await this.prisma.user.findFirst({
      where: {
        email: { equals: cleanEmail, mode: 'insensitive' },
        deletedAt: null,
      },
    });
    if (!user) {
      throw new NotFoundException('No account found with this email address');
    }

    // Invalidate any previous unused OTPs for this email/purpose
    await this.prisma.otpRecord.updateMany({
      where: {
        email: { equals: cleanEmail, mode: 'insensitive' },
        purpose,
        used: false,
      },
      data: { used: true },
    });

    // Generate 6-digit OTP
    const otp = Math.floor(100000 + Math.random() * 900000).toString();
    const otpHash = await bcrypt.hash(otp, 10);
    const expiresAt = new Date(Date.now() + 10 * 60 * 1000); // 10 minutes

    await this.prisma.otpRecord.create({
      data: { email: user.email, otpHash, purpose, expiresAt },
    });

    // Send email
    await this.emailService.sendOtpEmail(user.email, otp, purpose);

    return { message: `OTP sent to ${user.email}. It expires in 10 minutes.` };
  }

  async verifyOtp(dto: VerifyOtpDto): Promise<{ message: string; verified: boolean; token?: string | null; user?: any }> {
    const cleanEmail = dto.email.trim();
    const { otp, purpose = 'EMAIL_VERIFICATION' } = dto;

    // Fetch the most recent unused, non-expired OTP for this email/purpose
    const record = await this.prisma.otpRecord.findFirst({
      where: {
        email: { equals: cleanEmail, mode: 'insensitive' },
        purpose,
        used: false,
        expiresAt: { gt: new Date() },
      },
      orderBy: { createdAt: 'desc' },
    });

    if (!record) {
      throw new BadRequestException('OTP is invalid or has expired. Please request a new one.');
    }

    const isMatch = await bcrypt.compare(otp, record.otpHash);
    if (!isMatch) {
      throw new BadRequestException('Incorrect OTP code. Please try again.');
    }

    // Mark OTP as used
    await this.prisma.otpRecord.update({
      where: { id: record.id },
      data: { used: true },
    });

    let token: string | null = null;
    let userPayload: any = null;

    // If purpose is EMAIL_VERIFICATION, mark user as verified and generate auth token
    if (purpose === 'EMAIL_VERIFICATION') {
      const user = await this.prisma.user.findFirst({
        where: {
          email: { equals: cleanEmail, mode: 'insensitive' },
          deletedAt: null,
        },
        include: { profile: true },
      });

      if (user) {
        await this.prisma.user.update({
          where: { id: user.id },
          data: { isVerified: true, lastLoginAt: new Date() },
        });

        token = await this.generateToken(user.id, user.email, user.role);
        userPayload = {
          id: user.id,
          email: user.email,
          role: user.role,
          isVerified: true,
          firstName: user.profile?.firstName,
          lastName: user.profile?.lastName,
          phoneNumber: user.profile?.phoneNumber,
        };
      }
    }

    return {
      message: 'OTP verified successfully.',
      verified: true,
      token,
      user: userPayload,
    };
  }


  async resetPassword(dto: ResetPasswordDto): Promise<{ message: string; success: boolean }> {
    const cleanEmail = dto.email.trim();
    const { otp, newPassword } = dto;

    if (!newPassword || newPassword.length < 6) {
      throw new BadRequestException("Password must be at least 6 characters long");
    }

    const record = await this.prisma.otpRecord.findFirst({
      where: {
        email: { equals: cleanEmail, mode: "insensitive" },
        purpose: "PASSWORD_RESET",
        used: false,
        expiresAt: { gt: new Date() },
      },
      orderBy: { createdAt: "desc" },
    });

    if (!record) {
      throw new BadRequestException("Password reset code is invalid or has expired. Please request a new one.");
    }

    const isMatch = await bcrypt.compare(otp.trim(), record.otpHash);
    if (!isMatch) {
      throw new BadRequestException("Incorrect verification code. Please check your email and try again.");
    }

    const user = await this.prisma.user.findFirst({
      where: {
        email: { equals: cleanEmail, mode: "insensitive" },
        deletedAt: null,
      },
    });
    if (!user) {
      throw new NotFoundException("No account found with this email address");
    }

    const hashedPassword = await this.auth.hashPassword(newPassword);

    await this.prisma.user.update({
      where: { id: user.id },
      data: {
        password: hashedPassword,
        isVerified: true,
      },
    });

    await this.prisma.otpRecord.update({
      where: { id: record.id },
      data: { used: true },
    });

    return { message: "Password has been reset successfully. Please log in with your new password.", success: true };
  }

  private async generateToken(
    userId: string,
    email: string,
    role: string,
    assignedStateId: string | null = null,
  ) {
    const payload = { sub: userId, email, role, assignedStateId };
    const isAdmin = isRoleAdmin(role);
    const expiresIn: any = isAdmin
      ? (process.env.JWT_ADMIN_EXPIRATION || '24h')
      : (process.env.JWT_EXPIRATION || '24h');
    return this.jwtService.signAsync(payload, { expiresIn });
  }

  // ==========================================
  // ROLE MANAGEMENT METHODS
  // ==========================================
  listRoles(): RoleInfo[] {
    return [...SYSTEM_ROLES, ...Array.from(this.customRoles.values())];
  }

  getRole(name: string): RoleInfo {
    const upper = name.toUpperCase().trim();
    const role = this.listRoles().find((r) => r.name === upper);
    if (!role) {
      throw new NotFoundException(`Role '${name}' not found`);
    }
    return role;
  }

  createRole(dto: CreateRoleDto): RoleInfo {
    const normalizedName = dto.name.toUpperCase().trim().replace(/[\s-]+/g, '_');
    const existing = this.listRoles().find((r) => r.name === normalizedName);
    if (existing) {
      throw new ConflictException(`Role with name '${normalizedName}' already exists`);
    }

    const newRole: RoleInfo = {
      name: normalizedName,
      displayName: dto.displayName.trim(),
      description: dto.description || '',
      privileges: dto.privileges || [],
      isSystemRole: false,
      createdAt: new Date().toISOString(),
    };

    this.customRoles.set(normalizedName, newRole);
    return newRole;
  }

  // ==========================================
  // ADMIN MANAGEMENT METHODS
  // ==========================================
  async createAdmin(dto: CreateAdminDto) {
    const cleanEmail = dto.email.trim().toLowerCase();
    const existing = await this.prisma.user.findFirst({
      where: { email: cleanEmail },
    });

    if (existing) {
      throw new ConflictException('An account with this email address already exists');
    }

    const requestedRole = (dto.role || 'ADMIN').toUpperCase().trim();
    const availableRoles = this.listRoles();
    const roleExists = availableRoles.some((r) => r.name === requestedRole);
    if (!roleExists) {
      throw new BadRequestException(
        `Invalid role '${requestedRole}'. Available roles: ${availableRoles.map((r) => r.name).join(', ')}`,
      );
    }

    let assignedState: { id: string; name: string; code: string } | null = null;
    const requestedStateId =
      requestedRole === UserRole.SUPER_ADMIN ? null : dto.assignedStateId?.trim() || null;
    if (requestedStateId) {
      assignedState = await this.prisma.state.findUnique({
        where: { id: requestedStateId },
        select: { id: true, name: true, code: true },
      });
      if (!assignedState) {
        throw new NotFoundException(`State '${requestedStateId}' not found`);
      }
    }

    const hashedPassword = await this.auth.hashPassword(dto.password);

    const user = await this.prisma.$transaction(async (tx) => {
      const newUser = await tx.user.create({
        data: {
          email: cleanEmail,
          password: hashedPassword,
          role: requestedRole,
          assignedStateId: requestedStateId,
          status: 'ACTIVE',
          isVerified: true,
          profile: {
            create: {
              firstName: dto.firstName.trim(),
              lastName: dto.lastName.trim(),
              phoneNumber: dto.phoneNumber.trim(),
            },
          },
        },
        include: {
          profile: true,
        },
      });

      return newUser;
    });

    return {
      message: 'Admin account created successfully',
      admin: {
        id: user.id,
        email: user.email,
        role: user.role,
        status: user.status,
        isVerified: user.isVerified,
        assignedStateId: user.assignedStateId,
        assignedState,
        createdAt: user.createdAt,
        profile: user.profile,
      },
    };
  }

  async listAdmins(query: PaginationQueryDto) {
    const page = Number(query.page) || 1;
    const limit = Number(query.limit) || 20;
    const skip = (page - 1) * limit;

    const allRoles = this.listRoles();
    const adminRoleNames = allRoles
      .filter((r) => isRoleAdmin(r.name))
      .map((r) => r.name);

    const where: any = {
      deletedAt: null,
      OR: [
        { role: { in: adminRoleNames } },
        { role: { contains: 'ADMIN', mode: 'insensitive' } },
      ],
    };

    if (query.role) {
      where.role = query.role.toUpperCase().trim();
      delete where.OR;
    }

    if (query.status) {
      where.status = query.status.toUpperCase().trim();
    }

    if (query.search) {
      const search = query.search.trim();
      const searchFilter = [
        { id: { contains: search, mode: 'insensitive' } },
        { email: { contains: search, mode: 'insensitive' } },
        {
          profile: {
            OR: [
              { firstName: { contains: search, mode: 'insensitive' } },
              { lastName: { contains: search, mode: 'insensitive' } },
              { phoneNumber: { contains: search, mode: 'insensitive' } },
            ],
          },
        },
      ];
      if (where.OR) {
        where.AND = [{ OR: where.OR }, { OR: searchFilter }];
        delete where.OR;
      } else {
        where.OR = searchFilter;
      }
    }

    const [admins, total] = await Promise.all([
      this.prisma.user.findMany({
        where,
        skip,
        take: limit,
        orderBy: { createdAt: query.order || 'desc' },
        include: { profile: true },
      }),
      this.prisma.user.count({ where }),
    ]);

    const stateIds = Array.from(
      new Set(admins.map((u) => u.assignedStateId).filter((id): id is string => Boolean(id))),
    );
    const states = stateIds.length > 0
      ? await this.prisma.state.findMany({
          where: { id: { in: stateIds } },
          select: { id: true, name: true, code: true },
        })
      : [];
    const stateMap = new Map(states.map((s) => [s.id, s]));

    const sanitized = admins.map((u) => ({
      id: u.id,
      email: u.email,
      role: u.role,
      status: u.status,
      isVerified: u.isVerified,
      assignedStateId: u.assignedStateId || null,
      assignedState: u.assignedStateId ? stateMap.get(u.assignedStateId) || null : null,
      lastLoginAt: u.lastLoginAt,
      createdAt: u.createdAt,
      profile: u.profile,
    }));

    return buildPaginatedResponse(sanitized, total, page, limit);
  }

  async assignAdminState(id: string, dto: AssignAdminStateDto) {
    const user = await this.prisma.user.findFirst({
      where: { id, deletedAt: null },
      include: { profile: true },
    });
    if (!user) {
      throw new NotFoundException('Administrator account not found');
    }
    const nextStateId = dto.assignedStateId?.trim() || null;
    let assignedState: { id: string; name: string; code: string } | null = null;
    if (nextStateId) {
      assignedState = await this.prisma.state.findUnique({
        where: { id: nextStateId },
        select: { id: true, name: true, code: true },
      });
      if (!assignedState) {
        throw new NotFoundException(`State '${nextStateId}' not found`);
      }
    }
    const updated = await this.prisma.user.update({
      where: { id },
      data: { assignedStateId: nextStateId },
      include: { profile: true },
    });
    return {
      message: assignedState
        ? `Administrator scoped to ${assignedState.name}`
        : 'Administrator given global (all states) access',
      admin: {
        id: updated.id,
        email: updated.email,
        role: updated.role,
        assignedStateId: updated.assignedStateId,
        assignedState,
      },
    };
  }

  async getAdminById(id: string) {
    const user = await this.prisma.user.findFirst({
      where: { id, deletedAt: null },
      include: { profile: true },
    });

    if (!user) {
      throw new NotFoundException('Administrator account not found');
    }

    return {
      id: user.id,
      email: user.email,
      role: user.role,
      status: user.status,
      isVerified: user.isVerified,
      lastLoginAt: user.lastLoginAt,
      createdAt: user.createdAt,
      updatedAt: user.updatedAt,
      profile: user.profile,
    };
  }

  async assignRole(id: string, dto: AssignRoleDto) {
    const user = await this.prisma.user.findFirst({
      where: { id, deletedAt: null },
      include: { profile: true },
    });

    if (!user) {
      throw new NotFoundException('User account not found');
    }

    const requestedRole = dto.role.toUpperCase().trim();
    const availableRoles = this.listRoles();
    const roleExists = availableRoles.some((r) => r.name === requestedRole);
    if (!roleExists) {
      throw new BadRequestException(
        `Invalid role '${requestedRole}'. Available roles are: ${availableRoles.map((r) => r.displayName || r.name).join(', ')}`,
      );
    }

    const updated = await this.prisma.user.update({
      where: { id },
      data: { role: requestedRole },
      include: { profile: true },
    });

    return {
      message: `Role successfully updated to ${requestedRole}`,
      user: {
        id: updated.id,
        email: updated.email,
        role: updated.role,
        status: updated.status,
        isVerified: updated.isVerified,
        profile: updated.profile,
      },
    };
  }

  async deleteAdmin(id: string) {
    const user = await this.prisma.user.findFirst({
      where: { id, deletedAt: null },
    });

    if (!user) {
      throw new NotFoundException('Administrator account not found');
    }

    await this.prisma.user.update({
      where: { id },
      data: { deletedAt: new Date(), status: 'SUSPENDED' },
    });

    return { message: 'Admin account deleted successfully', id };
  }
}
