import {
  Controller,
  Post,
  Body,
  Get,
  Put,
  Param,
  Query,
  Headers,
  UseGuards,
} from '@nestjs/common';
import { OrderServiceService } from './order-service.service';
import { CreateOrderDto } from './dto/create-order.dto';
import {
  UpdateOrderStatusDto,
  AssignRiderDto,
  NegotiateOrderPriceDto,
  RespondNegotiationDto,
  UpdateDropOffPreferenceDto,
  UpdateOrderProofDto,
  ConfirmThirdPartyDropOffDto,
} from './dto/update-order.dto';
import { AuthGuard, RolesGuard } from 'libs/guards';
import { CurrentUser, Roles } from 'libs/decorators';
import { UserRole } from 'libs/constants';
import { ApiTags, ApiOperation, ApiBearerAuth } from '@nestjs/swagger';
import { PaginationQueryDto } from 'libs/common';

@ApiTags('Orders')
@Controller('orders')
@UseGuards(AuthGuard)
@ApiBearerAuth()
export class OrderServiceController {
  constructor(private readonly orderService: OrderServiceService) { }

  @Post()
  @ApiOperation({ summary: 'Create a new delivery order' })
  async createOrder(
    @CurrentUser('id') customerId: string,
    @Body() dto: CreateOrderDto,
  ) {
    return this.orderService.createOrder(customerId, dto);
  }

  @Post(':id/assign-rider')
  @UseGuards(RolesGuard)
  @Roles(UserRole.ADMIN)
  @ApiOperation({ summary: 'Assign a rider to a pending order (Admin only)' })
  async assignRider(@Param('id') orderId: string, @Body() dto: AssignRiderDto) {
    return this.orderService.assignRider(orderId, dto.riderId);
  }

  @Post(':id/accept')
  @UseGuards(RolesGuard)
  @Roles(UserRole.RIDER)
  @ApiOperation({ summary: 'Rider accepts a pending or assigned order (Riders only)' })
  async acceptOrder(
    @Param('id') orderId: string,
    @CurrentUser('id') riderId: string,
  ) {
    return this.orderService.acceptOrder(orderId, riderId);
  }

  @Post(':id/reject')
  @UseGuards(RolesGuard)
  @Roles(UserRole.RIDER)
  @ApiOperation({ summary: 'Rider rejects/declines an assigned order (Riders only)' })
  async rejectOrder(
    @Param('id') orderId: string,
    @CurrentUser('id') riderId: string,
  ) {
    return this.orderService.rejectOrder(orderId, riderId);
  }

  @Get('available')
  @UseGuards(RolesGuard)
  @Roles(UserRole.RIDER)
  @ApiOperation({ summary: 'List available pending orders for riders to accept' })
  async getAvailableOrders(
    @CurrentUser('id') riderId: string,
    @Query() query: PaginationQueryDto,
  ) {
    return this.orderService.getAvailableOrders(riderId, query);
  }

  @Put(':id/status')
  @ApiOperation({ summary: 'Update order status (Riders or Admins only)' })
  async updateStatus(
    @Param('id') orderId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @Body() dto: UpdateOrderStatusDto,
  ) {
    return this.orderService.updateOrderStatus(orderId, dto.status, userId, role, dto.deliveryCode);
  }

  @Post(':id/negotiate')
  @ApiOperation({ summary: 'Propose or counter-offer a delivery price (Customer or assigned Rider)' })
  async negotiatePrice(
    @Param('id') orderId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @Body() dto: NegotiateOrderPriceDto,
  ) {
    return this.orderService.negotiatePrice(orderId, userId, role, dto);
  }

  @Post(':id/negotiate/respond')
  @ApiOperation({ summary: 'Accept or reject a proposed price negotiation' })
  async respondToNegotiation(
    @Param('id') orderId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @Body() dto: RespondNegotiationDto,
  ) {
    return this.orderService.respondToNegotiation(orderId, userId, role, dto);
  }

  @Post(':id/cancel')
  @ApiOperation({ summary: 'Cancel order and trigger refund' })
  async cancelOrder(
    @Param('id') orderId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
  ) {
    return this.orderService.cancelOrder(orderId, userId, role);
  }

  @Post(':id/confirm-receipt')
  @ApiOperation({ summary: 'Customer confirms package receipt, releasing payment to courier' })
  async confirmReceipt(
    @Param('id') orderId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
  ) {
    return this.orderService.confirmReceipt(orderId, userId, role);
  }

  @Put(':id/drop-off-preference')
  @ApiOperation({ summary: 'Update unreachable-recipient drop-off preference or custom/removed partners (Customer or Admin)' })
  async updateDropOffPreference(
    @Param('id') orderId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @Body() dto: UpdateDropOffPreferenceDto,
  ) {
    return this.orderService.updateDropOffPreference(orderId, userId, role, dto);
  }

  @Post(':id/start-wait')
  @ApiOperation({ summary: 'Rider starts arrival wait countdown when recipient is unreachable' })
  async startArrivalWait(
    @Param('id') orderId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
  ) {
    return this.orderService.startArrivalWait(orderId, userId, role);
  }

  @Post(':id/confirm-third-party-dropoff')
  @ApiOperation({ summary: 'Confirm parcel dropped off at third-party partner using 4-digit code (releases payout immediately)' })
  async confirmThirdPartyDropOff(
    @Param('id') orderId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @Body() dto: ConfirmThirdPartyDropOffDto,
  ) {
    return this.orderService.confirmThirdPartyDropOff(
      orderId,
      userId,
      role,
      dto.code,
      dto.partnerId,
    );
  }

  @Post(':id/proof')
  @ApiOperation({ summary: 'Upload pickup or delivery evidence photo (Rider or Admin)' })
  async uploadOrderProof(
    @Param('id') orderId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @Body() dto: UpdateOrderProofDto,
  ) {
    return this.orderService.uploadOrderProof(orderId, userId, role, dto);
  }

  @Get('history')
  @ApiOperation({ summary: 'Retrieve order history for current user' })
  async getHistory(
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @Query() query: PaginationQueryDto & { userId?: string },
    @Headers('x-admin-state-id') adminStateId?: string,
  ) {
    return this.orderService.getOrderHistory(userId, role, query, adminStateId || undefined);
  }

  @Get(':id')
  @ApiOperation({ summary: 'Get details and events log of a specific order' })
  async getOrderDetails(
    @Param('id') orderId: string,
    @CurrentUser('role') role: string,
  ) {
    return this.orderService.getOrderDetails(orderId, role);
  }
}
