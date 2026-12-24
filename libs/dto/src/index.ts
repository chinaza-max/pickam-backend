import { ApiProperty } from '@nestjs/swagger';
import { IsEmail, IsString, MinLength, IsEnum, IsOptional, IsNumber, IsNotEmpty, IsArray, IsBoolean, IsObject, IsIn, ValidateNested, ValidateIf, Min, Max } from 'class-validator';
import { Type } from 'class-transformer';
import { UserRole, OrderStatus, RiderStatus, AdminPrivilege, AdminRole, UnreachableAction } from 'libs/constants';


// ==========================================
// USER SERVICE DTOs
// ==========================================
export class RegisterDto {
  @ApiProperty({ example: 'john.doe@example.com' })
  @IsEmail()
  email: string;

  @ApiProperty({ example: 'Password123' })
  @IsString()
  @MinLength(6, { message: 'Password must be at least 6 characters long' })
  password: string;

  @ApiProperty({ example: 'John' })
  @IsString()
  firstName: string;

  @ApiProperty({ example: 'Doe' })
  @IsString()
  lastName: string;

  @ApiProperty({ example: '+2348012345678' })
  @IsString()
  phoneNumber: string;

  @ApiProperty({ enum: UserRole, example: UserRole.CUSTOMER })
  @IsEnum(UserRole)
  role: UserRole;

  @ApiProperty({ example: 'BIKE', required: false })
  @IsString()
  @IsOptional()
  vehicleType?: string;

  @ApiProperty({ example: 'LA-123-ABC', required: false })
  @IsString()
  @IsOptional()
  vehiclePlate?: string;

  @ApiProperty({ example: 'LIC-998877', required: false })
  @IsString()
  @IsOptional()
  licenseNo?: string;

  @ApiProperty({ example: 'state-uuid-1234', required: false, description: 'Rider operating state ID' })
  @IsString()
  @IsOptional()
  stateId?: string;
}

export class LoginDto {
  @ApiProperty({ example: 'john.doe@example.com' })
  @IsEmail()
  email: string;

  @ApiProperty({ example: 'Password123' })
  @IsString()
  password: string;
}

export class UpdateProfileDto {
  @ApiProperty({ example: 'John', required: false })
  @IsString()
  @IsOptional()
  firstName?: string;

  @ApiProperty({ example: 'Doe', required: false })
  @IsString()
  @IsOptional()
  lastName?: string;

  @ApiProperty({ example: '+2348012345678', required: false })
  @IsString()
  @IsOptional()
  phoneNumber?: string;

  @ApiProperty({ example: 'https://example.com/avatar.jpg', required: false })
  @IsString()
  @IsOptional()
  avatarUrl?: string;
}

export class UpdateRiderProfileDto {
  @ApiProperty({ example: 'BIKE', required: false })
  @IsString()
  @IsOptional()
  vehicleType?: string;

  @ApiProperty({ example: 'LA-123-ABC', required: false })
  @IsString()
  @IsOptional()
  vehiclePlate?: string;

  @ApiProperty({ example: 'LIC-998877', required: false })
  @IsString()
  @IsOptional()
  licenseNo?: string;

  @ApiProperty({ enum: RiderStatus, example: RiderStatus.ONLINE, required: false })
  @IsEnum(RiderStatus)
  @IsOptional()
  status?: RiderStatus;

  @ApiProperty({ example: 'state-uuid-1234', required: false, nullable: true, description: 'Rider operating state ID' })
  @ValidateIf((o) => o.stateId !== null && o.stateId !== undefined)
  @IsString()
  @IsOptional()
  stateId?: string | null;
}

export class SocialLoginDto {
  @ApiProperty({ example: 'GOOGLE', description: 'Social auth provider: GOOGLE or APPLE' })
  @IsString()
  @IsNotEmpty()
  provider: string;

  @ApiProperty({ example: '1122334455667788', description: 'Raw unique provider ID' })
  @IsString()
  @IsNotEmpty()
  providerId: string;

  @ApiProperty({ example: 'john.doe@example.com' })
  @IsEmail()
  email: string;

  @ApiProperty({ example: 'John', required: false })
  @IsString()
  @IsOptional()
  firstName?: string;

  @ApiProperty({ example: 'Doe', required: false })
  @IsString()
  @IsOptional()
  lastName?: string;

  @ApiProperty({ example: 'https://example.com/avatar.jpg', required: false })
  @IsString()
  @IsOptional()
  avatarUrl?: string;

