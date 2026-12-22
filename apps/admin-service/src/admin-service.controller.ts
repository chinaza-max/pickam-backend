import {
  Controller,
  Post,
  Body,
  Get,
  Put,
  Delete,
  Param,
  Query,
  Headers,
  UseGuards,
  BadRequestException,
} from '@nestjs/common';
import { AdminServiceService } from './admin-service.service';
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
import { AuthGuard, RolesGuard } from 'libs/guards';
import { Public, Roles } from 'libs/decorators';
import { UserRole } from 'libs/constants';
import { ApiTags, ApiOperation, ApiBearerAuth, ApiQuery } from '@nestjs/swagger';
import { PaginationQueryDto } from 'libs/common';

@ApiTags('Admin Panel')
@Controller('admin')
export class AdminServiceController {
  constructor(private readonly adminService: AdminServiceService) {}

  // ==========================================
  // STATE ENDPOINTS
  // ==========================================
  @Public()
  @Get('states/nigeria')
  @ApiOperation({ summary: 'Fetch all 36 Nigerian states + FCT via country-state-city package' })
  async getNigeriaStates() {
    return this.adminService.getNigeriaStates();
  }

  @Post('states/seed-nigeria')
  @UseGuards(AuthGuard, RolesGuard)
  @Roles(UserRole.ADMIN)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Bulk seed all 36 Nigerian states + FCT into database (Admin only)' })
  async seedNigeriaStates() {
    return this.adminService.seedNigeriaStates();
  }

  @Post('states')
  @UseGuards(AuthGuard, RolesGuard)
  @Roles(UserRole.ADMIN)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Create a state (Admin only)' })
  async createState(@Body() dto: CreateStateDto) {
    return this.adminService.createState(dto);
  }

  @Put('states/:id')
  @UseGuards(AuthGuard, RolesGuard)
  @Roles(UserRole.ADMIN)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Update a state (Admin only)' })
  async updateState(@Param('id') id: string, @Body() dto: Partial<CreateStateDto>) {
    return this.adminService.updateState(id, dto);
  }

  @Get('states')
  @Public()
  @ApiOperation({ summary: 'List all states (with their zones)' })
  async listStates(@Query() query: PaginationQueryDto) {
    return this.adminService.listStates(query);
  }

  // ==========================================
  // ZONE ENDPOINTS
  // ==========================================
  @Post('zones')
  @UseGuards(AuthGuard, RolesGuard)
  @Roles(UserRole.ADMIN)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Create a delivery zone (Admin only)' })
  async createZone(@Body() dto: CreateZoneDto) {
    return this.adminService.createZone(dto);
  }

  @Put('zones/:id')
  @UseGuards(AuthGuard, RolesGuard)
  @Roles(UserRole.ADMIN)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Update a delivery zone (Admin only)' })
  async updateZone(@Param('id') id: string, @Body() dto: Partial<CreateZoneDto>) {
    return this.adminService.updateZone(id, dto);
  }

  @Get('zones')
  @Public()
  @ApiOperation({ summary: 'List all delivery zones (filter by stateId)' })
  async listZones(
    @Query() query: PaginationQueryDto & { stateId?: string },
    @Headers('x-admin-state-id') adminStateId?: string,
  ) {
    return this.adminService.listZones(query, adminStateId || undefined);
  }

  @Post('landmarks')
  @UseGuards(AuthGuard, RolesGuard)
  @Roles(UserRole.ADMIN)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Create a landmark within a zone (Admin only)' })
  async createLandmark(@Body() dto: CreateLandmarkDto) {
    return this.adminService.createLandmark(dto);
  }

  @Get('landmarks')
  @Public()
  @ApiOperation({ summary: 'List all landmarks' })
  async listLandmarks(@Query() query: PaginationQueryDto) {
    return this.adminService.listLandmarks(query);
  }

  @Post('pricing')
  @UseGuards(AuthGuard, RolesGuard)
  @Roles(UserRole.ADMIN)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Define pricing matrix between zones (Admin only)' })
  async createPricingMatrix(@Body() dto: CreatePricingMatrixDto) {
    return this.adminService.createPricingMatrix(dto);
  }

  @Put('pricing/:id')
  @UseGuards(AuthGuard, RolesGuard)
  @Roles(UserRole.ADMIN)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Update a pricing matrix entry (Admin only)' })
  async updatePricingMatrix(@Param('id') id: string, @Body() dto: Partial<CreatePricingMatrixDto>) {
    return this.adminService.updatePricingMatrix(id, dto);
  }

