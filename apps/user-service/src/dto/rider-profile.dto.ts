import { ApiProperty } from '@nestjs/swagger';
import { IsString, IsEnum, IsOptional, ValidateIf } from 'class-validator';
import { RiderStatus } from 'libs/constants';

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