  @ApiProperty({ enum: UserRole, example: UserRole.CUSTOMER })
  @IsEnum(UserRole)
  role: UserRole;
}

export class LinkSocialDto {
  @ApiProperty({ example: 'GOOGLE', description: 'Social provider to link: GOOGLE or APPLE' })
  @IsString()
  @IsNotEmpty()
  provider: string;

  @ApiProperty({ example: '1122334455667788', description: 'Raw unique provider ID to link' })
  @IsString()
  @IsNotEmpty()
  providerId: string;
}

export class AddPasswordDto {
  @ApiProperty({ example: 'Password123' })
  @IsString()
  @IsNotEmpty()
  @MinLength(6, { message: 'Password must be at least 6 characters long' })
  password: string;
}

export class ChangePasswordDto {
  @ApiProperty({ example: 'OldPassword123' })
  @IsString()
  @IsNotEmpty()
  oldPassword: string;

  @ApiProperty({ example: 'NewPassword123' })
  @IsString()
  @IsNotEmpty()
  @MinLength(6, { message: 'Password must be at least 6 characters long' })
  newPassword: string;
}

export class AdminUpdateUserDto {
  @ApiProperty({ enum: UserRole, example: UserRole.CUSTOMER, required: false })
  @IsEnum(UserRole)
  @IsOptional()
  role?: UserRole;

  @ApiProperty({ enum: AdminPrivilege, isArray: true, example: [AdminPrivilege.USER_MANAGEMENT, AdminPrivilege.OPERATIONS], required: false })
  @IsArray()
  @IsEnum(AdminPrivilege, { each: true })
  @IsOptional()
  privileges?: AdminPrivilege[];

  @ApiProperty({ example: 'ACTIVE', required: false })
  @IsString()
  @IsOptional()
  status?: string;

  @ApiProperty({ example: true, required: false })
  @IsOptional()
  isVerified?: boolean;

  @ApiProperty({ example: 'John', required: false })
  @IsString()
  @IsOptional()
  firstName?: string;

  @ApiProperty({ example: 'Doe', required: false })
  @IsString()
  @IsOptional()
  lastName?: string;

  @ApiProperty({ example: '+2348011223344', required: false })
  @IsString()
  @IsOptional()
  phoneNumber?: string;

  @ApiProperty({ example: 'https://example.com/avatar.jpg', required: false })
  @IsString()
  @IsOptional()
  avatarUrl?: string;
}

export class CreateAdminDto {
  @ApiProperty({ example: 'admin.jane@pickam.com' })
  @IsEmail()
  email: string;

  @ApiProperty({ example: 'AdminPass123!' })
  @IsString()
  @MinLength(6, { message: 'Password must be at least 6 characters long' })
  password: string;

  @ApiProperty({ example: 'Jane' })
  @IsString()
  @IsNotEmpty()
  firstName: string;

  @ApiProperty({ example: 'Doe' })
  @IsString()
  @IsNotEmpty()
  lastName: string;

  @ApiProperty({ example: '+2348012345678' })
  @IsString()
  @IsNotEmpty()
  phoneNumber: string;

  @ApiProperty({
    example: 'OPERATIONS_ADMIN',
    required: false,
    description: 'Admin role (e.g. SUPER_ADMIN, OPERATIONS_ADMIN, FINANCE_ADMIN, SUPPORT_ADMIN, ADMIN, or custom role)',
  })
  @IsString()
  @IsOptional()
  role?: string;

  @ApiProperty({
    enum: AdminPrivilege,
    isArray: true,
    example: [AdminPrivilege.OPERATIONS],
    required: false,
  })
  @IsArray()
  @IsOptional()
  privileges?: AdminPrivilege[];

  @ApiProperty({
    example: 'state-uuid-1234',
    required: false,
    nullable: true,
    description: 'Optional state ID to scope this administrator to a specific region',
  })
  @IsString()
  @IsOptional()
  assignedStateId?: string | null;
}

export class AssignAdminStateDto {
  @ApiProperty({
    example: 'state-uuid-1234',
    required: false,
    nullable: true,
    description: 'State ID to assign (null for global/all-states access)',
  })
  @ValidateIf((o) => o.assignedStateId !== null && o.assignedStateId !== undefined)
  @IsString()
  @IsOptional()
  assignedStateId?: string | null;
}

