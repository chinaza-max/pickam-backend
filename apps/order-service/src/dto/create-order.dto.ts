import { ApiProperty } from '@nestjs/swagger';
import { IsString, IsNotEmpty, IsOptional, IsNumber, IsEnum, IsArray, ValidateNested, ValidateIf } from 'class-validator';
import { Type } from 'class-transformer';
import { UnreachableAction } from 'libs/constants';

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
  @ApiProperty({ example: '32 Broad Street, Lagos Island' })
  @IsString()
  @IsNotEmpty()
  pickupAddress: string;

  @ApiProperty({ example: '14 Admiralty Way, Lekki Phase 1' })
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

  @ApiProperty({ example: '+2348011223344', required: false })
  @IsString()
  @IsOptional()
  recipientPhone?: string;

  @ApiProperty({ example: 'Call when you arrive', required: false })
  @IsString()
  @IsOptional()
  pickupNotes?: string;

  @ApiProperty({ example: 'Leave at the gate. Do not give to anyone else.', required: false })
  @IsString()
  @IsOptional()
  deliveryNotes?: string;

  @ApiProperty({
    example: 30,
    description: 'Minutes until order expires if not assigned to a rider (defaults to 60)',
    required: false,
  })
  @IsNumber()
  @IsOptional()
  expiresInMinutes?: number;

  @ApiProperty({
    example: 1200,
    description: 'Optional customer-proposed starting price (>= zone minimum price)',
    required: false,
  })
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
