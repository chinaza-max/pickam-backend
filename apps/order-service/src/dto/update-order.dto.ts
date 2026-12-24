import { ApiProperty } from '@nestjs/swagger';
import { IsString, IsEnum, IsOptional, IsNumber, IsIn, IsArray, ValidateNested, ValidateIf } from 'class-validator';
import { Type } from 'class-transformer';
import { OrderStatus, UnreachableAction } from 'libs/constants';
import { CustomDropOffPartnerDto } from './create-order.dto';

export class UpdateOrderStatusDto {
  @ApiProperty({ enum: OrderStatus, example: OrderStatus.PICKED_UP })
  @IsEnum(OrderStatus)
  status: OrderStatus;

  @ApiProperty({ example: '482913', required: false, description: '6-digit delivery verification code from customer' })
  @IsString()
  @IsOptional()
  deliveryCode?: string;
}

export class NegotiateOrderPriceDto {
  @ApiProperty({ example: 1800 })
  @IsNumber()
  proposedPrice: number;

  @ApiProperty({ example: 'Heavy parcel', required: false })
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

export class UpdateOrderProofDto {
  @ApiProperty({ required: false })
  @IsString()
  @IsOptional()
  pickupProofUrl?: string;

  @ApiProperty({ required: false })
  @IsString()
  @IsOptional()
  deliveryProofUrl?: string;
}

export class ConfirmThirdPartyDropOffDto {
  @ApiProperty({ example: '1234', description: '4-digit verification code from the third-party partner app' })
  @IsString()
  code: string;

  @ApiProperty({ required: false })
  @IsString()
  @IsOptional()
  partnerId?: string;
}