export class AssignRoleDto {
  @ApiProperty({
    example: 'OPERATIONS_ADMIN',
    description: 'The role to assign to the user/admin (e.g. SUPER_ADMIN, OPERATIONS_ADMIN, FINANCE_ADMIN, SUPPORT_ADMIN, ADMIN, CUSTOMER, RIDER, or custom role)',
  })
  @IsString()
  @IsNotEmpty()
  role: string;
}

export class CreateRoleDto {
  @ApiProperty({ example: 'DISPATCH_ADMIN', description: 'Unique name/code of the role' })
  @IsString()
  @IsNotEmpty()
  name: string;

  @ApiProperty({ example: 'Dispatch Administrator', description: 'Human-friendly display name' })
  @IsString()
  @IsNotEmpty()
  displayName: string;

  @ApiProperty({ example: 'Manages rider dispatches and deliveries', required: false })
  @IsString()
  @IsOptional()
  description?: string;

  @ApiProperty({
    enum: AdminPrivilege,
    isArray: true,
    example: [AdminPrivilege.OPERATIONS, AdminPrivilege.USER_MANAGEMENT],
    required: false,
  })
  @IsArray()
  @IsOptional()
  privileges?: AdminPrivilege[];
}

// ==========================================
// NOTIFICATION SERVICE DTOs
// ==========================================
export class RegisterFcmTokenDto {
  @ApiProperty({ example: 'fcm_device_token_xyz_123456', description: 'Firebase Cloud Messaging device token' })
  @IsString()
  @IsNotEmpty()
  fcmToken: string;
}

export class SendNotificationDto {
  @ApiProperty({ example: 'usr_abc123', description: 'Target user ID' })
  @IsString()
  @IsNotEmpty()
  userId: string;

  @ApiProperty({ example: 'Delivery Update', description: 'Notification title' })
  @IsString()
  @IsNotEmpty()
  title: string;

  @ApiProperty({ example: 'Your package is on its way!', description: 'Notification message body' })
  @IsString()
  @IsNotEmpty()
  message: string;

  @ApiProperty({ example: 'ORDER_UPDATE', description: 'Notification type code', required: false })
  @IsString()
  @IsOptional()
  type?: string;

  @ApiProperty({ example: { orderId: 'ord_123' }, description: 'Additional key-value metadata payload', required: false })
  @IsObject()
  @IsOptional()
  data?: Record<string, string>;
}

export class BroadcastNotificationDto {
  @ApiProperty({
    enum: ['riders', 'customers', 'all'],
    example: 'riders',
    description: 'Target broadcast topic: riders, customers, or all',
  })
  @IsString()
  @IsIn(['riders', 'customers', 'all'])
  topic: 'riders' | 'customers' | 'all';

  @ApiProperty({ example: 'Service Announcement', description: 'Broadcast title' })
  @IsString()
  @IsNotEmpty()
  title: string;

  @ApiProperty({ example: 'Rain surcharge is currently active in Lagos Island.', description: 'Broadcast body' })
  @IsString()
  @IsNotEmpty()
  message: string;

  @ApiProperty({ example: 'BROADCAST', required: false })
  @IsString()
  @IsOptional()
  type?: string;

  @ApiProperty({ example: { alertId: 'alert_001' }, required: false })
  @IsObject()
  @IsOptional()
  data?: Record<string, string>;
}

export class SendEmailNotificationDto {
  @ApiProperty({ example: 'customer@example.com', description: 'Recipient email address' })
  @IsEmail()
  to: string;

  @ApiProperty({ example: 'PickAm Delivery Notification', description: 'Email subject' })
  @IsString()
  @IsNotEmpty()
  subject: string;

  @ApiProperty({ example: 'Your order has been confirmed.', description: 'Plain text or body message' })
  @IsString()
  @IsNotEmpty()
  message: string;

  @ApiProperty({ example: '<h1>Custom HTML content</h1>', required: false })
  @IsString()
  @IsOptional()
  html?: string;
}

// ==========================================
// ORDER SERVICE DTOs
// ==========================================
export class CustomDropOffPartnerDto {
  @ApiProperty({ example: 'Chioma Okafor' })
  @IsString()
  @IsNotEmpty()
  name: string;

  @ApiProperty({ example: '+2348012345678' })
  @IsString()
  @IsNotEmpty()
  phone: string;