  @Get('pricing')
  @UseGuards(AuthGuard, RolesGuard)
  @Roles(UserRole.ADMIN)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'List all pricing matrices — includes zone names (Admin only)' })
  async listPricing(@Query() query: PaginationQueryDto) {
    return this.adminService.listPricingMatrices(query);
  }

  @Public()
  @Get('pricing/calculate')
  @ApiOperation({ summary: 'Calculate pricing between zones or landmarks (Public / Internal)' })
  async calculatePrice(
    @Query('fromZoneId') fromZoneId?: string,
    @Query('toZoneId') toZoneId?: string,
    @Query('fromLandmarkId') fromLandmarkId?: string,
    @Query('toLandmarkId') toLandmarkId?: string,
  ) {
    return this.adminService.calculateDeliveryPrice({
      fromZoneId,
      toZoneId,
      fromLandmarkId,
      toLandmarkId,
    });
  }

  @Get('pricing/:id')
  @UseGuards(AuthGuard, RolesGuard)
  @Roles(UserRole.ADMIN)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Get a single pricing matrix by ID (Admin only)' })
  async getPricingMatrix(@Param('id') id: string) {
    return this.adminService.getPricingMatrix(id);
  }

  @Delete('pricing/:id')
  @UseGuards(AuthGuard, RolesGuard)
  @Roles(UserRole.ADMIN)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Delete a pricing matrix entry (Admin only)' })
  async deletePricingMatrix(@Param('id') id: string) {
    return this.adminService.deletePricingMatrix(id);
  }

  @Get('dashboard')
  @UseGuards(AuthGuard, RolesGuard)
  @Roles(UserRole.ADMIN)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Get admin dashboard analytics (Admin only)' })
  async getDashboard(@Headers('x-admin-state-id') adminStateId?: string) {
    return this.adminService.getDashboardStats(adminStateId || undefined);
  }

  @Get('dashboard/revenue-chart')
  @UseGuards(AuthGuard, RolesGuard)
  @Roles(UserRole.ADMIN)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Revenue breakdown for the last 14 days — daily chart data (Admin only)' })
  async getRevenueChart() {
    return this.adminService.getRevenueChart();
  }

  @Get('dashboard/recent-orders')
  @UseGuards(AuthGuard, RolesGuard)
  @Roles(UserRole.ADMIN)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Most recent 10 orders across the platform (Admin only)' })
  async getRecentOrders() {
    return this.adminService.getRecentOrders();
  }

  // ==========================================
  // DROP-OFF PARTNER ENDPOINTS
  // ==========================================

  @Post('drop-off-partners')
  @UseGuards(AuthGuard, RolesGuard)
  @Roles(UserRole.ADMIN)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Register an emergency drop-off partner tied to a landmark (Admin only)' })
  async createDropOffPartner(@Body() dto: CreateDropOffPartnerDto) {
    return this.adminService.createDropOffPartner(dto);
  }

  @Get('drop-off-partners')
  @UseGuards(AuthGuard, RolesGuard)
  @Roles(UserRole.ADMIN)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'List all emergency drop-off partners (Admin only)' })
  async listDropOffPartners(
    @Query() query: PaginationQueryDto & { landmarkId?: string; status?: string },
  ) {
    return this.adminService.listDropOffPartners(query);
  }

  @Public()
  @Get('landmarks/:landmarkId/drop-off-partners')
  @ApiOperation({ summary: 'Get active emergency drop-off partners for a landmark (Public/Rider)' })
  async getDropOffPartnersByLandmark(@Param('landmarkId') landmarkId: string) {
    return this.adminService.getDropOffPartnersByLandmark(landmarkId);
  }

  @Get('drop-off-partners/:id')
  @UseGuards(AuthGuard, RolesGuard)
  @Roles(UserRole.ADMIN)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Get details of a single drop-off partner (Admin only)' })
  async getDropOffPartner(@Param('id') id: string) {
    return this.adminService.getDropOffPartner(id);
  }

  @Put('drop-off-partners/:id')
  @UseGuards(AuthGuard, RolesGuard)
  @Roles(UserRole.ADMIN)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Update an emergency drop-off partner (Admin only)' })
  async updateDropOffPartner(
    @Param('id') id: string,
    @Body() dto: UpdateDropOffPartnerDto,
  ) {
    return this.adminService.updateDropOffPartner(id, dto);
  }

  @Delete('drop-off-partners/:id')
  @UseGuards(AuthGuard, RolesGuard)
  @Roles(UserRole.ADMIN)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Delete an emergency drop-off partner (Admin only)' })
  async deleteDropOffPartner(@Param('id') id: string) {
    return this.adminService.deleteDropOffPartner(id);
  }

  @Public()
  @Get('settings/drop-off')
  @ApiOperation({ summary: 'Get configured rider arrival wait countdown minutes (Public)' })
  async getDropOffSettings() {
    return this.adminService.getDropOffSettings();
  }

  @Put('settings/drop-off')
  @UseGuards(AuthGuard, RolesGuard)
  @Roles(UserRole.ADMIN)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Update rider arrival wait countdown minutes (Admin only)' })
  async updateDropOffSettings(@Body() dto: UpdateDropOffSettingsDto) {
    return this.adminService.updateDropOffSettings(dto);
  }

  // ==========================================
  // RIDER SUBSCRIPTION SETTINGS & PLANS
  // ==========================================
  @Get('subscriptions/config')
  @UseGuards(AuthGuard, RolesGuard)
  @Roles(UserRole.ADMIN)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Get global rider subscription toggle (Admin only)' })
  async getSubscriptionConfig() {
    return this.adminService.getSubscriptionConfig();
  }

  @Put('subscriptions/config')
  @UseGuards(AuthGuard, RolesGuard)
  @Roles(UserRole.ADMIN)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Turn rider subscriptions ON or OFF globally (Admin only)' })
  async updateSubscriptionConfig(@Body() dto: UpdateSubscriptionConfigDto) {
    return this.adminService.updateSubscriptionConfig(dto);
  }

  @Put('states/:id/subscription')
  @UseGuards(AuthGuard, RolesGuard)
  @Roles(UserRole.ADMIN)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Override subscription access for a State (Admin only)' })
  async updateStateSubscription(
    @Param('id') id: string,
    @Body() dto: UpdateScopeSubscriptionDto,
  ) {
    return this.adminService.updateStateSubscription(id, dto);
  }

  @Put('zones/:id/subscription')
  @UseGuards(AuthGuard, RolesGuard)
  @Roles(UserRole.ADMIN)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Override subscription access for a Zone (Admin only)' })
  async updateZoneSubscription(
    @Param('id') id: string,
    @Body() dto: UpdateScopeSubscriptionDto,
  ) {
    return this.adminService.updateZoneSubscription(id, dto);
  }

  @Public()
  @Get('subscription-plans')
  @ApiOperation({ summary: 'List rider subscription plans' })
  async listSubscriptionPlans(@Query('includeInactive') includeInactive?: string) {
    return this.adminService.listSubscriptionPlans(includeInactive === 'true');
  }

  @Post('subscription-plans')
  @UseGuards(AuthGuard, RolesGuard)
  @Roles(UserRole.ADMIN)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Create a rider subscription plan (Admin only)' })
  async createSubscriptionPlan(@Body() dto: CreateSubscriptionPlanDto) {
    return this.adminService.createSubscriptionPlan(dto);
  }

  @Put('subscription-plans/:id')
  @UseGuards(AuthGuard, RolesGuard)
  @Roles(UserRole.ADMIN)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Update a rider subscription plan (Admin only)' })
  async updateSubscriptionPlan(
    @Param('id') id: string,
    @Body() dto: UpdateSubscriptionPlanDto,
  ) {
    return this.adminService.updateSubscriptionPlan(id, dto);
  }

  @Delete('subscription-plans/:id')
  @UseGuards(AuthGuard, RolesGuard)
  @Roles(UserRole.ADMIN)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Delete a rider subscription plan (Admin only)' })
  async deleteSubscriptionPlan(@Param('id') id: string) {
    return this.adminService.deleteSubscriptionPlan(id);
  }

  // ==========================================
  // ROLES ENDPOINTS
  // ==========================================
  @Get('roles')
  @UseGuards(AuthGuard, RolesGuard)
  @Roles(UserRole.ADMIN)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'List all available system roles and privileges (Admin only)' })
  async listRoles() {
    return this.adminService.listRoles();
  }

  @Get('roles/:name')
  @UseGuards(AuthGuard, RolesGuard)
  @Roles(UserRole.ADMIN)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Get details of a specific role by name (Admin only)' })
  async getRole(@Param('name') name: string) {
    return this.adminService.getRole(name);
  }
}

