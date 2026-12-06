import { Test, TestingModule } from '@nestjs/testing';
import { UserServiceService } from './user-service.service';
import { PrismaService } from 'libs/prisma';
import { AuthService } from 'libs/auth';
import { JwtService } from '@nestjs/jwt';
import { HttpService } from '@nestjs/axios';
import { EmailService } from './email.service';
import { isRoleAdmin, UserRole, AdminRole, AdminPrivilege } from 'libs/constants';

describe('UserServiceService — Admin & Role Management', () => {
  let service: UserServiceService;
  let jwtService: JwtService;
  let prismaService: PrismaService;

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        UserServiceService,
        {
          provide: PrismaService,
          useValue: {
            user: {
              findFirst: jest.fn(),
              findUnique: jest.fn(),
              findMany: jest.fn(),
              create: jest.fn(),
              update: jest.fn(),
              count: jest.fn(),
            },
            $transaction: jest.fn((callback) =>
              callback({
                user: {
                  create: jest.fn().mockResolvedValue({
                    id: 'admin-123',
                    email: 'admin@pickam.com',
                    role: 'OPERATIONS_ADMIN',
                    status: 'ACTIVE',
                    isVerified: true,
                    createdAt: new Date(),
                    profile: {
                      firstName: 'Ops',
                      lastName: 'Leader',
                      phoneNumber: '+2348000000000',
                    },
                  }),
                },
              }),
            ),
          },
        },
        {
          provide: AuthService,
          useValue: {
            hashPassword: jest.fn().mockResolvedValue('hashed-pass'),
            comparePassword: jest.fn().mockResolvedValue(true),
          },
        },
        {
          provide: JwtService,
          useValue: {
            signAsync: jest.fn().mockResolvedValue('mock-jwt-token'),
          },
        },
        {
          provide: HttpService,
          useValue: {
            post: jest.fn(),
          },
        },
        {
          provide: EmailService,
          useValue: {
            sendOtpEmail: jest.fn(),
          },
        },
      ],
    }).compile();

    service = module.get<UserServiceService>(UserServiceService);
    jwtService = module.get<JwtService>(JwtService);
    prismaService = module.get<PrismaService>(PrismaService);
  });

  describe('isRoleAdmin', () => {
    it('should identify admin roles correctly', () => {
      expect(isRoleAdmin(UserRole.ADMIN)).toBe(true);
      expect(isRoleAdmin(UserRole.SUPER_ADMIN)).toBe(true);
      expect(isRoleAdmin(AdminRole.OPERATIONS_ADMIN)).toBe(true);
      expect(isRoleAdmin(AdminRole.FINANCE_ADMIN)).toBe(true);
      expect(isRoleAdmin(AdminRole.SUPPORT_ADMIN)).toBe(true);
      expect(isRoleAdmin('DISPATCH_ADMIN')).toBe(true);
      expect(isRoleAdmin(UserRole.CUSTOMER)).toBe(false);
      expect(isRoleAdmin(UserRole.RIDER)).toBe(false);
    });
  });

  describe('listRoles and createRole', () => {
    it('should list all predefined system roles', () => {
      const roles = service.listRoles();
      expect(roles.length).toBeGreaterThanOrEqual(7);
      const roleNames = roles.map((r) => r.name);
      expect(roleNames).toContain('SUPER_ADMIN');
      expect(roleNames).toContain('OPERATIONS_ADMIN');
      expect(roleNames).toContain('FINANCE_ADMIN');
      expect(roleNames).toContain('SUPPORT_ADMIN');
      expect(roleNames).toContain('ADMIN');
      expect(roleNames).toContain('CUSTOMER');
      expect(roleNames).toContain('RIDER');
    });

    it('should allow creating a new custom role and fetching it', () => {
      const newRole = service.createRole({
        name: 'FLEET_ADMIN',
        displayName: 'Fleet Manager',
        description: 'Manages vehicles and dispatch hardware',
        privileges: [AdminPrivilege.OPERATIONS],
      });

      expect(newRole.name).toBe('FLEET_ADMIN');
      expect(newRole.isSystemRole).toBe(false);

      const fetched = service.getRole('FLEET_ADMIN');
      expect(fetched.displayName).toBe('Fleet Manager');
    });
  });

  describe('Admin Token Expiration (24h)', () => {
    it('should sign token with 24h expiresIn when admin logs in', async () => {
      jest.spyOn(prismaService.user, 'findFirst').mockResolvedValue({
        id: 'admin-id',
        email: 'admin@pickam.com',
        password: 'hashed-password',
        role: 'SUPER_ADMIN',
        status: 'ACTIVE',
        isVerified: true,
        profile: { firstName: 'Super', lastName: 'Admin', phoneNumber: '+23400000000' },
      } as any);

      jest.spyOn(prismaService.user, 'update').mockResolvedValue({} as any);

      const response = await service.login({
        email: 'admin@pickam.com',
        password: 'Password123!',
      });

      expect(response.expiresIn).toBe('24h');
      expect(jwtService.signAsync).toHaveBeenCalledWith(
        { sub: 'admin-id', email: 'admin@pickam.com', role: 'SUPER_ADMIN' },
        { expiresIn: '24h' },
      );
    });
  });

  describe('createAdmin', () => {
    it('should create an admin user with verified status and specified role', async () => {
      jest.spyOn(prismaService.user, 'findFirst').mockResolvedValue(null);

      const result = await service.createAdmin({
        email: 'ops@pickam.com',
        password: 'Password123!',
        firstName: 'Ops',
        lastName: 'Leader',
        phoneNumber: '+2348000000000',
        role: 'OPERATIONS_ADMIN',
      });

      expect(result.message).toBe('Admin account created successfully');
      expect(result.admin.role).toBe('OPERATIONS_ADMIN');
      expect(result.admin.isVerified).toBe(true);
      expect(result.admin.status).toBe('ACTIVE');
    });
  });
});