  @ApiProperty({ example: 'Shop 12, Independence Layout' })
  @IsString()
  @IsNotEmpty()
  address: string;

  @ApiProperty({ example: 'Ask for reception desk', required: false })
  @IsString()
  @IsOptional()
  notes?: string;
}

export class CreateOrderDto {
  @ApiProperty({ example: '123 Pickup St, Ikeja' })
  @IsString()
  @IsNotEmpty()
  pickupAddress: string;

  @ApiProperty({ example: '456 Destination Ave, Ikeja' })
  @IsString()
  @IsNotEmpty()
  destinationAddress: string;

  @ApiProperty({ example: 'landmark-uuid-1111' })
  @IsString()
  @IsNotEmpty()
  pickupLandmarkId: string;

  @ApiProperty({ example: 'landmark-uuid-2222' })
  @IsString()
  @IsNotEmpty()
  destinationLandmarkId: string;

  @ApiProperty({ example: 'Amaka Johnson', required: false })
  @IsString()
  @IsOptional()
  recipientName?: string;

  @ApiProperty({ example: '+2348012345678', required: false })
  @IsString()
  @IsOptional()
  recipientPhone?: string;

  @ApiProperty({ example: 'Leave at the gate', required: false })
  @IsString()
  @IsOptional()
  pickupNotes?: string;

  @ApiProperty({ example: 'Call before delivery', required: false })
  @IsString()
  @IsOptional()
  deliveryNotes?: string;

  @ApiProperty({ example: 30, description: 'Minutes before the order expires if not assigned', required: false })
  @IsNumber()
  @IsOptional()
  expiresInMinutes?: number;

  @ApiProperty({ example: 1200, description: 'Optional initial negotiated offer price (must be >= zone minPrice)', required: false })
  @IsNumber()
  @IsOptional()
  offeredPrice?: number;

  @ApiProperty({
    enum: UnreachableAction,
    example: UnreachableAction.RETURN_TO_SENDER,
    required: false,
    description: 'What the rider should do if recipient is unreachable after arrival countdown',
  })
  @IsEnum(UnreachableAction)
  @IsOptional()
  unreachableAction?: UnreachableAction;

  @ApiProperty({ type: CustomDropOffPartnerDto, required: false, nullable: true })
  @ValidateIf((o) => o.customDropOffPartner != null)
  @ValidateNested()
  @Type(() => CustomDropOffPartnerDto)
  @IsOptional()
  customDropOffPartner?: CustomDropOffPartnerDto | null;

  @ApiProperty({ type: [String], required: false, example: [] })
  @IsArray()
  @IsString({ each: true })
  @IsOptional()
  removedDropOffPartnerIds?: string[];
}

export class UpdateDropOffPreferenceDto {
  @ApiProperty({ enum: UnreachableAction, required: false })
  @IsEnum(UnreachableAction)
  @IsOptional()
  unreachableAction?: UnreachableAction;

  @ApiProperty({ type: CustomDropOffPartnerDto, required: false, nullable: true })
  @ValidateIf((o) => o.customDropOffPartner != null)
  @ValidateNested()
  @Type(() => CustomDropOffPartnerDto)
  @IsOptional()
  customDropOffPartner?: CustomDropOffPartnerDto | null;

  @ApiProperty({ type: [String], required: false })
  @IsArray()
  @IsString({ each: true })
  @IsOptional()
  removedDropOffPartnerIds?: string[];
}

export class UpdateDropOffSettingsDto {
  @ApiProperty({ example: 5, description: 'Rider arrival wait countdown in minutes (1-60)' })
  @Type(() => Number)
  @IsNumber()
  @Min(1)
  @Max(60)
  dropOffWaitMinutes: number;
}

export class UpdateSubscriptionConfigDto {
  @ApiProperty({ example: true, description: 'Turn rider subscriptions on or off globally' })
  @IsBoolean()
  globalEnabled: boolean;
}

export class UpdateScopeSubscriptionDto {
  @ApiProperty({
    example: true,
    nullable: true,
    required: false,
    description: 'true = force enabled, false = force disabled, null = inherit parent setting',
  })
  @ValidateIf((o) => o.subscriptionEnabled !== null && o.subscriptionEnabled !== undefined)
  @IsBoolean()
  @IsOptional()
  subscriptionEnabled?: boolean | null;
}

export class CreateSubscriptionPlanDto {
  @ApiProperty({ example: 'Weekly Pass' })
  @IsString()
  @IsNotEmpty()
  name: string;

