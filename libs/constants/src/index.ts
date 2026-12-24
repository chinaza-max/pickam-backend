export enum UserRole {
  CUSTOMER = 'CUSTOMER',
  RIDER = 'RIDER',
  DROP_OFF_PARTNER = 'DROP_OFF_PARTNER',
  ADMIN = 'ADMIN',
  SUPER_ADMIN = 'SUPER_ADMIN',
}

export enum AdminPrivilege {
  SUPER_ADMIN = 'SUPER_ADMIN',
  USER_MANAGEMENT = 'USER_MANAGEMENT',
  OPERATIONS = 'OPERATIONS',
  FINANCE = 'FINANCE',
  SUPPORT = 'SUPPORT',
}

export enum AdminRole {
  SUPER_ADMIN = 'SUPER_ADMIN',
  OPERATIONS_ADMIN = 'OPERATIONS_ADMIN',
  FINANCE_ADMIN = 'FINANCE_ADMIN',
  SUPPORT_ADMIN = 'SUPPORT_ADMIN',
}

export interface RoleInfo {
  name: string;
  displayName: string;
  description: string;
  privileges: AdminPrivilege[];
  isSystemRole: boolean;
  createdAt?: string;
}

export const SYSTEM_ROLES: RoleInfo[] = [
  {
    name: 'SUPER_ADMIN',
    displayName: 'Super Administrator',
    description:
      'Unrestricted system-wide access across every state, module, financial control, administrator account, and role setting.',
    privileges: [
      AdminPrivilege.SUPER_ADMIN,
      AdminPrivilege.USER_MANAGEMENT,
      AdminPrivilege.OPERATIONS,
      AdminPrivilege.FINANCE,
      AdminPrivilege.SUPPORT,
    ],
    isSystemRole: true,
  },
  {
    name: 'ADMIN',
    displayName: 'Administrator',
    description:
      'General platform administrator. Can manage orders, riders, subscriptions, states, zones, landmarks, drop-off partners, users, and notifications (can be scoped to one state).',
    privileges: [
      AdminPrivilege.USER_MANAGEMENT,
      AdminPrivilege.OPERATIONS,
      AdminPrivilege.SUPPORT,
    ],
    isSystemRole: true,
  },
  {
    name: 'OPERATIONS_ADMIN',
    displayName: 'Operations Administrator',
    description:
      'Day-to-day dispatch and network operations. Can view and manage orders, riders, subscriptions, states, zones, landmarks, drop-off partners, and pricing quotes.',
    privileges: [AdminPrivilege.OPERATIONS],
    isSystemRole: true,
  },
  {
    name: 'FINANCE_ADMIN',
    displayName: 'Finance Administrator',
    description:
      'Financial oversight. Can view and manage pricing matrix, user wallets, payout records, transactions, and revenue overview.',
    privileges: [AdminPrivilege.FINANCE],
    isSystemRole: true,
  },
  {
    name: 'SUPPORT_ADMIN',
    displayName: 'Support Administrator',
    description:
      'Customer and rider support. Can view and manage user accounts, order history, and send or review notifications.',
    privileges: [AdminPrivilege.USER_MANAGEMENT, AdminPrivilege.SUPPORT],
    isSystemRole: true,
  },
  {
    name: 'CUSTOMER',
    displayName: 'Customer',
    description: 'Standard end-user account for booking parcel delivery orders',
    privileges: [],
    isSystemRole: true,
  },
  {
    name: 'RIDER',
    displayName: 'Dispatch Rider',
    description: 'Courier account for accepting and completing package deliveries',
    privileges: [],
    isSystemRole: true,
  },
  {
    name: 'DROP_OFF_PARTNER',
    displayName: 'Drop-Off Partner',
    description: 'Third-party drop-off partner account that receives and holds packages when recipients are unreachable',
    privileges: [],
    isSystemRole: true,
  },
];

export function isRoleAdmin(role: string): boolean {
  if (!role) return false;
  const upper = role.toUpperCase().trim();
  const knownAdminRoles: string[] = [
    UserRole.ADMIN,
    UserRole.SUPER_ADMIN,
    AdminRole.SUPER_ADMIN,
    AdminRole.OPERATIONS_ADMIN,
    AdminRole.FINANCE_ADMIN,
    AdminRole.SUPPORT_ADMIN,
  ];
  return knownAdminRoles.includes(upper) || upper.endsWith('_ADMIN') || upper.includes('ADMIN');
}


export enum OrderStatus {
  PENDING = 'PENDING',
  ASSIGNED = 'ASSIGNED',
  ARRIVED_PICKUP = 'ARRIVED_PICKUP',
  PICKED_UP = 'PICKED_UP',
  ARRIVED_DESTINATION = 'ARRIVED_DESTINATION',
  DELIVERED = 'DELIVERED',
  CANCELLED = 'CANCELLED',
}

export enum UnreachableAction {
  THIRD_PARTY_DROP_OFF = 'THIRD_PARTY_DROP_OFF',
  RETURN_TO_SENDER = 'RETURN_TO_SENDER',
}

export enum PaymentStatus {
  PENDING = 'PENDING',
  PAID = 'PAID',
  REFUNDED = 'REFUNDED',
}

export enum TransactionType {
  DEBIT = 'DEBIT',
  CREDIT = 'CREDIT',
}

export enum TransactionStatus {
  PENDING = 'PENDING',
  SUCCESS = 'SUCCESS',
  FAILED = 'FAILED',
}

export enum RiderStatus {
  ONLINE = 'ONLINE',
  OFFLINE = 'OFFLINE',
  DELIVERING = 'DELIVERING',
}

export enum NotificationType {
  PUSH = 'PUSH',
  SMS = 'SMS',
  EMAIL = 'EMAIL',
}

export enum AccountStatus {
  ACTIVE = 'ACTIVE',
  SUSPENDED = 'SUSPENDED',
}

