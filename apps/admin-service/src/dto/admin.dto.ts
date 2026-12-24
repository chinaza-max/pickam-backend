import { ApiProperty } from '@nestjs/swagger';
import { IsString, IsNotEmpty, IsNumber, IsEnum, IsOptional, Min, Max, IsBoolean, IsEmail, ValidateIf } from 'class-validator';
import { Type } from 'class-transformer';

export class CreateStateDto {
  @ApiProperty({ example: 'Enugu' })
  @IsString()
  @IsNotEmpty()
  name: string;

  @ApiProperty({ example: 'EN', description: 'Short state code e.g. LA, EN, AB' })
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

  @ApiProperty({ example: 500, required: false })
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

  @ApiProperty({ example: 900, required: false })
  @IsNumber()
  @IsOptional()
  minPrice?: number;

  @ApiProperty({ example: 'ACTIVE', required: false })
  @IsString()
  @IsOptional()
  status? = 'ACTIVE';
}

export class PricingCalculateQuery {
  @IsString()
  @IsNotEmpty()
  fromLandmarkId: string;

  @IsString()
  @IsNotEmpty()
  toLandmarkId: string;
}

export {
  GetStateByCoordinatesDto,
  GetZonesByStateDto,
  GetLandmarksByZoneDto,
} from 'libs/dto';

export class CreateDropOffPartnerDto {
  @ApiProperty({ example: 'Mama Ngozi' })
  @IsString()
  @IsNotEmpty()
  name: string;

  @ApiProperty({ example: 'partner@pickam.ng', required: false })
  @IsEmail()
  @IsOptional()
  email?: string;

  @ApiProperty({ example: 'TempPass123!', required: false })
  @IsString()
  @IsOptional()
  password?: string;

  @ApiProperty({ example: '+2348011223344' })
  @IsString()
  @IsNotEmpty()
  phone: string;

  @ApiProperty({ example: 'Shop 12, New Haven Market' })
  @IsString()
  @IsNotEmpty()
  address: string;

  @ApiProperty({ example: 'landmark-uuid-1234', description: 'Landmark this partner is located at' })
  @IsString()
  @IsNotEmpty()
  landmarkId: string;

  @ApiProperty({ example: 'Available from 8am-6pm Mon-Sat', required: false })
  @IsString()
  @IsOptional()
  notes?: string;
}

export class UpdateDropOffPartnerDto {
  @ApiProperty({ example: 'Mama Ngozi', required: false })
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

  @ApiProperty({ example: 'Shop 12, New Haven Market', required: false })
  @IsString()
  @IsOptional()
  address?: string;

  @ApiProperty({ example: 'ACTIVE', required: false })
  @IsString()
  @IsOptional()
  status?: string;

  @ApiProperty({ example: 'Available from 8am-6pm Mon-Sat', required: false })
  @IsString()
  @IsOptional()
  notes?: string;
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
  @ApiProperty({ example: true })
  @IsBoolean()
  globalEnabled: boolean;
}

export class UpdateScopeSubscriptionDto {
  @ApiProperty({ example: true, nullable: true, required: false })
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

  @ApiProperty({ required: false })
  @IsString()
  @IsOptional()
  description?: string;

  @ApiProperty({ example: 7 })
  @Type(() => Number)
  @IsNumber()
  @Min(1)
  @Max(3650)
  durationDays: number;

  @ApiProperty({ example: 8000 })
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  price: number;

  @ApiProperty({ example: 100, required: false })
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