  @ApiProperty({ example: 'Keep 100% of your delivery fares for 7 days', required: false })
  @IsString()
  @IsOptional()
  description?: string;

  @ApiProperty({ example: 7, description: 'Duration in days (1 = daily, 7 = weekly, 30 = monthly)' })
  @Type(() => Number)
  @IsNumber()
  @Min(1)
  @Max(3650)
  durationDays: number;

  @ApiProperty({ example: 8000, description: 'Plan price in NGN' })
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  price: number;

  @ApiProperty({ example: 100, required: false, description: 'Rider payout percentage while active (1-100)' })
  @Type(() => Number)
  @IsNumber()
  @Min(1)
  @Max(100)
  @IsOptional()
  commissionRate?: number;

  @ApiProperty({ example: 'ACTIVE', required: false })
  @IsString()
  @IsOptional()
  status?: string;
}

export class UpdateSubscriptionPlanDto {
  @ApiProperty({ required: false })
  @IsString()
  @IsOptional()
  name?: string;

  @ApiProperty({ required: false })
  @IsString()
  @IsOptional()
  description?: string;

  @ApiProperty({ required: false })
  @Type(() => Number)
  @IsNumber()
  @Min(1)
  @Max(3650)
  @IsOptional()
  durationDays?: number;

  @ApiProperty({ required: false })
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  @IsOptional()
  price?: number;

  @ApiProperty({ required: false })
  @Type(() => Number)
  @IsNumber()
  @Min(1)
  @Max(100)
  @IsOptional()
  commissionRate?: number;

  @ApiProperty({ required: false })
  @IsString()
  @IsOptional()
  status?: string;
}

export class SubscribeRiderDto {
  @ApiProperty({ example: 'plan-uuid-1234' })
  @IsString()
  @IsNotEmpty()
  planId: string;
}

export class UpdateOrderStatusDto {
  @ApiProperty({ enum: OrderStatus, example: OrderStatus.PICKED_UP })
  @IsEnum(OrderStatus)
  status: OrderStatus;

  @ApiProperty({ example: '482913', required: false, description: '6-digit delivery verification code from customer' })
  @IsString()
  @IsOptional()
  deliveryCode?: string;
}

export class UpdateOrderProofDto {
  @ApiProperty({
    example: 'https://res.cloudinary.com/demo/image/upload/v1/pickup.jpg',
    required: false,
    description: 'HTTPS image URL or data:image/* payload for item pickup evidence',
  })
  @IsString()
  @IsOptional()
  pickupProofUrl?: string;

  @ApiProperty({
    example: 'https://res.cloudinary.com/demo/image/upload/v1/delivery.jpg',
    required: false,
    description: 'HTTPS image URL or data:image/* payload for delivery handover evidence',
  })
  @IsString()
  @IsOptional()
  deliveryProofUrl?: string;
}

export class NegotiateOrderPriceDto {
  @ApiProperty({ example: 1800, description: 'Proposed delivery price in NGN' })
  @IsNumber()
  proposedPrice: number;

  @ApiProperty({ example: 'Heavy parcel / extra distance', required: false })
  @IsString()
  @IsOptional()
  note?: string;
}

export class RespondNegotiationDto {
  @ApiProperty({ enum: ['ACCEPT', 'REJECT'], example: 'ACCEPT' })
  @IsIn(['ACCEPT', 'REJECT'])
  action: 'ACCEPT' | 'REJECT';
}

export class AssignRiderDto {
  @ApiProperty({ example: 'rider-uuid-12345' })
  @IsString()
  riderId: string;
}

// ==========================================
// ADMIN SERVICE DTOs
// ==========================================
export class CreateStateDto {
  @ApiProperty({ example: 'Enugu' })
  @IsString()
  @IsNotEmpty()
  name: string;

  @ApiProperty({ example: 'EN', description: 'Short state code' })
  @IsString()
  @IsNotEmpty()
  code: string;

  @ApiProperty({ example: 'ACTIVE', required: false })
  @IsString()
  @IsOptional()
  status? = 'ACTIVE';
}

export class CreateZoneDto {
  @ApiProperty({ example: 'New Haven' })
  @IsString()
  @IsNotEmpty()
  name: string;

  @ApiProperty({ example: 'state-uuid-1234', required: false, description: 'State this zone belongs to' })
  @IsString()
  @IsOptional()
  stateId?: string;

  @ApiProperty({ example: 800 })
  @IsNumber()
  basePrice: number;

  @ApiProperty({ example: 500, required: false, description: 'Smallest allowed negotiable price for this zone' })
  @IsNumber()
  @IsOptional()
  minPrice?: number;

  @ApiProperty({ example: 'ACTIVE', required: false })
  @IsString()
  @IsOptional()
  status? = 'ACTIVE';
}

export class CreateLandmarkDto {
  @ApiProperty({ example: 'UNEC Gate' })
  @IsString()
  @IsNotEmpty()
  name: string;

  @ApiProperty({ example: 'zone-uuid-1234' })
  @IsString()
  @IsNotEmpty()
  zoneId: string;
}

export class CreatePricingMatrixDto {
  @ApiProperty({ example: 'zone-uuid-1111' })
  @IsString()
  @IsNotEmpty()
  fromZoneId: string;

  @ApiProperty({ example: 'zone-uuid-2222' })
  @IsString()
  @IsNotEmpty()
  toZoneId: string;

  @ApiProperty({ example: 1200 })
  @IsNumber()
  price: number;

  @ApiProperty({ example: 900, required: false, description: 'Smallest allowed negotiable price for this route' })
  @IsNumber()
  @IsOptional()
  minPrice?: number;

  @ApiProperty({ example: 'ACTIVE', required: false })
  @IsString()
  @IsOptional()
  status? = 'ACTIVE';
}

// ==========================================
// USER LOCATION & GEOCODING DTOs
// ==========================================
export class GetStateByCoordinatesDto {
  @ApiProperty({ example: 6.5244, required: false, description: 'Latitude coordinate' })
  @Type(() => Number)
  @IsNumber()
  @IsOptional()
  latitude?: number;

  @ApiProperty({ example: 3.3792, required: false, description: 'Longitude coordinate' })
  @Type(() => Number)
  @IsNumber()
  @IsOptional()
  longitude?: number;

  @ApiProperty({ example: 6.5244, required: false, description: 'Alternative field for latitude' })
  @Type(() => Number)
  @IsNumber()
  @IsOptional()
  lat?: number;

  @ApiProperty({ example: 3.3792, required: false, description: 'Alternative field for longitude' })
  @Type(() => Number)
  @IsNumber()
  @IsOptional()
  lng?: number;

  @ApiProperty({ example: 3.3792, required: false, description: 'Alternative field for longitude (lon)' })
  @Type(() => Number)
  @IsNumber()
  @IsOptional()
  lon?: number;
}

export class GetZonesByStateDto {
  @ApiProperty({ example: 'state-uuid-1234', required: false, description: 'State UUID in database' })
  @IsString()
  @IsOptional()
  stateId?: string;

  @ApiProperty({ example: 'Lagos', required: false, description: 'State Name (e.g. Lagos, Enugu) or ISO Code (e.g. LA)' })
  @IsString()
  @IsOptional()
  state?: string;

  @ApiProperty({ example: 'Lagos', required: false, description: 'Alternative field for State Name' })
  @IsString()
  @IsOptional()
  stateName?: string;
}

export class GetLandmarksByZoneDto {
  @ApiProperty({ example: 'zone-uuid-1234', required: false, description: 'Zone UUID in database' })
  @IsString()
  @IsOptional()
  zoneId?: string;

  @ApiProperty({ example: 'Ikeja', required: false, description: 'Zone Name (e.g. Ikeja, New Haven)' })
  @IsString()
  @IsOptional()
  zone?: string;

  @ApiProperty({ example: 'Ikeja', required: false, description: 'Alternative field for Zone Name' })
  @IsString()
  @IsOptional()
  zoneName?: string;
}

export class FundWalletDto {
  @ApiProperty({ example: 10000, required: false, description: 'Amount to fund in NGN (default: 10000)' })
  @Type(() => Number)
  @IsNumber()
  @IsOptional()
  amount?: number;

  @ApiProperty({ example: 15, required: false, description: 'Delay in seconds before crediting (default: 15)' })
  @Type(() => Number)
  @IsNumber()
  @IsOptional()
  delaySeconds?: number;
}

export class CreateDropOffPartnerDto {
  @ApiProperty({ example: 'Mama Ngozi Store' })
  @IsString()
  @IsNotEmpty()
  name: string;

  @ApiProperty({ example: 'partner@pickam.ng', required: false, description: 'Email used to create the partner account and send login credentials' })
  @IsEmail()
  @IsOptional()
  email?: string;

  @ApiProperty({ example: 'TempPass123!', required: false, description: 'Optional temporary password (auto-generated if omitted)' })
  @IsString()
  @IsOptional()
  password?: string;

  @ApiProperty({ example: '+2348011223344' })
  @IsString()
  @IsNotEmpty()
  phone: string;

  @ApiProperty({ example: 'Shop 12, Opposite University Main Gate' })
  @IsString()
  @IsNotEmpty()
  address: string;

  @ApiProperty({ example: 'landmark-uuid-1234', description: 'Landmark ID where this partner is stationed' })
  @IsString()
  @IsNotEmpty()
  landmarkId: string;

  @ApiProperty({ example: 'Holds packages between 8 AM and 7 PM', required: false })
  @IsString()
  @IsOptional()
  notes?: string;
}

export class UpdateDropOffPartnerDto {
  @ApiProperty({ example: 'Mama Ngozi Store', required: false })
  @IsString()
  @IsOptional()
  name?: string;

  @ApiProperty({ example: 'partner@pickam.ng', required: false })
  @IsEmail()
  @IsOptional()
  email?: string;

  @ApiProperty({ example: '+2348011223344', required: false })
  @IsString()
  @IsOptional()
  phone?: string;

  @ApiProperty({ example: 'Shop 12, Opposite University Main Gate', required: false })
  @IsString()
  @IsOptional()
  address?: string;

  @ApiProperty({ example: 'ACTIVE', required: false })
  @IsString()
  @IsOptional()
  status?: string;

  @ApiProperty({ example: 'Holds packages between 8 AM and 7 PM', required: false })
  @IsString()
  @IsOptional()
  notes?: string;
}




// ==========================================
// BANK ACCOUNT & WITHDRAWAL DTOs
// ==========================================

export class ValidateBankAccountDto {
  @ApiProperty({ example: "090286", description: "SafeHaven / CBN bank code" })
  @IsString()
  @IsNotEmpty()
  bankCode: string;

  @ApiProperty({ example: "0112825591", description: "10-digit NUBAN account number" })
  @IsString()
  @IsNotEmpty()
  accountNumber: string;
}

export class SaveBankAccountDto {
  @ApiProperty({ example: "090286", description: "SafeHaven / CBN bank code" })
  @IsString()
  @IsNotEmpty()
  bankCode: string;

  @ApiProperty({ example: "0112825591", description: "10-digit NUBAN account number" })
  @IsString()
  @IsNotEmpty()
  accountNumber: string;

  @ApiProperty({ example: "SafeHaven MFB", required: false, description: "Bank name (optional)" })
  @IsString()
  @IsOptional()
  bankName?: string;

  @ApiProperty({ example: true, required: false, description: "Set this account as the primary default account for payouts" })
  @IsBoolean()
  @IsOptional()
  setAsDefault?: boolean;

  @ApiProperty({ example: "492104", description: "6-digit security OTP code sent to registered email" })
  @IsString()
  @IsNotEmpty({ message: "Security OTP is required to connect or update a bank account" })
  otp: string;
}

export class DeleteBankAccountDto {
  @ApiProperty({ example: "492104", required: false, description: "6-digit security OTP code" })
  @IsString()
  @IsOptional()
  otp?: string;
}

export class WithdrawDto {
  @ApiProperty({ example: 5000, description: "Amount in NGN to withdraw" })
  @Type(() => Number)
  @IsNumber()
  amount: number;

  @ApiProperty({ example: "090286", required: false, description: "Destination bank code (optional if default account connected)" })
  @IsString()
  @IsOptional()
  bankCode?: string;

  @ApiProperty({ example: "0112825591", required: false, description: "Destination account number (optional if default account connected)" })
  @IsString()
  @IsOptional()
  accountNumber?: string;

  @ApiProperty({ example: "Wallet balance payout", required: false, description: "Transfer narration" })
  @IsString()
  @IsOptional()
  narration?: string;
}

export class ConfirmThirdPartyDropOffDto {
  @ApiProperty({ example: '1234', description: '4-digit drop-off verification code from the third-party partner app' })
  @IsString()
  @IsNotEmpty()
  code: string;

  @ApiProperty({ example: 'partner-uuid-1234', required: false })
  @IsString()
  @IsOptional()
  partnerId?: string;
}
